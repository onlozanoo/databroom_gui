"""Folder listing for the in-app browser: subfolders and, on request, importable data files.

Only names, sizes and types are listed; file contents are never read here.
"""

import os
import string
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui.config import default_projects_dir
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.manifest import MANIFEST_NAME
from databroom_gui.services import core_adapter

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


PIPELINE_EXTENSIONS = {".json": "pipeline"}
FUNCTION_EXTENSIONS = {".py": "function", ".json": "macro"}  # the user's own operations


def list_folder(path: Optional[str], include_files: bool = False, kind: str = "data") -> Dict[str, Any]:
    """Subfolders of ``path`` and, with ``include_files``, its files of ``kind``: importable data files
    (``"data"``), pipeline files (``"pipeline"``, *.json) or the user's own operations (``"function"``: *.py
    functions and *.json macros)."""
    if path:
        folder = Path(path).expanduser()
    else:
        folder = default_projects_dir() if default_projects_dir().is_dir() else Path.home()
    folder = folder.resolve()
    if not folder.is_dir():
        raise ProjectError("not_found", "The folder does not exist", str(folder), 404)

    entries: List[Dict[str, Any]] = []
    files: List[Dict[str, Any]] = []
    if not include_files:
        extensions: Dict[str, str] = {}
    elif kind == "pipeline":
        extensions = PIPELINE_EXTENSIONS
    elif kind == "function":
        extensions = FUNCTION_EXTENSIONS
    else:
        extensions = core_adapter.importable_extensions()
    truncated = False
    try:
        with os.scandir(folder) as iterator:
            for entry in iterator:
                if len(entries) + len(files) >= MAX_ENTRIES:
                    truncated = True
                    break
                try:
                    if _is_hidden(entry):
                        continue
                    if entry.is_dir():
                        is_project = os.path.isfile(os.path.join(entry.path, MANIFEST_NAME))
                        entries.append({"name": entry.name, "path": entry.path, "is_project": is_project})
                    elif include_files and entry.is_file():
                        file_type = extensions.get(os.path.splitext(entry.name)[1].lower())
                        if file_type is not None:
                            files.append({"name": entry.name, "path": entry.path, "file_type": file_type,
                                          "size": entry.stat().st_size})
                except OSError:
                    continue
    except PermissionError as exc:
        raise ProjectError("permission_denied", "No permission to read this folder", str(folder), 403) from exc

    entries.sort(key=lambda item: item["name"].casefold())
    files.sort(key=lambda item: item["name"].casefold())
    parent = folder.parent if folder.parent != folder else None
    return {
        "path": str(folder),
        "parent": str(parent) if parent else None,
        "is_project": (folder / MANIFEST_NAME).is_file(),
        "entries": entries,
        "files": files,
        "truncated": truncated,
        "roots": roots(),
        "shortcuts": shortcuts(),
        "default_projects_dir": str(default_projects_dir()),
    }
