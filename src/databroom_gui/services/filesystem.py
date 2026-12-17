"""Folder listing for the in-app folder browser (directories only, never file contents)."""

import os
import string
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.config import default_projects_dir
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.manifest import MANIFEST_NAME

MAX_ENTRIES = 2000


def roots() -> List[str]:
    if sys.platform == "win32":
        return [f"{letter}:\\" for letter in string.ascii_uppercase if os.path.exists(f"{letter}:\\")]
    return ["/"]


def _is_hidden(entry: os.DirEntry) -> bool:
    if entry.name.startswith((".", "$")):
        return True
    attributes = getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0)
    return bool(attributes & 0x2)  # FILE_ATTRIBUTE_HIDDEN on Windows


def shortcuts() -> List[Dict[str, str]]:
    items = [("home", Path.home()), ("documents", Path.home() / "Documents"), ("projects", default_projects_dir())]
    return [{"id": key, "path": str(path)} for key, path in items if path.is_dir()]


def list_folder(path: Optional[str]) -> Dict[str, Any]:
    if path:
        folder = Path(path).expanduser()
    else:
        folder = default_projects_dir() if default_projects_dir().is_dir() else Path.home()
    folder = folder.resolve()
    if not folder.is_dir():
        raise ProjectError("not_found", "The folder does not exist", str(folder), 404)

    entries = []
    truncated = False
    try:
        with os.scandir(folder) as iterator:
            for entry in iterator:
                try:
                    if not entry.is_dir() or _is_hidden(entry):
                        continue
                    is_project = os.path.isfile(os.path.join(entry.path, MANIFEST_NAME))
                except OSError:
                    continue
                if len(entries) >= MAX_ENTRIES:
                    truncated = True
                    break
                entries.append({"name": entry.name, "path": entry.path, "is_project": is_project})
    except PermissionError as exc:
        raise ProjectError("permission_denied", "No permission to read this folder", str(folder), 403) from exc

    entries.sort(key=lambda item: item["name"].casefold())
    parent = folder.parent if folder.parent != folder else None
    return {
        "path": str(folder),
        "parent": str(parent) if parent else None,
        "is_project": (folder / MANIFEST_NAME).is_file(),
        "entries": entries,
        "truncated": truncated,
        "roots": roots(),
        "shortcuts": shortcuts(),
        "default_projects_dir": str(default_projects_dir()),
    }
