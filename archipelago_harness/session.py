"""One visitor's conversation: which bot is active, each bot's history, the panel, the checklist.

Everything a session needs to carry on is plain JSON (`to_state` / `from_state`), so a store can
save it later: chats that survive a reload, a server restart or a move to another device.
"""
from __future__ import annotations

import asyncio
import contextlib
import inspect
import logging
import secrets
from typing import Any

from . import panels, runner
from .protocol import server_event
from .registry import Registry
from .sdk import Bot, Ctx, Panel

log = logging.getLogger(__name__)

STATUSES = ("todo", "doing", "done")


class Session:
    def __init__(self, reg: Registry, model, *, session_id: str | None = None):
        self.reg, self.model = reg, model
        self.id = session_id or secrets.token_urlsafe(9)
        self.outbox: asyncio.Queue[dict] = asyncio.Queue()
        self.active: str | None = None
        self.histories: dict[str, list[dict]] = {b: [] for b in reg.bots}
        self.transcript: list[dict] = []          # what the visitor saw: {"bot", "text"} or {"user"}
        self.tasks: list[dict] = []
        self.panel: dict | None = None            # {"id", "bot", "title", "template", "data", "html", "minimised"}
        self.bot_state: dict[str, dict] = {}      # each bot's ctx.state
        self.asks: dict[str, dict] = {}           # open questions: ask id -> {"bot", "question", …}
        self.next_id = 1
        self._queued: list[tuple[str, str]] = []  # model turns asked for by actions: (bot id, note)
        self._handoff: tuple[str, str, str] | None = None
        self._said: list[str] | None = None      # what a running tool said, for its result

    # --- output ------------------------------------------------------------------
    def emit(self, type_: str, **fields: Any) -> None:
        self.outbox.put_nowait(server_event(type_, **fields))

    def new_id(self, prefix: str) -> str:
        n, self.next_id = self.next_id, self.next_id + 1
        return f"{prefix}{n}"

    def drain(self) -> list[dict]:
        """Everything emitted so far (tests and non-streaming hosts)."""
        out = []
        while not self.outbox.empty():
            out.append(self.outbox.get_nowait())
        return out

    # --- input -------------------------------------------------------------------
    async def handle(self, msg: dict) -> None:
        """One event from the browser (already checked by protocol.parse_client_event)."""
        kind = msg["type"]
        try:
            if kind == "user.open":
                await self._open(self.reg.get(msg["bot"]))
            elif kind == "user.message":
                await self._message(msg["text"].strip())
            elif kind == "user.answer":
                await self._answer(msg["ask_id"], msg["value"])
            elif kind == "user.action":
                await self._action(msg["panel_id"], msg["action"], msg["args"])
            elif kind == "user.minimise_panel":
                if self.panel and self.panel["id"] == msg["panel_id"]:
                    self.panel["minimised"] = True    # kept, so the visitor can bring it back
            elif kind == "user.restore_panel":
                if not self.panel or self.panel["id"] != msg["panel_id"]:
                    raise KeyError("That panel is no longer available")
                self.panel["minimised"] = False
                self._emit_panel()
            while self._queued:
                bot_id, note = self._queued.pop(0)
                await runner.run_turn(self, self.reg.get(bot_id), note)
        except KeyError as e:
            self.emit("error", message=str(e).strip("'\""))

    async def _open(self, bot: Bot) -> None:
        self._activate(bot.id)
        if not await self._call(bot.on_open, Ctx(self, bot)):
            await runner.run_turn(self, bot, f"The visitor opened {bot.name}. Greet them briefly.")

    async def _message(self, text: str) -> None:
        if self.active is None:
            if not self.reg.bots:
                raise KeyError("No bots are loaded")
            self._activate(next(iter(self.reg.bots)))
        self.transcript.append({"user": text})
        self.histories[self.active].append({"role": "user", "content": text})
        await runner.run_turn(self, self.reg.get(self.active))

    async def _answer(self, ask_id: str, value: str | list) -> None:
        ask = self.asks.pop(ask_id, None)
        if ask is None:
            raise KeyError("That question has already been answered")
        text = ", ".join(map(str, value)) if isinstance(value, list) else str(value)
        self._activate(ask["bot"])
        await self._message(text)

    async def _action(self, panel_id: str, name: str, args: dict) -> None:
        if not self.panel or self.panel["id"] != panel_id:
            raise KeyError("That panel is no longer open")
        bot = self.reg.get(self.panel["bot"])
        spec = bot.actions.get(name)
        if spec is None:
            raise KeyError(f"{bot.id} has no action {name!r}")
        try:
            await self._call(spec.fn, Ctx(self, bot), **args)
        except TypeError as e:
            self.emit("error", message=f"{name}: {e}")

    @staticmethod
    async def _call(fn, *args, **kwargs):
        result = fn(*args, **kwargs)
        return await result if inspect.isawaitable(result) else result

    def _activate(self, bot_id: str) -> None:
        if self.active != bot_id:
            self.active = bot_id
            self.emit("bot.active", bot=bot_id)

    # --- what bots do (through Ctx) ----------------------------------------------
    def bot_says(self, bot: Bot, text: str) -> None:
        self.emit("text.done", bot=bot.id, message_id=self.new_id("m"), text=text)
        self.transcript.append({"bot": bot.id, "text": text})
        self._remember(bot, text)

    def ask(self, bot: Bot, question: str, choices: list[str], multi: bool = False) -> str:
        ask_id = self.new_id("a")
        self.asks[ask_id] = {"bot": bot.id, "question": question, "choices": list(choices), "multi": multi}
        self.emit("ask", bot=bot.id, ask_id=ask_id, question=question, choices=list(choices), multi=multi)
        self.transcript.append({"bot": bot.id, "text": question, "choices": list(choices)})
        self._remember(bot, f"{question} (choices: {', '.join(choices)})")
        return ask_id

    def _remember(self, bot: Bot, text: str) -> None:
        """Put something the bot showed the visitor into its history, so the model knows. During a
        tool call it goes into the tool's result instead (the history is mid tool call then)."""
        if self._said is not None:
            self._said.append(text)
        else:
            self.histories[bot.id].append({"role": "assistant", "content": text})

    @contextlib.contextmanager
    def capturing(self):
        self._said = []
        try:
            yield self._said
        finally:
            self._said = None

    def queue_turn(self, bot: Bot, note: str) -> None:
        self._queued.append((bot.id, note))

    def request_handoff(self, bot: Bot, to: str, reason: str) -> None:
        if to == bot.id or to not in self.reg.bots:
            raise KeyError(f"No other bot {to!r}; choose from {', '.join(b for b in self.reg.bots if b != bot.id)}")
        self._handoff = (bot.id, to, reason)

    def take_handoff(self) -> tuple[str, str, str] | None:
        h, self._handoff = self._handoff, None
        if h:
            self._activate(h[1])
            self.emit("handoff", **{"from": h[0], "to": h[1], "reason": h[2]})
        return h

    def show_panel(self, bot: Bot, panel: Panel) -> str:
        if panel.html is not None and len(panel.html) > panels.MAX_MODEL_HTML:
            raise ValueError(f"The panel's HTML is over {panels.MAX_MODEL_HTML} characters")
        panel_id = self.new_id("p")
        self.panel = {"id": panel_id, "bot": bot.id, "title": panel.title or bot.name,
                      "template": panel.template, "data": dict(panel.data), "html": panel.html, "minimised": False}
        self._emit_panel()
        return panel_id

    def _emit_panel(self) -> None:
        p = self.panel
        if p.get("minimised"):
            self.emit("panel.minimised", panel_id=p["id"], title=p["title"])
        else:
            self.emit("panel.open", bot=p["bot"], panel_id=p["id"], title=p["title"],
                      html=self._render(), sandboxed=p["html"] is not None)

    def update_panel(self, bot: Bot, data: dict) -> None:
        if not self.panel or self.panel["bot"] != bot.id or self.panel["template"] is None:
            raise KeyError(f"{bot.id} has no template panel open to update")
        self.panel["data"].update(data)
        if not self.panel.get("minimised"):         # a minimised one shows the new data when restored
            self.emit("panel.update", bot=bot.id, panel_id=self.panel["id"], html=self._render())

    def close_panel(self) -> None:
        if self.panel:
            self.emit("panel.close", panel_id=self.panel["id"])
            self.panel = None

    def panel_data(self, bot: Bot) -> dict:
        return self.panel["data"] if self.panel and self.panel["bot"] == bot.id else {}

    def _render(self) -> str:
        p = self.panel
        if p["html"] is not None:
            return p["html"]
        return panels.render(self.reg.get(p["bot"]).dir, p["template"], p["data"])

    def set_tasks(self, items: list) -> None:
        tasks = []
        for item in items:
            title, status = (item["title"], item.get("status", "todo")) if isinstance(item, dict) else item
            tasks.append({"title": str(title), "status": status if status in STATUSES else "todo"})
        self.tasks = tasks
        self.emit("tasks", items=tasks)

    # --- saving ------------------------------------------------------------------
    def to_state(self) -> dict:
        """The whole conversation as JSON: what a store saves."""
        return {"version": 1, "id": self.id, "active": self.active, "histories": self.histories,
                "transcript": self.transcript, "tasks": self.tasks, "panel": self.panel,
                "bot_state": self.bot_state, "asks": self.asks, "next_id": self.next_id}

    @classmethod
    def from_state(cls, reg: Registry, model, state: dict) -> "Session":
        s = cls(reg, model, session_id=state["id"])
        s.active = state["active"] if state["active"] in reg.bots else None
        for bot_id, history in state["histories"].items():
            if bot_id in reg.bots:
                s.histories[bot_id] = history
        s.transcript, s.tasks, s.bot_state = state["transcript"], state["tasks"], state["bot_state"]
        s.panel = state["panel"] if state["panel"] and state["panel"]["bot"] in reg.bots else None
        s.asks = {k: v for k, v in state["asks"].items() if v["bot"] in reg.bots}
        s.next_id = state["next_id"]
        return s

    def replay(self) -> None:
        """Send a restored conversation to a newly connected browser."""
        self.emit("restored", transcript=self.transcript, active=self.active)
        if self.tasks:
            self.emit("tasks", items=self.tasks)
        if self.panel:
            self._emit_panel()
        for ask_id, a in self.asks.items():
            self.emit("ask", bot=a["bot"], ask_id=ask_id, question=a["question"], choices=a["choices"], multi=a["multi"])
