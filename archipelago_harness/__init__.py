"""Archipelago harness: chatbots that draw on the page. Several bots, one chat, each on its own island."""
from .sdk import Bot, Ctx, Panel, action, tool

__all__ = ["Bot", "Ctx", "Panel", "action", "tool", "create_app"]
__version__ = "0.1.0"


def create_app(*args, **kwargs):
    """See archipelago_harness.app.create_app (imported lazily, so bots can import archipelago_harness without FastAPI)."""
    from .app import create_app as make
    return make(*args, **kwargs)
