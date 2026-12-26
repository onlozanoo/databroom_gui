"""Folder listing for the in-app browser: subfolders and, on request, importable data files.

Only names, sizes and types are listed; file contents are never read here.
"""

import os
import string
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from databroom_gui.config import default_projects_dir
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.manifest import MANIFEST_NAME
from databroom_gui.services import core_adapter
from databroom_gui.services.paths import real_path

MAX_ENTRIES = 2000
MAX_SCAN_FILES = 1000  # data files listed to import a folder
SCAN_SECONDS = 15  # longest search in the subfolders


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


def scan_data_files(path: str, recursive: bool = False,
                    given_up: Callable[[], bool] = lambda: False) -> Dict[str, Any]:
    """The data files of a folder, to import them together: ``files`` with their ``relative_path`` and ``modified``
    (seconds since 1970). With ``recursive``, also those of its subfolders: the search ends (``truncated``) after
    MAX_SCAN_FILES or SCAN_SECONDS, or when nobody waits for it. ``unreadable``: subfolders without permission."""
    folder = Path(path or "").expanduser()
    if not path or not folder.is_dir():
        raise ProjectError("not_found", "The folder does not exist", str(folder), 404)
    deadline = time.monotonic() + SCAN_SECONDS
    try:
        found = core_adapter.scan_folder(str(folder), recursive, MAX_SCAN_FILES,
                                         lambda: given_up() or time.monotonic() > deadline)
    except OSError as exc:
        raise ProjectError("permission_denied", "No permission to read this folder", str(folder), 403) from exc
    found["files"] = [file for file in found["files"] if file["name"] != MANIFEST_NAME]
    return found


PIPELINE_EXTENSIONS = {".json": "pipeline"}
FUNCTION_EXTENSIONS = {".py": "function", ".json": "macro"}  # the user's own operations
BUNDLE_EXTENSIONS = {core_adapter.BUNDLE_SUFFIX: "bundle"}
KINDS = {"pipeline": PIPELINE_EXTENSIONS, "function": FUNCTION_EXTENSIONS, "bundle": BUNDLE_EXTENSIONS,
         "workflow": {".json": "workflow", **BUNDLE_EXTENSIONS}}


def list_folder(path: Optional[str], include_files: bool = False, kind: str = "data") -> Dict[str, Any]:
    """Subfolders of ``path`` and, with ``include_files``, its files of ``kind``: importable data files
    (``"data"``), pipeline files (``"pipeline"``, *.json), the user's own operations (``"function"``: *.py
    functions and *.json macros), workflows (``"workflow"``, *.json and *.broomflow) or whole projects (``"bundle"``,
    *.broomflow: what is in each one is not read here)."""
    if path:
        folder = Path(path).expanduser()
    else:
        folder = default_projects_dir() if default_projects_dir().is_dir() else Path.home()
    folder = real_path(folder)
    if not folder.is_dir():
        raise ProjectError("not_found", "The folder does not exist", str(folder), 404)

    entries: List[Dict[str, Any]] = []
    files: List[Dict[str, Any]] = []
    extensions: Dict[str, str] = {}
    if include_files:
        extensions = KINDS.get(kind) or core_adapter.importable_extensions()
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
