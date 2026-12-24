"""How much of this computer the workflows may use: the general limits, for every project.

They are kept in the user's configuration folder, never in a project: ``resources.json``, with the memory and the disk
for results that may be needed again (``memory_mb``, ``disk_mb``; ``0``: none) and how many nodes run at once
(``parallel``). A workflow can set its own in place of each one.

``cache.key`` signs what the app writes in the cache of a project, so that results that come with a project from
another computer are not taken for good."""

import json
import math
import os
import secrets
import tempfile
import threading
from typing import Any, Dict

from databroom_gui.config import config_dir

FILE_NAME = "resources.json"
KEY_FILE = "cache.key"
DEFAULTS: Dict[str, Any] = {"memory_mb": 512, "disk_mb": 2048, "parallel": 2}
MAX_MB = 1024 * 1024
MAX_PARALLEL = 16
_lock = threading.RLock()


def _valid(name: str, value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if name == "parallel":
        return isinstance(value, int) and 1 <= value <= MAX_PARALLEL
    return math.isfinite(value) and 0 <= value <= MAX_MB


def read() -> Dict[str, Any]:
    """The limits; the default in place of one that is not there or is wrong."""
    try:
        found = json.loads((config_dir() / FILE_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        found = None
    known = found if isinstance(found, dict) else {}
    return {name: known[name] if _valid(name, known.get(name)) else value for name, value in DEFAULTS.items()}


def write(limits: Dict[str, Any]) -> Dict[str, Any]:
    """Keep the limits (already checked) and return them."""
    kept = {name: limits[name] for name in DEFAULTS}
    with _lock:
        _replace(FILE_NAME, json.dumps({"version": 1, **kept}, indent=2).encode("utf-8"))
    return kept


def cache_key() -> bytes:
    """The key of this computer, made the first time. Without a place to keep it, it lasts what the app does."""
    global _unkept
    with _lock:
        path = config_dir() / KEY_FILE
        try:
            key = path.read_bytes()
            if len(key) >= 32:
                return key
        except OSError:
            pass
        _unkept = _unkept or secrets.token_bytes(32)
        try:
            _replace(KEY_FILE, _unkept)
        except OSError:
            return _unkept
        made, _unkept = _unkept, b""
        return made


_unkept = b""


def _replace(name: str, content: bytes) -> None:
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix=f".{name}.", suffix=".tmp", dir=folder)
    with os.fdopen(handle, "wb") as file:
        file.write(content)
    os.replace(temporary, folder / name)
