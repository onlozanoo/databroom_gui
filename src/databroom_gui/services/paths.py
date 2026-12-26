"""The full names of files and folders."""

import os
from pathlib import Path
from typing import Any


def real_path(path: Any) -> Path:
    """The full path without links nor ``..``. When it is of a computer of the network that does not answer it is given
    as it is written: before Python 3.12 that was an error on Windows."""
    try:
        return Path(os.path.realpath(path))
    except (OSError, ValueError):  # the second: it cannot be a name
        return Path(os.path.abspath(path))
