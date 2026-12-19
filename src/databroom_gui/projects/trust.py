"""Scripts the user trusts to run, stored on this computer (user config dir), never inside a project.

Running a script runs code with the user's permissions, so the first run asks for confirmation. The answer is
kept per file (absolute path) and per content (SHA-256): a project received from someone else carries no trust,
and a file changed outside the app is asked about again. Saving a trusted script from the app's own editor
keeps it trusted (the user wrote the change)."""

import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Dict, Optional

from databroom_gui.config import config_dir

FILE_NAME = "trusted_scripts.json"


def digest(path: Path) -> str:
    """SHA-256 of the file's bytes."""
    sha = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 16), b""):
            sha.update(block)
    return sha.hexdigest()


def _key(path: Path) -> str:
    return os.path.normcase(os.path.abspath(path))


def _load() -> Dict[str, str]:
    try:
        data = json.loads((config_dir() / FILE_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    scripts = data.get("scripts") if isinstance(data, dict) else None
    return {key: value for key, value in (scripts or {}).items() if isinstance(key, str) and isinstance(value, str)}


def _save(scripts: Dict[str, str]) -> None:
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".trusted.", suffix=".tmp", dir=folder)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump({"version": 1, "scripts": scripts}, handle, indent=2, ensure_ascii=False)
    os.replace(tmp, folder / FILE_NAME)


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
