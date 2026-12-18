"""The web server: the demo page, the browser files, and one WebSocket per visitor."""
from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import models, registry
from .protocol import ProtocolError, parse_client_event
from .registry import Registry
from .session import Session

log = logging.getLogger(__name__)
WEB = Path(__file__).parent / "web"
REVALIDATE = {"Cache-Control": "no-cache"}       # browsers check for a newer file before using their copy


class WebFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers.update(REVALIDATE)
        return response


def create_app(bots: str | Path | Registry, model=None) -> FastAPI:
    """`bots`: a folder of bots, or a Registry. `model`: defaults to ARCHIPELAGO_MODEL (fake if unset)."""
    reg = bots if isinstance(bots, Registry) else registry.load(bots)
    model = model or models.from_env(reg.policies)
    app = FastAPI(title="Archipelago harness")
    app.state.registry, app.state.sessions = reg, {}
    app.mount("/harness", WebFiles(directory=WEB), name="harness")

    @app.get("/")
    def index():
        return FileResponse(WEB / "index.html", headers=REVALIDATE)

    @app.get("/api/bots")
    def bots_list():
        return {"bots": reg.summary(), "errors": reg.errors}

    @app.websocket("/ws")
    async def chat(ws: WebSocket):
        await ws.accept()
        session = Session(reg, model)
        app.state.sessions[session.id] = session
        await ws.send_json({"type": "hello", "session": session.id, "bots": reg.summary()})
        inbox: asyncio.Queue[dict] = asyncio.Queue()

        async def pump():
            while True:
                await ws.send_json(await session.outbox.get())

        async def work():
            # One event at a time, in order: a message sent while the bot is replying waits its turn.
            while True:
                await session.handle(await inbox.get())

        tasks = [asyncio.create_task(pump()), asyncio.create_task(work())]
        try:
            while True:
                raw = await ws.receive_text()
                try:
                    inbox.put_nowait(parse_client_event(json.loads(raw)))
                except (ProtocolError, json.JSONDecodeError) as e:
                    await ws.send_json({"type": "error", "message": f"Bad message: {e}"})
        except WebSocketDisconnect:
            pass
        finally:
            for t in tasks:
                t.cancel()
            app.state.sessions.pop(session.id, None)

    return app
