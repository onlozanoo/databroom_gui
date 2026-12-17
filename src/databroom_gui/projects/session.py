"""The project open in this app instance (one at a time) and its unsaved state."""

import re
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, Optional

from databroom_gui import __version__
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import recent
from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import core_adapter

TEMP_PREFIX = "databroom-session-"
MAX_NAME_LENGTH = 100
_FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


def check_name(name: str) -> str:
    """A project name that is also a valid folder name on every platform."""
    clean = (name or "").strip()
    if (not clean or len(clean) > MAX_NAME_LENGTH or _FORBIDDEN.search(clean) or clean.endswith(".")
            or clean in (".", "..") or clean.split(".")[0].upper() in _RESERVED):
        raise ProjectError("invalid_name", "Invalid project name: avoid < > : \" / \\ | ? * and a trailing dot")
    return clean


def _written_by() -> Dict[str, str]:
    return {"databroom_gui": __version__, "databroom": core_adapter.core_version()}


def _prepare_target(parent: str, name: str) -> Path:
    if not parent:
        raise ProjectError("invalid_path", "Choose a location for the project")
    target = Path(parent).expanduser() / check_name(name)
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise ProjectError("already_exists", "A non-empty folder with that name already exists", str(target), 409)
    return target


class ProjectSession:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.folder: Optional[Path] = None
        self.manifest: Optional[Dict[str, Any]] = None
        self.temporary = False
        self.dirty = False

    # -- state --------------------------------------------------------------
    def state(self) -> Optional[Dict[str, Any]]:
        with self._lock:
            if self.manifest is None or self.folder is None:
                return None
            return {
                "path": str(self.folder),
                "temporary": self.temporary,
                "dirty": self.dirty,
                "summary": mf.summary(self.manifest),
                "manifest": self.manifest,
            }

    def _require(self) -> Dict[str, Any]:
        if self.manifest is None or self.folder is None:
            raise ProjectError("no_project", "No project is open", status_code=409)
        return self.manifest

    def _guard_unsaved(self, discard: bool) -> None:
        if self.manifest is not None and self.dirty and not discard:
            raise ProjectError("unsaved_changes", "The open project has unsaved changes", str(self.folder), 409)

    def _release(self) -> None:
        """Forget the current project, deleting it when it is a temporary session."""
        if self.temporary and self.folder is not None and self.folder.name.startswith(TEMP_PREFIX):
            shutil.rmtree(self.folder, ignore_errors=True)
        self.folder, self.manifest, self.temporary, self.dirty = None, None, False, False

    # -- lifecycle ------------------------------------------------------------
    def create(self, parent: str, name: str, discard: bool = False) -> Dict[str, Any]:
        with self._lock:
            self._guard_unsaved(discard)
            target = _prepare_target(parent, name)
            try:
                target.mkdir(parents=True, exist_ok=True)
                mf.create_layout(target)
                manifest = mf.new_manifest(target.name, _written_by())
                mf.write(target, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot create the project: {exc}", str(target)) from exc
            self._release()
            self.folder, self.manifest = target, manifest
            recent.touch(target, manifest["name"], 0)
            return self.state()

    def open(self, path: str, discard: bool = False) -> Dict[str, Any]:
        with self._lock:
            folder = Path(path or "").expanduser()
            if folder.name == mf.MANIFEST_NAME:
                folder = folder.parent
            if not folder.is_dir():
                raise ProjectError("not_found", "The folder does not exist", str(folder), 404)
            if self.folder is not None and not self.temporary and folder.resolve() == self.folder.resolve():
                return self.state()
            self._guard_unsaved(discard)
            manifest = mf.read(folder, core_adapter.validate_steps)
            self._release()
            self.folder, self.manifest = folder, manifest
            recent.touch(folder, manifest["name"], len(manifest["datasets"]))
            return self.state()

    def quick_session(self, discard: bool = False) -> Dict[str, Any]:
        with self._lock:
            self._guard_unsaved(discard)
            folder = Path(tempfile.mkdtemp(prefix=TEMP_PREFIX))
            mf.create_layout(folder)
            manifest = mf.new_manifest("Quick session", _written_by())
            mf.write(folder, manifest)
            self._release()
            self.folder, self.manifest, self.temporary = folder, manifest, True
            return self.state()

    def close(self, discard: bool = False) -> None:
        with self._lock:
            self._guard_unsaved(discard)
            self._release()

    # -- editing ----------------------------------------------------------------
    def rename(self, name: str) -> Dict[str, Any]:
        with self._lock:
            manifest = self._require()
            clean = check_name(name)
            if clean != manifest["name"]:
                manifest["name"] = clean
                self.dirty = True
            return self.state()

    def save(self) -> Dict[str, Any]:
        with self._lock:
            manifest = self._require()
            if self.temporary:
                raise ProjectError("temporary_project", "A quick session must be saved as a project first", status_code=409)
            manifest["updated_at"] = mf.now_iso()
            manifest["written_by"] = _written_by()
            try:
                mf.write(self.folder, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot save the project: {exc}", str(self.folder)) from exc
            self.dirty = False
            recent.update(self.folder, manifest["name"], len(manifest["datasets"]))
            return self.state()

    def save_as(self, parent: str, name: str) -> Dict[str, Any]:
        """Turn the quick session into a project folder (copies its files, then deletes the temporary folder)."""
        with self._lock:
            manifest = self._require()
            if not self.temporary:
                raise ProjectError("not_temporary", "Only a quick session can be saved as a new project")
            target = _prepare_target(parent, name)
            try:
                shutil.copytree(self.folder, target, dirs_exist_ok=True)
                manifest["name"] = target.name
                manifest["updated_at"] = mf.now_iso()
                manifest["written_by"] = _written_by()
                mf.write(target, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot save the project: {exc}", str(target)) from exc
            old = self.folder
            self.folder, self.temporary, self.dirty = target, False, False
            if old is not None and old.name.startswith(TEMP_PREFIX):
                shutil.rmtree(old, ignore_errors=True)
            recent.touch(target, manifest["name"], len(manifest["datasets"]))
            return self.state()
