"""Starts Databroom GUI for the end-to-end tests: the app built in the folder given, on the port given.

The fixtures start one per Playwright worker, with its own configuration, projects and temporary folders
(``DATABROOM_GUI_CONFIG_DIR``, ``DATABROOM_GUI_PROJECTS_DIR``, ``TMP``), so the tests never touch the user's."""

import sys
from pathlib import Path

import uvicorn

from databroom_gui.api.app import create_app


def main(static_dir: str, port: str) -> None:
    # with the requests: a failed test shows the end of this log
    uvicorn.run(create_app(static_dir=Path(static_dir)), host="127.0.0.1", port=int(port), log_level="info")


if __name__ == "__main__":
    main(*sys.argv[1:3])
