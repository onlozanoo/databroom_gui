"""Code the user trusts to run, stored on this computer (user config dir), never inside a project.

Running a script runs code with the user's permissions, so the first run asks for confirmation. The answer is
kept per file (absolute path) and per content (SHA-256): a project received from someone else carries no trust,
and a file changed outside the app is asked about again. Saving a trusted script from the app's own editor
keeps it trusted (the user wrote the change).

A user's function (an operation of their own) is trusted by its content alone: the same code, already confirmed, is
not asked about again in another project."""

import hashlib
import json
import os
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

from databroom_gui.config import config_dir

FILE_NAME = "trusted_scripts.json"
FUNCTIONS_FILE = "trusted_functions.json"
_lock = threading.RLock()  # a run may ask while another request writes


def digest(path: Path) -> str:
    """SHA-256 of the file's bytes."""
    sha = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 16), b""):
            sha.update(block)
    return sha.hexdigest()


def _key(path: Path) -> str:
    return os.path.normcase(os.path.abspath(path))


def _read(file_name: str, section: str) -> Dict[str, Any]:
    try:
        data = json.loads((config_dir() / file_name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    found = data.get(section) if isinstance(data, dict) else None
    return {key: value for key, value in found.items() if isinstance(key, str)} if isinstance(found, dict) else {}


def _write(file_name: str, section: str, entries: Dict[str, Any]) -> None:
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".trusted.", suffix=".tmp", dir=folder)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump({"version": 1, section: entries}, handle, indent=2, ensure_ascii=False)
    os.replace(tmp, folder / file_name)


def _load() -> Dict[str, str]:
    return {key: value for key, value in _read(FILE_NAME, "scripts").items() if isinstance(value, str)}


def _save(scripts: Dict[str, str]) -> None:
    _write(FILE_NAME, "scripts", scripts)


def is_trusted(path: Path, sha256: str) -> bool:
    return _load().get(_key(path)) == sha256


def trust(path: Path, sha256: str) -> None:
    scripts = _load()
    scripts[_key(path)] = sha256
    _save(scripts)


def carry(path: Path, before: Optional[str], after: str) -> None:
    """The app wrote ``path`` (``before`` -> ``after``): a script trusted as it was stays trusted."""
    scripts = _load()
    if before is not None and scripts.get(_key(path)) == before:
        scripts[_key(path)] = after
        _save(scripts)


def is_function_trusted(sha256: str) -> bool:
    with _lock:
        return sha256 in _read(FUNCTIONS_FILE, "functions")


def trust_functions(codes: Iterable[str]) -> None:
    """Trust the functions whose code has these SHA-256."""
    with _lock:
        known = _read(FUNCTIONS_FILE, "functions")
        new = [code for code in codes if code not in known]
        if new:
            known.update({code: datetime.now(timezone.utc).isoformat(timespec="seconds") for code in new})
            _write(FUNCTIONS_FILE, "functions", known)
