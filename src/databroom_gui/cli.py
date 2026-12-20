"""``databroom-gui`` entry point: starts the local server and opens the browser."""

import argparse
import os
import threading
import webbrowser
from typing import List, Optional

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="databroom-gui", description="Start the Databroom GUI.")
    parser.add_argument("--host", default=DEFAULT_HOST, help=f"Interface to bind (default: {DEFAULT_HOST}).")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port (default: {DEFAULT_PORT}).")
    parser.add_argument("--no-browser", action="store_true", help="Do not open the browser.")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    # polars and pyarrow (mimalloc) give freed memory back to the system at once instead of keeping it: after
    # processing a whole dataset the app would go on taking its size. It has to be set before they are imported
    os.environ.setdefault("MIMALLOC_PURGE_DELAY", "0")

    import uvicorn

    from databroom_gui.api.app import create_app
    from databroom_gui.api.security import LOOPBACK_HOSTS

    url = f"http://{args.host}:{args.port}/"
    if not args.no_browser:
        threading.Timer(1.0, webbrowser.open, args=(url,)).start()
    print(f"Databroom GUI running at {url} (Ctrl+C to stop)")
    uvicorn.run(create_app(allowed_hosts=(*LOOPBACK_HOSTS, args.host)), host=args.host, port=args.port, log_level="warning")
    return 0
