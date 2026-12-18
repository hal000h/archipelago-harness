"""Test a bot without a browser:

    h = Harness(registry.load("bots"))
    await h.open("planner")
    panel = h.last("panel.open")
    await h.click("toggle", index=0)
"""
from __future__ import annotations

from .models import FakeModel
from .registry import Registry
from .session import Session


class Harness:
    def __init__(self, reg: Registry, model=None):
        self.reg = reg
        self.session = Session(reg, model or FakeModel(reg.policies))
        self.events: list[dict] = []

    def _collect(self) -> None:
        self.events.extend(self.session.drain())

    async def send(self, msg: dict) -> None:
        await self.session.handle(msg)
        self._collect()

    async def open(self, bot: str) -> None:
        await self.send({"type": "user.open", "bot": bot})

    async def say(self, text: str) -> None:
        await self.send({"type": "user.message", "text": text})

    async def answer(self, value: str | list) -> None:
        """Answer the latest question."""
        await self.send({"type": "user.answer", "ask_id": self.last("ask")["ask_id"], "value": value})

    async def click(self, action: str, **args) -> None:
        """A button in the open panel."""
        await self.send({"type": "user.action", "panel_id": self.session.panel["id"], "action": action, "args": args})

    def of(self, type_: str) -> list[dict]:
        return [e for e in self.events if e["type"] == type_]

    def last(self, type_: str) -> dict:
        found = self.of(type_)
        if not found:
            raise AssertionError(f"no {type_} event; got {[e['type'] for e in self.events]}")
        return found[-1]

    def texts(self, bot: str | None = None) -> list[str]:
        return [e["text"] for e in self.of("text.done") if bot is None or e["bot"] == bot]
