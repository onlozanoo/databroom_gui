"""Per-user locations (no third-party dependency)."""

import os
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Callable, TypeVar

APP_DIR_NAME = "databroom"
STATE_MEMORY_MB = 512  # default of state_memory_mb()
SAMPLE_THRESHOLD = 1_000_000  # a file with more rows opens as a sample unless the user chooses otherwise
SAMPLE_ROWS = 100_000  # its size then (the first rows)
WAITS = (0.01, 0.03, 0.1, 0.3)  # seconds before each new try at a file of the configuration that is in use
_files = threading.Lock()
T = TypeVar("T")


def config_dir() -> Path:
    """Folder for user-level GUI state (recent projects). ``DATABROOM_GUI_CONFIG_DIR`` overrides it."""
    override = os.environ.get("DATABROOM_GUI_CONFIG_DIR")
    if override:
        return Path(override)
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / APP_DIR_NAME


def _insist(action: Callable[[], T]) -> T:
    """Windows does not replace a file that is being read, nor read one that is being replaced. It is a matter of
    moments: another request (they take turns, ``_files``), another copy of the app or the antivirus."""
    with _files:
        for wait in WAITS:
            try:
                return action()
            except PermissionError:
                time.sleep(wait)
        return action()


def read_config(name: str) -> bytes:
    """A file of the user's configuration folder (OSError when it is not there)."""
    return _insist((config_dir() / name).read_bytes)


def write_config(name: str, content: bytes) -> None:
    """Write a file of the user's configuration folder in one step."""
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix=f".{name}.", suffix=".tmp", dir=folder)
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(content)
        _insist(lambda: os.replace(temporary, folder / name))
    except BaseException:
        os.unlink(temporary)
        raise


def sessions_dir() -> Path:
    """Folder of the quick sessions, on this computer. Not the system's temporary folder, which may be emptied: a
    session with unsaved changes is kept until the user recovers or discards it."""
    if os.environ.get("DATABROOM_GUI_CONFIG_DIR"):
        return config_dir() / "sessions"
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state")
    return base / APP_DIR_NAME / "sessions"


def state_memory_mb() -> float:
    """Memory for the earlier states of the dataset in use, besides its original data and its current state
    (``DATABROOM_GUI_STATE_MEMORY_MB`` overrides it; ``0`` keeps none). Results do not depend on it: a state
    that is not in memory is computed again."""
    try:
        value = float(os.environ.get("DATABROOM_GUI_STATE_MEMORY_MB", ""))
    except ValueError:
        return STATE_MEMORY_MB
    return value if 0 <= value < float("inf") else STATE_MEMORY_MB


def default_projects_dir() -> Path:
    """Suggested parent folder for new projects: Documents/Databroom (``DATABROOM_GUI_PROJECTS_DIR`` overrides it)."""
    override = os.environ.get("DATABROOM_GUI_PROJECTS_DIR")
    if override:
        return Path(override)
    documents = Path.home() / "Documents"
    return (documents if documents.is_dir() else Path.home()) / "Databroom"
