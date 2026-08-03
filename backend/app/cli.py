from __future__ import annotations

import argparse
import os
from collections.abc import Sequence


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="demoform-sidecar")
    commands = root.add_subparsers(dest="command", required=True)
    api = commands.add_parser("api")
    api.add_argument("--port", type=int, default=0)
    commands.add_parser("worker")
    return root


def main(argv: Sequence[str] | None = None) -> None:
    args = parser().parse_args(argv)
    if args.command == "api":
        os.environ["API_PORT"] = str(args.port)
        from app.main import run

        run()
        return
    from app.worker import run

    run()


if __name__ == "__main__":
    main()
