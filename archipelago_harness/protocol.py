"""The messages between the browser and the server over the WebSocket. `web/harness.js` handles
every server event listed here (tests/test_protocol.py checks that)."""
from __future__ import annotations

from typing import Any

# Server -> browser: type -> required fields.
SERVER_EVENTS: dict[str, tuple[str, ...]] = {
    "hello": ("session", "bots"),
    "bot.active": ("bot",),
    "text.delta": ("bot", "message_id", "text"),
    "text.done": ("bot", "message_id", "text"),           # text = the whole message
    "ask": ("bot", "ask_id", "question", "choices", "multi"),
    "panel.open": ("bot", "panel_id", "title", "html", "sandboxed"),
    "panel.update": ("bot", "panel_id", "html"),
    "panel.close": ("panel_id",),
    "panel.minimised": ("panel_id", "title"),             # the visitor minimised it; the chat offers it back
    "tasks": ("items",),
    "handoff": ("from", "to", "reason"),
    "status": ("bot", "state"),                           # thinking | tool:<name> | idle
    "open_url": ("url",),
    "download": ("filename", "mime", "text"),
    "error": ("message",),
    "restored": ("transcript", "active"),                 # a saved conversation, sent to a new connection
}

# Browser -> server.
CLIENT_EVENTS: dict[str, tuple[str, ...]] = {
    "user.open": ("bot",),
    "user.message": ("text",),
    "user.answer": ("ask_id", "value"),
    "user.action": ("panel_id", "action", "args"),
    "user.minimise_panel": ("panel_id",),                 # kept: user.restore_panel shows it again
    "user.restore_panel": ("panel_id",),
}

MAX_TEXT = 8000


class ProtocolError(ValueError):
    pass


def server_event(type_: str, **fields: Any) -> dict:
    missing = [f for f in SERVER_EVENTS[type_] if f not in fields]
    if missing:
        raise ProtocolError(f"{type_}: missing {missing}")
    return {"type": type_, **fields}


def parse_client_event(msg: Any) -> dict:
    if not isinstance(msg, dict) or not isinstance(msg.get("type"), str):
        raise ProtocolError("a message must be an object with a string 'type'")
    if msg["type"] not in CLIENT_EVENTS:
        raise ProtocolError(f"unknown event {msg['type']!r}")
    missing = [f for f in CLIENT_EVENTS[msg["type"]] if f not in msg]
    if missing:
        raise ProtocolError(f"{msg['type']}: missing {missing}")
    if msg["type"] == "user.message" and not (isinstance(msg["text"], str) and 0 < len(msg["text"].strip()) <= MAX_TEXT):
        raise ProtocolError(f"user.message: text must be 1 to {MAX_TEXT} characters")
    if msg["type"] == "user.action" and not (isinstance(msg["action"], str) and isinstance(msg["args"], dict)):
        raise ProtocolError("user.action: action must be a string and args an object")
    if msg["type"] == "user.answer" and not isinstance(msg["value"], (str, list)):
        raise ProtocolError("user.answer: value must be a string or a list")
    return msg
