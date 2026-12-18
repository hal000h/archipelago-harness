"""What a bot author uses: `Bot`, `@tool`, `@action`, `Panel` and `Ctx`.

A bot is a class in `bots/<id>/bot.py`. Its `@tool` methods are offered to the model; a tool
that returns a `Panel` draws it in the side panel. Its `@action` methods answer buttons in that
panel, without the model.
"""
from __future__ import annotations

import inspect
import re
import types
import typing
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Callable, Literal

if TYPE_CHECKING:
    from .session import Session


@dataclass
class Panel:
    """What the side panel shows.

    template: a Jinja2 file in the bot's `panels/` folder, rendered with `data`. Bot templates are
        trusted: their HTML goes into the page (in a shadow root) and their buttons can call actions.
    html: HTML written by the model (the built-in `draw_panel` tool). It is shown in a sandboxed
        iframe with no network access, and its buttons can only send a chat message.
    """
    template: str | None = None
    data: dict[str, Any] = field(default_factory=dict)
    title: str = ""
    html: str | None = None

    def __post_init__(self) -> None:
        if (self.template is None) == (self.html is None):
            raise ValueError("A Panel needs exactly one of template= or html=")


@dataclass
class ToolSpec:
    name: str
    fn: Callable
    description: str
    parameters: dict

    def schema(self) -> dict:
        """The tool in the OpenAI-style function format that the model adapters send."""
        return {"type": "function", "function": {
            "name": self.name, "description": self.description, "parameters": self.parameters}}


@dataclass
class ActionSpec:
    name: str
    fn: Callable


def tool(fn: Callable | None = None, *, name: str | None = None):
    """Offer a method to the model. Its docstring and type hints become the tool's description and
    JSON schema; document parameters with lines like `city: the city to search in`."""
    def mark(f: Callable) -> Callable:
        f.__harness_tool__ = name or f.__name__
        return f
    return mark(fn) if fn is not None else mark


def action(name: str | Callable | None = None):
    """Answer a panel button: `<button data-action="name" data-args='{"id": 3}'>`. Runs without
    the model. Call `ctx.continue_with(...)` to hand the rest to the model."""
    if callable(name):
        name.__harness_action__ = name.__name__
        return name

    def mark(f: Callable) -> Callable:
        f.__harness_action__ = name or f.__name__
        return f
    return mark


class Bot:
    """Subclass this in `bots/<id>/bot.py`.

    id: defaults to the folder's name.
    name: shown to the visitor.
    description: one line, used by other bots to decide when to hand over.
    prompt: the system prompt; defaults to `prompt.md` beside `bot.py`.
    canvas: True adds the built-in `draw_panel` tool, so the model can write its own HTML panels.
    """
    id: str = ""
    name: str = ""
    description: str = ""
    prompt: str = ""
    canvas: bool = False

    # Filled in by the registry.
    dir: Any = None
    tools: dict[str, ToolSpec]
    actions: dict[str, ActionSpec]

    async def on_open(self, ctx: Ctx) -> bool:
        """The visitor opened this bot. Return True if you said or showed something yourself;
        otherwise the model takes the first turn."""
        return False


class Ctx:
    """A bot's handle on the conversation, given to tools, actions and `on_open`."""

    def __init__(self, session: Session, bot: Bot):
        self._s = session
        self.bot = bot

    # --- the chat ------------------------------------------------------------
    def say(self, text: str) -> None:
        """A message from this bot, shown at once."""
        self._s.bot_says(self.bot, text)

    def ask(self, question: str, choices: list[str], multi: bool = False) -> None:
        """Offer choices as buttons. The answer arrives as the visitor's next message."""
        self._s.ask(self.bot, question, choices, multi)

    def continue_with(self, note: str) -> None:
        """From an action: let the model take a turn, with this note about what the visitor did."""
        self._s.queue_turn(self.bot, note)

    def handoff(self, to: str, reason: str = "") -> None:
        """Pass the visitor to another bot, which takes the next turn."""
        self._s.request_handoff(self.bot, to, reason)

    # --- the panel -----------------------------------------------------------
    def show(self, panel: Panel) -> str:
        """Open a panel (replacing any open one). Returns its id."""
        return self._s.show_panel(self.bot, panel)

    def update(self, **data: Any) -> None:
        """Merge `data` into the open panel's data and redraw it."""
        self._s.update_panel(self.bot, data)

    def close_panel(self) -> None:
        self._s.close_panel()

    @property
    def panel_data(self) -> dict[str, Any]:
        """The open panel's data, if this bot owns it; else an empty dict."""
        return self._s.panel_data(self.bot)

    # --- the checklist and the browser ---------------------------------------
    def tasks(self, items: list[dict] | list[tuple[str, str]]) -> None:
        """Replace the checklist. Each item: {"title": …, "status": "todo" | "doing" | "done"}."""
        self._s.set_tasks(items)

    def open_url(self, url: str) -> None:
        self._s.emit("open_url", url=url)

    def download(self, filename: str, text: str, mime: str = "text/plain") -> None:
        self._s.emit("download", filename=filename, mime=mime, text=text)

    # --- memory --------------------------------------------------------------
    @property
    def state(self) -> dict[str, Any]:
        """This bot's own memory for the conversation. Keep it JSON-serializable: it is what a
        future store will save."""
        return self._s.bot_state.setdefault(self.bot.id, {})


# --- schemas from type hints ---------------------------------------------------

_JSON = {str: "string", int: "integer", float: "number", bool: "boolean", dict: "object"}


def _schema_for(tp: Any) -> tuple[dict, bool]:
    """(JSON schema, optional?) for a parameter's type."""
    origin = typing.get_origin(tp)
    if origin in (typing.Union, types.UnionType):
        args = [a for a in typing.get_args(tp) if a is not type(None)]
        schema, _ = _schema_for(args[0]) if len(args) == 1 else ({}, False)
        return schema, type(None) in typing.get_args(tp)
    if origin is Literal:
        values = list(typing.get_args(tp))
        return {"type": _JSON.get(type(values[0]), "string"), "enum": values}, False
    if origin in (list, tuple, set) or tp in (list, tuple, set):
        args = typing.get_args(tp)
        return {"type": "array", "items": _schema_for(args[0])[0] if args else {}}, False
    if origin is dict:
        return {"type": "object"}, False
    if tp in _JSON:
        return {"type": _JSON[tp]}, False
    return {}, False


def _param_docs(doc: str) -> tuple[str, dict[str, str]]:
    """The description (the docstring without its `name: …` lines) and each parameter's text."""
    lines, params = [], {}
    for line in inspect.cleandoc(doc or "").splitlines():
        m = re.match(r"^\s*(\w+)\s*:\s*(.+)$", line)
        if m:
            params[m.group(1)] = m.group(2).strip()
        else:
            lines.append(line)
    return " ".join(" ".join(lines).split()), params


def build_tool(name: str, fn: Callable) -> ToolSpec:
    hints = typing.get_type_hints(fn)
    description, docs = _param_docs(fn.__doc__ or "")
    props, required = {}, []
    for p in list(inspect.signature(fn).parameters.values()):
        if p.name in ("self", "ctx") or hints.get(p.name) is Ctx:
            continue
        schema, optional = _schema_for(hints.get(p.name, str))
        if p.name in docs:
            schema = {**schema, "description": docs[p.name]}
        props[p.name] = schema
        if p.default is inspect.Parameter.empty and not optional:
            required.append(p.name)
    return ToolSpec(name, fn, description or name,
                    {"type": "object", "properties": props, "required": required})


def collect(bot: Bot) -> None:
    """Find a bot's @tool and @action methods."""
    bot.tools, bot.actions = {}, {}
    for attr in dir(type(bot)):
        member = getattr(bot, attr, None)
        if member is None or not callable(member):
            continue
        if hasattr(member, "__harness_tool__"):
            spec = build_tool(member.__harness_tool__, member)
            bot.tools[spec.name] = spec
        if hasattr(member, "__harness_action__"):
            bot.actions[member.__harness_action__] = ActionSpec(member.__harness_action__, member)
