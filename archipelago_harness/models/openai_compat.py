"""Any provider with an OpenAI-compatible chat completions API: OpenAI, DeepSeek, Mistral, Ollama,
vLLM, LM Studio and others. Needs the `openai` package (`pip install .[openai]`)."""
from __future__ import annotations

import json
import os
from typing import Any, AsyncIterator

from .base import ModelError

# name -> (base URL, environment variable with the key, default model)
PRESETS: dict[str, tuple[str, str, str]] = {
    "openai": ("https://api.openai.com/v1", "OPENAI_API_KEY", "gpt-4.1-mini"),
    "deepseek": ("https://api.deepseek.com", "DEEPSEEK_API_KEY", "deepseek-chat"),
    "mistral": ("https://api.mistral.ai/v1", "MISTRAL_API_KEY", "mistral-medium-latest"),
    "ollama": ("http://localhost:11434/v1", "", "llama3.1"),
}


class OpenAICompatModel:
    def __init__(self, *, base_url: str, api_key: str, model: str, timeout: float = 60.0, client: Any = None):
        if client is None:
            try:
                import openai
            except ImportError as e:
                raise SystemExit("This model needs the openai package: pip install '.[openai]'") from e
            client = openai.AsyncOpenAI(base_url=base_url, api_key=api_key or "none", timeout=timeout)
        self.client, self.model = client, model

    @classmethod
    def from_env(cls, provider: str) -> "OpenAICompatModel":
        """ARCHIPELAGO_MODEL=<provider>. ARCHIPELAGO_BASE_URL, ARCHIPELAGO_API_KEY and ARCHIPELAGO_MODEL_NAME override
        the preset; provider "custom" needs ARCHIPELAGO_BASE_URL."""
        base, key_var, name = PRESETS.get(provider, ("", "", ""))
        base = os.environ.get("ARCHIPELAGO_BASE_URL") or base
        if not base:
            raise SystemExit(f"Unknown model {provider!r}: set ARCHIPELAGO_BASE_URL, or use one of {', '.join(PRESETS)}")
        key = os.environ.get("ARCHIPELAGO_API_KEY") or (os.environ.get(key_var) if key_var else "") or ""
        if key_var and not key:
            raise SystemExit(f"ARCHIPELAGO_MODEL={provider} needs a key: set {key_var} (or ARCHIPELAGO_API_KEY)")
        return cls(base_url=base, api_key=key, model=os.environ.get("ARCHIPELAGO_MODEL_NAME") or name)

    async def stream(self, *, bot_id: str, system: str, messages: list[dict],
                     tools: list[dict]) -> AsyncIterator[dict]:
        request: dict[str, Any] = {"model": self.model, "stream": True,
                                   "messages": [{"role": "system", "content": system}, *messages]}
        if tools:
            request["tools"] = tools
        try:
            response = await self.client.chat.completions.create(**request)
            calls: dict[int, dict] = {}
            async for chunk in response:
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta
                if delta.content:
                    yield {"type": "text", "delta": delta.content}
                for c in delta.tool_calls or []:
                    slot = calls.setdefault(c.index, {"id": "", "name": "", "arguments": ""})
                    slot["id"] = c.id or slot["id"]
                    if c.function:
                        slot["name"] += c.function.name or ""
                        slot["arguments"] += c.function.arguments or ""
        except Exception as e:  # noqa: BLE001 - every provider error reaches the visitor the same way
            raise ModelError(f"The model is unavailable ({type(e).__name__}).") from e
        for i in sorted(calls):
            c = calls[i]
            try:
                args = json.loads(c["arguments"] or "{}")
            except json.JSONDecodeError:
                args = {"_invalid_json": c["arguments"]}
            yield {"type": "tool_call", "id": c["id"] or f"call_{i}", "name": c["name"], "arguments": args}
