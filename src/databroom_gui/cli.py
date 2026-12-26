"""``databroom-gui`` entry point: starts the local server and opens the browser."""

import argparse
import os
import threading
import webbrowser
from typing import List, Optional
from urllib.parse import quote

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
    # polars and pyarrow (mimalloc) give freed memory back to the system sooner: after processing a whole dataset
    # the app would go on taking all its size. It has to be set before they are imported
    os.environ.setdefault("MIMALLOC_PURGE_DELAY", "0")

    import uvicorn

    from databroom_gui import __version__
    from databroom_gui.api.app import create_app
    from databroom_gui.api.security import LOOPBACK_HOSTS
    from databroom_gui.services.function_runner import functions

    url = f"http://{args.host}:{args.port}/"
    if not args.no_browser:
        # an address for each version: the page of 1.0.1 or earlier may still be kept by the browser under the plain one
        threading.Timer(1.0, webbrowser.open, args=(f"{url}?v={quote(__version__)}",)).start()
    print(f"Databroom GUI running at {url} (Ctrl+C to stop)")

    class Server(uvicorn.Server):
        def handle_exit(self, sig, frame) -> None:
            functions.shutdown()  # a function that is running would make the server wait for its request
            super().handle_exit(sig, frame)

    app = create_app(allowed_hosts=(*LOOPBACK_HOSTS, args.host))
    server = Server(uvicorn.Config(app, host=args.host, port=args.port, log_level="warning"))
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    return 0 if server.started else 3  # uvicorn's own code when it could not start
