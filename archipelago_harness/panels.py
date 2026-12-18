"""Render a bot's panel templates (Jinja2, from `<bot>/panels/`)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape

MAX_MODEL_HTML = 200_000        # characters of HTML the model may draw in one panel


@lru_cache(maxsize=None)
def _env(folder: str) -> Environment:
    env = Environment(loader=FileSystemLoader(folder), autoescape=select_autoescape(default=True),
                      undefined=StrictUndefined)
    env.filters["tojson_attr"] = _tojson_attr
    return env


def _tojson_attr(value) -> str:
    """For data-args='{{ {"id": 3} | tojson_attr }}': JSON, safe inside an attribute."""
    import json

    from markupsafe import Markup, escape
    return Markup(escape(json.dumps(value, ensure_ascii=False)))


def render(bot_dir: Path | None, template: str, data: dict) -> str:
    if bot_dir is None or not (Path(bot_dir) / "panels" / template).is_file():
        raise FileNotFoundError(f"No panel template {template!r} in {bot_dir}/panels")
    return _env(str(Path(bot_dir) / "panels")).get_template(template).render(**data)
