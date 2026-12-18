"""The interface every model adapter implements.

Messages use the OpenAI chat format, which most providers accept:
  {"role": "user", "content": "…"}
  {"role": "assistant", "content": "…", "tool_calls": [{"id", "type": "function", "function": {"name", "arguments"}}]}
  {"role": "tool", "tool_call_id": "…", "content": "…"}

`stream` yields events:
  {"type": "text", "delta": "…"}                                  part of the reply
  {"type": "tool_call", "id": "…", "name": "…", "arguments": {…}}  once per call, complete
"""
from __future__ import annotations

from typing import AsyncIterator, Protocol


class ModelError(Exception):
    """The model couldn't answer. The message is shown to the visitor."""


class Model(Protocol):
    def stream(self, *, bot_id: str, system: str, messages: list[dict],
               tools: list[dict]) -> AsyncIterator[dict]: ...
