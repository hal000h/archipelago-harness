"""A scripted model: no network, no key. For tests, demos and working on a bot offline.

Each bot may have a `fake.py` with `policy(turn) -> Reply`:

    from archipelago_harness.models.fake import call, say

    def policy(turn):
        if turn.tool_result is not None:
            return say("Here it is.")
        return call("show_plan", title="Trip", steps=["Book", "Pack"])
"""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable


@dataclass
class Reply:
    text: str = ""
    calls: list[tuple[str, dict]] = field(default_factory=list)


def say(text: str) -> Reply:
    return Reply(text=text)


def call(name: str, **args: Any) -> Reply:
    return Reply(calls=[(name, args)])


@dataclass
class Turn:
    """What a policy sees."""
    bot_id: str
    messages: list[dict]
    tools: list[str]

    @property
    def last(self) -> dict:
        return self.messages[-1] if self.messages else {}

    @property
    def user_text(self) -> str:
        """The visitor's latest message (or note), whatever came after it."""
        for m in reversed(self.messages):
            if m["role"] == "user":
                return m.get("content") or ""
        return ""

    @property
    def tool_result(self) -> Any:
        """The latest tool result, if the model is answering one; else None. JSON is decoded."""
        if self.last.get("role") != "tool":
            return None
        try:
            return json.loads(self.last["content"])
        except (TypeError, ValueError):
            return self.last["content"]

    @property
    def tool_name(self) -> str | None:
        """The name of the tool whose result this is."""
        if self.last.get("role") != "tool":
            return None
        for m in reversed(self.messages):
            for c in m.get("tool_calls") or []:
                if c["id"] == self.last["tool_call_id"]:
                    return c["function"]["name"]
        return None


Policy = Callable[[Turn], Reply]


def default_policy(turn: Turn) -> Reply:
    if turn.tool_result is not None:
        return say("Done.")
    return say(f"(fake model) You said: {turn.user_text}")


class FakeModel:
    """Runs each bot's policy. `policies` maps bot ids to policies; the rest use default_policy."""

    def __init__(self, policies: dict[str, Policy] | None = None, delay: float = 0.0):
        self.policies = policies or {}
        self.delay = delay
        self.calls = 0

    async def stream(self, *, bot_id: str, system: str, messages: list[dict],
                     tools: list[dict]) -> AsyncIterator[dict]:
        self.calls += 1
        names = [t["function"]["name"] for t in tools]
        reply = self.policies.get(bot_id, default_policy)(Turn(bot_id, messages, names))
        for word in reply.text.split(" ") if reply.text else []:
            if self.delay:
                await asyncio.sleep(self.delay)
            yield {"type": "text", "delta": word + " "}
        for i, (name, args) in enumerate(reply.calls):
            yield {"type": "tool_call", "id": f"fake{self.calls}_{i}", "name": name, "arguments": args}


class NoModel:
    """Fails if anything calls the model: proves a path works by hand."""

    def stream(self, **_: Any) -> AsyncIterator[dict]:
        raise AssertionError("the model was called")
