"""The model's turn: stream its reply, run the tools it calls, and loop until it answers in text.

Besides each bot's own tools, every bot gets:
  ask_user      choices as buttons; ends the turn until the visitor answers
  update_tasks  the checklist above the message box
  handoff       pass the visitor to another bot (when there is one)
  draw_panel    write HTML for the side panel (bots with canvas = True), shown in a sandbox
"""
from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING, Any

from .models import ModelError
from .sdk import Bot, Ctx, Panel

if TYPE_CHECKING:
    from .session import Session

log = logging.getLogger(__name__)

MAX_STEPS = 8          # model calls in one turn
MAX_HANDOFFS = 3       # bots in a row in one turn

PREAMBLE = """You are one of the assistants in a chat beside a web page. The page has a side panel that \
you can draw on with your tools: show things there (lists, cards, forms, charts) rather than writing long \
text in the chat. Keep chat replies short and plain. Offer choices with ask_user. Never invent facts that \
your tools didn't give you; say what you don't know."""


def builtin_tools(s: Session, bot: Bot) -> list[dict]:
    def fn(name: str, description: str, properties: dict, required: list[str]) -> dict:
        return {"type": "function", "function": {"name": name, "description": description, "parameters": {
            "type": "object", "properties": properties, "required": required}}}
    tools = [
        fn("ask_user", "Ask the visitor a question with choices shown as buttons. Ends your turn: their answer "
           "comes as their next message.",
           {"question": {"type": "string"}, "choices": {"type": "array", "items": {"type": "string"}},
            "multi": {"type": "boolean", "description": "true lets them pick several"}}, ["question", "choices"]),
        fn("update_tasks", "Replace the visitor's checklist: the steps of what you're doing together.",
           {"items": {"type": "array", "items": {"type": "object", "properties": {
               "title": {"type": "string"}, "status": {"type": "string", "enum": ["todo", "doing", "done"]}},
               "required": ["title", "status"]}}}, ["items"]),
    ]
    others = [b for b in s.reg.bots.values() if b.id != bot.id]
    if others:
        tools.append(fn("handoff", "Pass the visitor to another assistant that can do what they ask. Ends your turn.",
                        {"to": {"type": "string", "enum": [b.id for b in others]},
                         "reason": {"type": "string", "description": "what the visitor wants, for the next assistant"}},
                        ["to", "reason"]))
    if bot.canvas:
        tools.append(fn("draw_panel", "Show HTML you write in the side panel, replacing what's there. Write a "
                        "complete, self-contained fragment with inline <style> and <script> if needed. It can't "
                        "load anything from the network. A button with data-say=\"text\" sends that text as the "
                        "visitor's message.",
                        {"title": {"type": "string"}, "html": {"type": "string"}}, ["title", "html"]))
    return tools


def system_prompt(s: Session, bot: Bot) -> str:
    parts = [PREAMBLE, bot.prompt.strip() or f"You are {bot.name}. {bot.description}"]
    others = [b for b in s.reg.bots.values() if b.id != bot.id]
    if others:
        parts.append("Other assistants you can hand over to:\n" + "\n".join(
            f"- {b.id}: {b.name}. {b.description}" for b in others))
    minimised = " The visitor minimised it; they can restore it from the chat." if s.panel and s.panel.get("minimised") else ""
    if s.panel and s.panel["bot"] == bot.id:
        data = json.dumps(s.panel["data"], ensure_ascii=False, default=str)[:2000]
        parts.append(f"The side panel shows your {s.panel['title']!r}"
                     + (f" with data {data}." if s.panel["template"] else ".") + minimised)
    elif s.panel:
        parts.append(f"The side panel shows {s.panel['title']!r} from {s.panel['bot']}." + minimised)
    if s.tasks:
        parts.append("The visitor's checklist: " + "; ".join(f"{t['title']} ({t['status']})" for t in s.tasks))
    return "\n\n".join(parts)


def as_result(value: Any) -> str:
    if value is None:
        return "Done."
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, default=str)


async def call_tool(s: Session, bot: Bot, name: str, args: dict) -> tuple[str, bool]:
    """(result for the model, whether the turn ends here)."""
    try:
        if name == "ask_user":
            with s.capturing():                # the question is already in the tool call
                s.ask(bot, str(args["question"]), [str(c) for c in args.get("choices") or []], bool(args.get("multi")))
            return "Asked. Their answer will come as their next message.", True
        if name == "update_tasks":
            s.set_tasks(args["items"])
            return "Checklist updated.", False
        if name == "handoff" and len(s.reg.bots) > 1:
            s.request_handoff(bot, str(args["to"]), str(args.get("reason", "")))
            return f"Handing over to {args['to']}.", True
        if name == "draw_panel" and bot.canvas:
            s.show_panel(bot, Panel(html=str(args["html"]), title=str(args.get("title", ""))))
            return "The panel is showing your HTML.", False
        spec = bot.tools.get(name)
        if spec is None:
            return f"Error: there is no tool named {name!r}.", False
        with s.capturing() as said:
            value = await s._call(spec.fn, Ctx(s, bot), **args)
            if isinstance(value, Panel):
                s.show_panel(bot, value)
                value = f"The panel {value.title or 'panel'!r} is showing on the visitor's screen."
        result = as_result(value)
        if said:
            result += "\nAlso shown to the visitor: " + " | ".join(said)
        return result, False
    except (KeyError, TypeError, ValueError) as e:
        return f"Error: {type(e).__name__}: {e}", False
    except Exception as e:  # noqa: BLE001 - a broken tool is reported to the model, not the visitor
        log.exception("tool %s.%s failed", bot.id, name)
        return f"Error: the tool failed ({type(e).__name__}).", False


async def run_turn(s: Session, bot: Bot, note: str | None = None, depth: int = 0) -> None:
    history = s.histories[bot.id]
    if note:
        history.append({"role": "user", "content": f"(Note from the app, not the visitor: {note})"})
    tools = [t.schema() for t in bot.tools.values()] + builtin_tools(s, bot)
    ended = False
    for _ in range(MAX_STEPS):
        s.emit("status", bot=bot.id, state="thinking")
        message_id, text, calls = s.new_id("m"), "", []
        try:
            async for ev in s.model.stream(bot_id=bot.id, system=system_prompt(s, bot), messages=history, tools=tools):
                if ev["type"] == "text" and ev["delta"]:
                    text += ev["delta"]
                    s.emit("text.delta", bot=bot.id, message_id=message_id, text=ev["delta"])
                elif ev["type"] == "tool_call":
                    calls.append(ev)
        except ModelError as e:
            s.emit("error", message=str(e))
            ended = True
            break
        text = text.strip()
        if text:
            s.emit("text.done", bot=bot.id, message_id=message_id, text=text)
            s.transcript.append({"bot": bot.id, "text": text})
        message: dict = {"role": "assistant", "content": text or None}
        if calls:
            message["tool_calls"] = [{"id": c["id"], "type": "function", "function": {
                "name": c["name"], "arguments": json.dumps(c["arguments"], ensure_ascii=False)}} for c in calls]
        history.append(message)
        if not calls:
            ended = True
            break
        stop = False
        for c in calls:
            s.emit("status", bot=bot.id, state=f"tool:{c['name']}")
            result, ends = await call_tool(s, bot, c["name"], c["arguments"])
            history.append({"role": "tool", "tool_call_id": c["id"], "content": result})
            stop = stop or ends
        if stop:
            ended = True
            break
    if not ended:
        s.emit("error", message="The assistant took too many steps and stopped.")
    s.emit("status", bot=bot.id, state="idle")
    handoff = s.take_handoff()
    if handoff and depth < MAX_HANDOFFS:
        _, to, reason = handoff
        last = next((m["content"] for m in reversed(history) if m["role"] == "user"
                     and not str(m["content"]).startswith("(Note")), "")
        await run_turn(s, s.reg.get(to), f"{bot.name} handed the visitor to you: {reason}. "
                                         f"Their last message: {last!r}", depth + 1)
