"""Recently opened projects, stored in the user config dir (never inside a project)."""

import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, List

from databroom_gui.config import config_dir
from databroom_gui.projects.manifest import MANIFEST_NAME, now_iso

MAX_RECENT = 20
FILE_NAME = "recent.json"


def _file() -> Path:
    return config_dir() / FILE_NAME


def _key(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def load() -> List[Dict[str, Any]]:
    try:
        data = json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    items = data.get("projects", []) if isinstance(data, dict) else []
    return [item for item in items if isinstance(item, dict) and isinstance(item.get("path"), str)]


def _save(items: List[Dict[str, Any]]) -> None:
    folder = config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".recent.", suffix=".tmp", dir=folder)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump({"version": 1, "projects": items[:MAX_RECENT]}, handle, indent=2, ensure_ascii=False)
    os.replace(tmp, _file())


def touch(path: Path, name: str, datasets: int) -> None:
    """Put a project at the top of the list."""
    entry = {"path": str(path), "name": name, "datasets": datasets, "last_opened": now_iso()}
    items = [item for item in load() if _key(item["path"]) != _key(str(path))]
    _save([entry] + items)


def update(path: Path, name: str, datasets: int) -> None:
    """Refresh name / dataset count of a listed project without reordering."""
    items = load()
    for item in items:
        if _key(item["path"]) == _key(str(path)):
            item.update(name=name, datasets=datasets)
    _save(items)


def remove(path: str) -> None:
    _save([item for item in load() if _key(item["path"]) != _key(path)])


def listing() -> List[Dict[str, Any]]:
    """Recent projects, flagging those whose folder or manifest no longer exists."""
    return [dict(item, available=(Path(item["path"]) / MANIFEST_NAME).is_file()) for item in load()]
