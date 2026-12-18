"""Load bots from a folder: each `<folder>/<id>/bot.py` defines one `Bot` subclass."""
from __future__ import annotations

import importlib.util
import inspect
import logging
import sys
from dataclasses import dataclass, field
from pathlib import Path

from .sdk import Bot, collect

log = logging.getLogger(__name__)

BUILTIN_TOOLS = {"ask_user", "update_tasks", "handoff", "draw_panel"}


@dataclass
class Registry:
    bots: dict[str, Bot] = field(default_factory=dict)
    policies: dict = field(default_factory=dict)      # bot id -> fake policy, from fake.py
    errors: dict[str, str] = field(default_factory=dict)

    def get(self, bot_id: str) -> Bot:
        if bot_id not in self.bots:
            raise KeyError(f"No bot {bot_id!r}; loaded: {', '.join(self.bots) or 'none'}")
        return self.bots[bot_id]

    def summary(self) -> list[dict]:
        return [{"id": b.id, "name": b.name, "description": b.description} for b in self.bots.values()]

    def add(self, bot: Bot, directory: Path | None = None) -> Bot:
        """Register a bot instance (also how tests add bots without a folder)."""
        bot.dir = directory
        bot.id = bot.id or (directory.name if directory else type(bot).__name__.lower())
        bot.name = bot.name or bot.id.replace("_", " ").title()
        if not bot.prompt and directory and (directory / "prompt.md").is_file():
            bot.prompt = (directory / "prompt.md").read_text(encoding="utf-8")
        collect(bot)
        clash = BUILTIN_TOOLS & set(bot.tools)
        if clash:
            raise ValueError(f"{bot.id}: tool names {sorted(clash)} are built in; rename them")
        self.bots[bot.id] = bot
        return bot


def _import(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def load(folder: str | Path) -> Registry:
    """Every bot in `folder`. A bot that fails to load is reported in `errors`, not raised."""
    reg = Registry()
    folder = Path(folder).resolve()
    if not folder.is_dir():
        raise SystemExit(f"No bots folder at {folder}")
    for d in sorted(p for p in folder.iterdir() if (p / "bot.py").is_file() and not p.name.startswith(("_", "."))):
        try:
            module = _import(d / "bot.py", f"archipelago_bots.{d.name}")
            classes = [c for _, c in inspect.getmembers(module, inspect.isclass)
                       if issubclass(c, Bot) and c is not Bot and c.__module__ == module.__name__]
            if len(classes) != 1:
                raise ValueError(f"bot.py must define exactly one Bot subclass, found {len(classes)}")
            bot = reg.add(classes[0](), d)
            if (d / "fake.py").is_file():
                fake = _import(d / "fake.py", f"archipelago_bots.{d.name}_fake")
                if hasattr(fake, "policy"):
                    reg.policies[bot.id] = fake.policy
        except Exception as e:  # noqa: BLE001 - one broken bot mustn't stop the others
            reg.errors[d.name] = f"{type(e).__name__}: {e}"
            log.error("bot %s not loaded: %s", d.name, reg.errors[d.name])
    return reg
