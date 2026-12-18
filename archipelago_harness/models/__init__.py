"""Model adapters. `from_env` picks one with ARCHIPELAGO_MODEL (default: fake)."""
from __future__ import annotations

import os

from .base import Model, ModelError
from .fake import FakeModel, NoModel


def from_env(policies: dict | None = None) -> Model:
    kind = os.environ.get("ARCHIPELAGO_MODEL", "fake")
    if kind == "fake":
        return FakeModel(policies, delay=float(os.environ.get("ARCHIPELAGO_FAKE_DELAY", "0.02")))
    from .openai_compat import OpenAICompatModel
    return OpenAICompatModel.from_env(kind)


__all__ = ["Model", "ModelError", "FakeModel", "NoModel", "from_env"]
