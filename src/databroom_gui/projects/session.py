"""The project open in this app instance (one at a time) and its unsaved state."""

import re
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from databroom_gui import __version__
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import recent
from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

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
        self._frames: Dict[str, Any] = {}  # dataset id -> loaded Core frame (built on first use)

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
        self._frames = {}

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

    # -- datasets -----------------------------------------------------------------
    def _engine(self) -> str:
        return str((self.manifest or {}).get("settings", {}).get("engine") or "auto")

    def import_dataset(self, path: str, copy: bool = False, name: Optional[str] = None,
                       sep: Optional[str] = None, sheet: Optional[str] = None) -> Dict[str, Any]:
        """Add a file as a new dataset (linked by default) and make it the active one."""
        with self._lock:
            manifest = self._require()
            file = Path(path or "").expanduser()
            if not file.is_file():
                raise ProjectError("not_found", "The file does not exist", str(file), 404)
            file = file.resolve()
            file_type = core_adapter.file_type_of(str(file))
            if file_type is None:
                raise ProjectError("unsupported_file", "This file type cannot be imported", str(file))
            options = ds.read_options(file_type, sep, sheet)
            try:  # read first: a file Core cannot read is never copied nor added
                frame = core_adapter.load(str(file), file_type, options, self._engine())
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
            if copy:
                stored, storage = ds.copy_into_project(self.folder, file), "copied"
            else:
                stored, storage = str(file), "linked"
            display = ds.unique_name(manifest, name or file.stem)
            alias = ds.unique_alias(manifest, display)
            manifest["sources"][alias] = {"path": stored, "storage": storage, "file_type": file_type,
                                          "read_options": options}
            dataset = ds.new_dataset(display, alias)
            manifest["datasets"].append(dataset)
            manifest["ui"]["active_dataset"] = dataset["id"]
            self._frames[dataset["id"]] = frame
            self.dirty = True
            return self.state()

    def _frame(self, dataset: Dict[str, Any]):
        frame = self._frames.get(dataset["id"])
        if frame is not None:
            return frame
        source = self.manifest["sources"].get(dataset.get("source"))
        if source is None:
            raise ProjectError("source_missing", "The dataset has no source file", status_code=409)
        path = ds.source_path(self.folder, source)
        if not path.is_file():
            raise ProjectError("source_missing", "The source file was not found", str(path), 409)
        file_type = source.get("file_type") or core_adapter.file_type_of(str(path))
        try:
            frame = core_adapter.replay(str(path), file_type, source.get("read_options") or {},
                                        dataset["steps"], self._engine())
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(path), 422) from exc
        self._frames[dataset["id"]] = frame
        return frame

    def preview(self, dataset_id: str, limit: int) -> Dict[str, Any]:
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            data = core_adapter.preview(self._frame(dataset), limit)
            data["dataset_id"] = dataset_id
            return data

    def rows(self, dataset_id: str, offset: int, limit: int) -> Dict[str, Any]:
        """A window of rows of the dataset's current state (for the virtualized table)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            data = core_adapter.rows(self._frame(dataset), offset, limit)
            data["dataset_id"] = dataset_id
            return data

    def preview_step(self, dataset_id: str, function: str, args: List[Any], kwargs: Dict[str, Any],
                     sample_rows: int, shown_rows: int) -> Dict[str, Any]:
        """Effect of one operation on the first rows of the dataset's current state (nothing changes)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            frame = self._frame(dataset)
            try:
                data = core_adapter.preview_step(frame, function, args, kwargs, sample_rows, shown_rows)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            data["dataset_id"] = dataset_id
            return data

    def apply_step(self, dataset_id: str, function: str, args: List[Any], kwargs: Dict[str, Any]) -> Dict[str, Any]:
        """Run one Core operation on the dataset and record it as a new step."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            frame = self._frame(dataset)
            try:
                step = core_adapter.apply_step(frame, function, args, kwargs)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            dataset["steps"].append(ds.new_step(step))
            self.dirty = True
            return self.state()

    def select_dataset(self, dataset_id: Optional[str]) -> Dict[str, Any]:
        """Remember the active dataset (UI state: does not mark the project as changed)."""
        with self._lock:
            manifest = self._require()
            if dataset_id is not None:
                ds.find(manifest, dataset_id)
            manifest["ui"]["active_dataset"] = dataset_id
            return self.state()

    def remove_dataset(self, dataset_id: str) -> Dict[str, Any]:
        """Remove a dataset from the project. Its file (linked or copied) is never deleted."""
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            manifest["datasets"].remove(dataset)
            self._frames.pop(dataset_id, None)
            alias = dataset.get("source")
            if alias and not any(other.get("source") == alias for other in manifest["datasets"]):
                manifest["sources"].pop(alias, None)
            if manifest["ui"].get("active_dataset") == dataset_id:
                manifest["ui"]["active_dataset"] = manifest["datasets"][0]["id"] if manifest["datasets"] else None
            self.dirty = True
            return self.state()
