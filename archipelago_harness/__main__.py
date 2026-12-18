"""archipelago serve [BOTS_FOLDER] [--port 8800]   (or: python -m archipelago_harness serve …)
archipelago check [BOTS_FOLDER]"""
from __future__ import annotations

import argparse
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="archipelago")
    sub = parser.add_subparsers(dest="command", required=True)
    serve = sub.add_parser("serve", help="run the web server")
    serve.add_argument("bots", nargs="?", default="bots")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8800)
    check = sub.add_parser("check", help="load the bots and list their tools and actions")
    check.add_argument("bots", nargs="?", default="bots")
    args = parser.parse_args(argv)

    from . import registry
    reg = registry.load(args.bots)
    if args.command == "check":
        for bot in reg.bots.values():
            print(f"ok   {bot.id:<12} tools: {', '.join(bot.tools) or '-'}   actions: {', '.join(bot.actions) or '-'}"
                  + ("   canvas" if bot.canvas else "") + ("   fake" if bot.id in reg.policies else ""))
        for name, err in reg.errors.items():
            print(f"FAIL {name:<12} {err}")
        return 1 if reg.errors or not reg.bots else 0

    import uvicorn

    from .app import create_app
    uvicorn.run(create_app(reg), host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
