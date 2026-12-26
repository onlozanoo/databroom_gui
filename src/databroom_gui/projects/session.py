"""The project open in this app instance (one at a time) and its unsaved state."""

import copy
import json
import re
import shutil
import threading
import uuid
from contextlib import ExitStack
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from databroom_gui.config import SAMPLE_ROWS, SAMPLE_THRESHOLD, state_memory_mb
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import published, recent, recovery
from databroom_gui.projects import rows as row_positions
from databroom_gui.projects import snapshots as sn
from databroom_gui.projects import trust
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.projects.components import ComponentsMixin
from databroom_gui.projects.operations import OperationsMixin, project_error, untrusted
from databroom_gui.projects.pickles import OpenedPickle
from databroom_gui.projects.project_bundles import ProjectBundlesMixin
from databroom_gui.projects.published import PublishedMixin
from databroom_gui.projects.run_history import RunHistoryMixin
from databroom_gui.projects.subpipelines import SubpipelinesMixin
from databroom_gui.projects.workflow_bundles import WorkflowBundlesMixin, forget_taken_out
from databroom_gui.projects.workflow_code import WorkflowCodeMixin
from databroom_gui.projects.workflow_runs import WorkflowRunsMixin
from databroom_gui.projects.workflow_snapshots import WorkflowSnapshotsMixin, delete_unused, frozen_files
from databroom_gui.projects.workflows import WorkflowsMixin, saved_paths
from databroom_gui.services import core_adapter, function_runner, script_runner
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.function_runner import Cancellation, functions
from databroom_gui.services.paths import real_path

MAX_UNDO = 200  # history changes kept per dataset to be undone (this app session only)
RECOVERY_UNDO = 50  # of them, the last ones kept in the recovery copy
PREVIEW_SAMPLE_ROWS = 1000  # rows a disabled step is validated on when its parameters change
MAX_COPY_CELLS = 1_000_000  # cells one copy to the clipboard may hold
MODULE_ID = re.compile(r"[a-z][a-z0-9-]{0,39}")  # frontend module ids (/m/<id>)
MAX_EDIT_CELLS = 10_000  # cells one edit, paste or clear may change (each one is stored in the project)
GRID_EDIT = "grid"  # ``source`` of edit_cells / remove_rows steps made in the table: consecutive ones are merged


class ProjectSession(ComponentsMixin, OperationsMixin, ProjectBundlesMixin, PublishedMixin, RunHistoryMixin,
                     SubpipelinesMixin, WorkflowBundlesMixin, WorkflowCodeMixin, WorkflowRunsMixin,
                     WorkflowSnapshotsMixin, WorkflowsMixin):
    def __init__(self) -> None:
        self._lock = threading.RLock()
        # One dataset is processed whole at a time (memory). Taken before _lock, never while holding it
        self._full_lock = threading.Lock()
        self.folder: Optional[Path] = None
        self.manifest: Optional[Dict[str, Any]] = None
        self.temporary = False
        self.dirty = False
        # Copy of the unsaved changes (see projects/recovery.py): the mark that the project is open here, the
        # saved file the changes start from, and the last copy written
        self._hold: Optional[recovery.Hold] = None
        self._base: Optional[str] = None
        self._copy_text: Optional[str] = None
        self._copy_at: Optional[str] = None
        # The unsaved text of the Code module's tabs, sent by the interface for the recovery copy, and the id of this
        # opening of the project: it changes when another project is opened (the interface closes its tabs then)
        self._editor: Dict[str, Any] = {}
        self._session_id = uuid.uuid4().hex
        # dataset id -> Core frame of the current state (built on first use). When a step fails it holds the
        # last valid state (the state before that step) and the failing step is in _issues.
        # A step that runs a function of the user also has "code" and "details" there
        self._frames: Dict[str, Any] = {}
        # dataset id -> the first failing step ({"index", "function", "message"}) or None; known once built
        self._issues: Dict[str, Optional[Dict[str, Any]]] = {}
        # Earlier step lists per dataset id, to undo / redo any history change (this app session only), and
        # ``{"read": setup}`` entries: how the dataset read its source before a change of that (see _read_setup)
        self._undo: Dict[str, List[Any]] = {}
        self._redo: Dict[str, List[Any]] = {}
        # The one earlier state being viewed: (dataset id, steps that give it, frame)
        self._view: Optional[Tuple[str, str, Any]] = None
        # The one pipeline result shown in the Code module: (what it was built from, frame, issue, its datasets)
        self._pipeline_view: Optional[Tuple[str, Any, Optional[Dict[str, Any]], Dict[str, Any]]] = None
        # workflow id -> its document, for the ones changed since the project was saved
        self._workflows: Dict[str, Dict[str, Any]] = {}
        # workflow id -> the documents before the changes made to it, and the ones undone (projects/workflows.py)
        self._workflow_undo: Dict[str, List[Dict[str, Any]]] = {}
        self._workflow_redo: Dict[str, List[Dict[str, Any]]] = {}
        # workflow id -> {what: the last run of that} (RUN_KEYS in projects/workflow_runs.py), and the results Core
        # keeps between runs
        self._runs: Dict[str, Dict[str, Any]] = {}
        self._workflow_cache: Any = None
        self._progress: Dict[Tuple[str, str], Dict[str, Any]] = {}
        self._hashes: Dict[str, Tuple[List[int], str]] = {}  # file -> its stamp and its hash
        self._component_files: Dict[str, Tuple[List[Any], Dict[str, Any]]] = {}  # file -> its stamp and its version
        # Datasets that work on a sample -> the last time all their rows were processed (no data is kept)
        self._full_runs: Dict[str, Dict[str, Any]] = {}
        self._pipeline_run: Optional[Dict[str, Any]] = None  # the same for the pipeline in the Code module
        self._row_counts: Dict[str, Optional[int]] = {}  # rows of a file, while it does not change
        self._pickle = OpenedPickle()  # the pickle file being imported. Its table is never asked for holding _lock
        # Snapshots: earlier versions of updated snapshots (snapshot id -> entries), to undo an update
        self._snapshot_undo: Dict[str, List[Dict[str, Any]]] = {}
        # Snapshot files written by this session and files no longer referenced (relative paths): deleted
        # when the project is saved or closed unless a manifest (saved or current) still references them
        self._created: set = set()
        self._orphans: set = set()
        # alias -> why the snapshot could not be read (missing or changed file)
        self._broken: Dict[str, str] = {}

    # -- state --------------------------------------------------------------
    def state(self) -> Optional[Dict[str, Any]]:
        """The open project for the interface. Every change ends here, so its recovery copy is written here too."""
        with self._lock:
            if self.manifest is None or self.folder is None:
                return None
            return {
                "autosave": self._keep_copy(),
                "path": str(self.folder),
                "temporary": self.temporary,
                "dirty": self.dirty,
                "summary": mf.summary(self.manifest),
                "manifest": self.manifest,
                "undo": {dataset_id: len(lists) for dataset_id, lists in self._undo.items() if lists},
                "redo": {dataset_id: len(lists) for dataset_id, lists in self._redo.items() if lists},
                "issues": dict(self._issues),
                "snapshots": self._snapshot_status(),
                "snapshot_undo": {key: len(items) for key, items in self._snapshot_undo.items() if items},
                "samples": {dataset["id"]: self._sample_status(dataset) for dataset in self.manifest["datasets"]
                            if self._is_sample(dataset)},
                "fallbacks": self._fallbacks(),
                "rows_to_check": self._rows_to_check(),
                "session": self._session_id,
                "editor": self._editor,
            }

    def _require(self) -> Dict[str, Any]:
        if self.manifest is None or self.folder is None:
            raise ProjectError("no_project", "No project is open", status_code=409)
        return self.manifest

    def _keep_copy(self) -> Optional[Dict[str, Optional[str]]]:
        """Keep the unsaved changes on disk, apart from the project file. A copy that cannot be written never stops
        the work: it is reported. ``None``: nothing is unsaved. ``saved_at``: time of the last copy. ``problem``:
        ``in_use`` (another window has the project open and the copy is its own) or ``failed``."""
        if not self._unsaved():
            if self._copy_text is not None:  # the editor's text was saved or closed meanwhile
                self._drop_copy()
            return None
        if not self._hold.owned and not recovery.take_over(self._hold):
            return {"saved_at": None, "problem": "in_use"}
        history = self._history_copy()
        text = json.dumps([self.manifest, self._editor, history, self._workflows], ensure_ascii=False)
        if text != self._copy_text:
            try:
                self._copy_at = recovery.write(self.folder, self.manifest, self._base, self._editor, history,
                                               self._workflows)
            except OSError:
                return {"saved_at": self._copy_at, "problem": "failed"}
            self._copy_text = text
        return {"saved_at": self._copy_at, "problem": None}

    def _unsaved(self) -> bool:
        """Something would be lost now: changes of the project, or text of the editor."""
        return self.dirty or bool(self._editor)

    def _history_copy(self) -> Dict[str, Any]:
        """The last changes of each dataset and workflow that can be undone and redone, for the recovery copy."""
        found = {key: {dataset_id: stack[-RECOVERY_UNDO:] for dataset_id, stack in stacks.items() if stack}
                 for key, stacks in (("undo", self._undo), ("redo", self._redo))}
        history = {key: stacks for key, stacks in found.items() if stacks}
        workflows = {key: {workflow_id: stack[-RECOVERY_UNDO:] for workflow_id, stack in stacks.items() if stack}
                     for key, stacks in (("undo", self._workflow_undo), ("redo", self._workflow_redo))}
        if any(workflows.values()):
            history["workflows"] = workflows
        return history

    def _recover_history(self, history: Any) -> None:
        """Undo / redo as they were in the session that did not close. A step list Core does not accept is left out."""
        found = recovery.clean_history(history, {item["id"] for item in self.manifest["datasets"]})
        for key, stacks in found.items():
            for dataset_id, entries in stacks.items():
                kept = []
                for entry in entries:
                    if isinstance(entry, list):
                        try:
                            core_adapter.validate_steps(entry)
                        except Exception:  # Core reports a step it cannot read with several exception types
                            continue
                    kept.append(entry)
                if kept:
                    getattr(self, f"_{key}")[dataset_id] = kept

    def set_editor(self, session: str, editor: Dict[str, Any]) -> Dict[str, Any]:
        """The unsaved text of the Code module's tabs, kept in the recovery copy. Text sent for an earlier opening of
        a project (``session``) is ignored: that project is not open any more."""
        with self._lock:
            self._require()
            if session == self._session_id:
                self._editor = recovery.clean_editor(editor)
            return self.state()

    def _drop_copy(self) -> None:
        """The changes were saved or discarded."""
        if self._hold is not None and self._hold.owned:
            recovery.remove(self.folder)
        self._copy_text = self._copy_at = None

    @staticmethod
    def _held(folder: Path) -> recovery.Hold:
        hold = recovery.Hold(folder)
        hold.take()
        return hold

    def _start(self, folder: Path, manifest: Dict[str, Any], hold: recovery.Hold) -> None:
        """Make a project the open one (the previous one was released)."""
        self.folder, self.manifest, self.temporary = folder, manifest, recovery.is_session(folder)
        self._hold, self._base = hold, recovery.fingerprint(folder)
        functions.working_folder = folder

    def _guard_unsaved(self, discard: bool) -> None:
        if self.manifest is not None and self.dirty and not discard:
            raise ProjectError("unsaved_changes", "The open project has unsaved changes", str(self.folder), 409)

    def _release(self, keep: bool = False) -> None:
        """Forget the current project and its unsaved changes, deleting it when it is a temporary session. Snapshot
        files this session wrote or stopped using are deleted unless the saved manifest references them, and those of
        the workflows and linked datasets that nothing saved names. ``keep``: nothing is deleted, so the changes can be
        recovered."""
        if self.folder is not None and not keep:
            self._drop_copy()
            if self.temporary:
                recovery.delete_session(self.folder)
            elif self._created or self._orphans:
                try:
                    saved = json.loads((self.folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))
                    used = sn.referenced_files(saved.get("snapshots") or [])
                except (OSError, ValueError, AttributeError):
                    used = set(self._orphans)  # cannot tell: only drop what this session created
                self._delete_files((self._created | self._orphans) - used)
            if not self.temporary and self._hold is not None and self._hold.owned:
                forget_taken_out(self.folder)
                delete_unused(self.folder)
                published.delete_unused(self.folder)
        if self._hold is not None:
            self._hold.release()
        self._hold = self._base = self._copy_text = self._copy_at = None
        self.folder, self.manifest, self.temporary, self.dirty = None, None, False, False
        self._editor = {}
        self._session_id = uuid.uuid4().hex
        functions.working_folder = None
        self._pickle.drop()
        self._frames = {}
        self._issues = {}
        self._undo = {}
        self._redo = {}
        self._view = None
        self._pipeline_view = None
        self._workflows = {}
        self._workflow_undo = {}
        self._workflow_redo = {}
        self.forget_runs()
        self._full_runs = {}
        self._pipeline_run = None
        self._snapshot_undo = {}
        self._created = set()
        self._orphans = set()
        self._broken = {}

    def _delete_files(self, relatives) -> None:
        for relative in relatives:
            if self.folder is not None and sn.is_snapshot_file(self.folder, relative):
                (self.folder / relative).unlink(missing_ok=True)
            self._created.discard(relative)
            self._orphans.discard(relative)

    def _clean_files(self) -> None:
        """After a save: delete the snapshot files neither the manifest nor an undoable update uses."""
        keep = sn.referenced_files(self.manifest["snapshots"])
        for entries in self._snapshot_undo.values():
            keep |= sn.referenced_files(entries)
        self._delete_files((self._created | self._orphans) - keep)

    # -- lifecycle ------------------------------------------------------------
    def create(self, parent: str, name: str, discard: bool = False) -> Dict[str, Any]:
        with self._lock:
            self._guard_unsaved(discard)
            target = mf.new_folder(parent, name)
            try:
                target.mkdir(parents=True, exist_ok=True)
                mf.create_layout(target)
                manifest = mf.new_manifest(target.name, core_adapter.written_by())
                mf.write(target, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot create the project: {exc}", str(target)) from exc
            self._release()
            self._start(target, manifest, self._held(target))
            recent.touch(target, manifest["name"], 0, manifest["ui"])
            return self.state()

    def open(self, path: str, discard: bool = False, recover: Optional[bool] = None) -> Dict[str, Any]:
        """Open a project, or a quick session to recover. ``recover``: what to do with the unsaved changes of a
        session that did not close: continue with them (``True``), delete them (``False``) or ask (``None``:
        ``recovery_pending`` is raised)."""
        with self._lock:
            folder = Path(path or "").expanduser()
            if folder.name == mf.MANIFEST_NAME:
                folder = folder.parent
            if not folder.is_dir():
                raise ProjectError("not_found", "The folder does not exist", str(folder), 404)
            if self.folder is not None and folder.resolve() == self.folder.resolve():
                return self.state()
            self._guard_unsaved(discard)
            hold = self._held(folder)
            try:
                saved = mf.read(folder, core_adapter.validate_steps)
                copy = self._pending_copy(folder, saved, recover, hold.owned)
            except BaseException:
                hold.release()
                raise
            self._release()
            if copy is not None and recover:
                self._start(folder, copy["manifest"], hold)
                self._workflows = copy["workflows"]
                # a copy may hold only the editor's text
                self.dirty = recovery.changed(copy["manifest"], saved) or bool(self._workflows)
                self._editor = copy["editor"]
                self._recover_history(copy["history"])
                self._recover_workflow_history(copy["history"])
                used, before = (sn.referenced_files(item["snapshots"]) for item in (copy["manifest"], saved))
                self._created, self._orphans = used - before, before - used
            else:
                if copy is not None:
                    recovery.discard(folder)
                self._start(folder, saved, hold)
                self._restore_ui()
            if not self.temporary:
                recent.touch(folder, self.manifest["name"], len(self.manifest["datasets"]), self.manifest["ui"])
            return self.state()

    @staticmethod
    def _pending_copy(folder: Path, saved: Dict[str, Any], recover: Optional[bool],
                      owned: bool) -> Optional[Dict[str, Any]]:
        """The unsaved changes of a session that did not close, once ``recover`` says what to do with them."""
        copy = None
        if owned:
            copy = recovery.pending(folder, saved, core_adapter.validate_steps, core_adapter.check_workflow)
        if copy is None:
            if recover and not owned:
                raise ProjectError("project_in_use", "The project is open in another window", str(folder), 409)
            if recover:
                raise ProjectError("recovery_missing", "There are no unsaved changes to recover", str(folder), 404)
        elif recover is None:
            raise ProjectError("recovery_pending", "The project has unsaved changes from a session that did not close",
                               str(folder), 409, details={"name": saved["name"], "saved_at": copy["saved_at"],
                                                          "outdated": copy["outdated"],
                                                          "readable": copy["error"] is None})
        elif recover and copy["error"] is not None:
            raise copy["error"]
        return copy

    def _restore_ui(self) -> None:
        """Go back to the dataset, module and view in use when the project was closed, saved or not."""
        ui, last = self.manifest["ui"], recent.ui_of(self.folder)
        if last.get("active_dataset") in {item["id"] for item in self.manifest["datasets"]}:
            ui["active_dataset"] = last["active_dataset"]
        for key in ("active_module", "active_view"):
            if isinstance(last.get(key), str) and MODULE_ID.fullmatch(last[key]):
                ui[key] = last[key]

    def _remember_ui(self) -> None:
        if not self.temporary:
            try:
                recent.update(self.folder, self.manifest["ui"])
            except OSError:  # only where to start next time
                pass

    def recoverable(self) -> List[Dict[str, Any]]:
        """Recent projects and quick sessions with unsaved changes from a session that did not close."""
        with self._lock:
            return recovery.listing([item["path"] for item in recent.load()], self.folder)

    def discard_recovery(self, path: str) -> List[Dict[str, Any]]:
        """Delete the unsaved changes of a project that is not open, or a whole quick session."""
        with self._lock:
            folder = Path(path or "").expanduser()
            hold = recovery.Hold(folder)
            try:
                if not hold.take():
                    raise ProjectError("project_in_use", "The project is open in another window", str(folder), 409)
                recovery.discard(folder)
            finally:
                hold.release()
            return self.recoverable()

    def quick_session(self, discard: bool = False) -> Dict[str, Any]:
        with self._lock:
            self._guard_unsaved(discard)
            folder = recovery.new_session_folder()
            hold = self._held(folder)  # before it exists: nobody takes it for a session to clean
            manifest = mf.new_manifest("Quick session", core_adapter.written_by())
            try:
                mf.create_layout(folder)
                mf.write(folder, manifest)
            except OSError as exc:
                recovery.delete_session(folder)
                hold.release()
                raise ProjectError("write_failed", f"Cannot create the session: {exc}", str(folder)) from exc
            self._release()
            self._start(folder, manifest, hold)
            return self.state()

    def close(self, discard: bool = False) -> None:
        with self._lock:
            self._guard_unsaved(discard)
            self._release()

    def shutdown(self) -> None:
        """The app stops: unsaved changes stay in their recovery copy, to be offered when it starts again."""
        with self._lock:
            self._keep_copy()
            self._release(keep=self._unsaved())

    # -- editing ----------------------------------------------------------------
    def rename(self, name: str) -> Dict[str, Any]:
        with self._lock:
            manifest = self._require()
            clean = check_name(name)
            if clean != manifest["name"]:
                manifest["name"] = clean
                self.dirty = True
            return self.state()

    def set_engine(self, engine: str) -> Dict[str, Any]:
        """The engine of the project: ``auto``, ``pandas``, ``polars`` or ``inherit`` (none of its own: workflows use
        the general one and files open with ``auto``). The datasets without an engine of their own are read again."""
        with self._lock:
            settings = self._require().setdefault("settings", {})
            before = self._engine()
            if settings.get("engine", core_adapter.INHERIT) == engine:
                return self.state()
            if engine == core_adapter.INHERIT:
                settings.pop("engine", None)
            else:
                settings["engine"] = engine
            self.dirty = True
            if self._engine() != before:
                for dataset in self.manifest["datasets"]:
                    if not dataset.get("engine"):
                        for kept in (self._frames, self._full_runs):
                            kept.pop(dataset["id"], None)
                self._view = self._pipeline_view = None
            return self.state()

    def set_parameters(self, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        """The parameters of the project: values its workflows can take by their name (declared as those of a
        workflow)."""
        with self._lock:
            settings = self._require().setdefault("settings", {})
            try:
                kept = core_adapter.check_parameters(items)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422, details=exc.details) from exc
            if kept != settings.get("parameters", []):
                settings["parameters"] = kept
                if not kept:
                    settings.pop("parameters")
                self.dirty = True
            return self.state()

    def save(self) -> Dict[str, Any]:
        with self._lock:
            manifest = self._require()
            if self.temporary:
                raise ProjectError("temporary_project", "A quick session must be saved as a project first",
                                   status_code=409)
            manifest["updated_at"] = mf.now_iso()
            manifest["written_by"] = core_adapter.written_by()
            before = saved_paths(self.folder)
            self._write_workflows(self.folder)  # first: the manifest never lists a file that was not written
            try:
                mf.write(self.folder, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot save the project: {exc}", str(self.folder)) from exc
            self._delete_removed_workflows(before)
            self._workflows = {}
            self.dirty = False
            self._drop_copy()
            self._base = recovery.fingerprint(self.folder)
            self._clean_files()
            recent.update(self.folder, manifest["ui"], name=manifest["name"], datasets=len(manifest["datasets"]))
            return self.state()

    def save_as(self, parent: str, name: str) -> Dict[str, Any]:
        """Turn the quick session into a project folder (copies its files, then deletes the temporary folder)."""
        with self._lock:
            manifest = self._require()
            if not self.temporary:
                raise ProjectError("not_temporary", "Only a quick session can be saved as a new project")
            target = mf.new_folder(parent, name)
            try:
                shutil.copytree(self.folder, target, dirs_exist_ok=True, ignore=self._not_the_copy)
                manifest["name"] = target.name
                manifest["updated_at"] = mf.now_iso()
                manifest["written_by"] = core_adapter.written_by()
                self._write_workflows(target)
                mf.write(target, manifest)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot save the project: {exc}", str(target)) from exc
            old, hold = self.folder, self._hold
            self._drop_copy()
            self._start(target, manifest, self._held(target))
            self._workflows = {}
            self.dirty = False
            self._clean_files()
            recovery.delete_session(old)
            if hold is not None:
                hold.release()
            recent.touch(target, manifest["name"], len(manifest["datasets"]), manifest["ui"])
            return self.state()

    def _not_the_copy(self, folder: str, names: List[str]) -> List[str]:
        """The recovery copy of a session is not a file of the project it becomes, and the results kept for speed are
        made again."""
        return [recovery.FILE_NAME, "cache"] if Path(folder) == self.folder / recovery.FOLDER else []

    # -- datasets -----------------------------------------------------------------
    def _engine(self, dataset: Optional[Dict[str, Any]] = None) -> str:
        """``auto``, ``pandas`` or ``polars``: the one of the dataset or, without one, of the project."""
        own = (dataset or {}).get("engine")
        return str(own or (self.manifest or {}).get("settings", {}).get("engine") or "auto")

    @staticmethod
    def _importable(path: str) -> Tuple[Path, str]:
        """The resolved file and its Core file type (not found / unsupported raise ProjectError)."""
        file = Path(path or "").expanduser()
        if not file.is_file():
            raise ProjectError("not_found", "The file does not exist", str(file), 404)
        file = file.resolve()
        file_type = core_adapter.file_type_of(str(file))
        if file_type is None:
            raise ProjectError("unsupported_file", "This file type cannot be imported", str(file))
        return file, file_type

    def _read_target(self, path: Optional[str], dataset_id: Optional[str]) -> Tuple[Path, str]:
        """The file to read and its Core file type: ``path``, a file to import, or the source of a dataset."""
        if dataset_id is None:
            return self._importable(path or "")
        with self._lock:
            file, file_type, _ = self._source_file(ds.find(self._require(), dataset_id))
        return file, file_type

    def preview_import(self, path: Optional[str], sep: Optional[str] = None, sheet: Optional[str] = None,
                       encoding: Optional[str] = None, limit: int = 50, trusted: bool = False,
                       cancellation: Optional[Cancellation] = None, dataset_id: Optional[str] = None) -> Dict[str, Any]:
        """The first ``limit`` rows of a file read with the given options; nothing is added. A pickle file has to be
        ``trusted``; ``as_text`` lists its columns that are text once imported. With ``dataset_id``, of the source of
        that dataset (to read it in another way)."""
        file, file_type = self._read_target(path, dataset_id)
        options = ds.read_options(file_type, sep, sheet, encoding)
        pickled: Dict[str, Any] = {}
        table, table_type = file, file_type
        with ExitStack() as reading:
            if file_type == core_adapter.PICKLE:
                table, as_text = reading.enter_context(self._pickle.reading(file, trusted, cancellation))
                table_type, pickled = "parquet", {"file_type": file_type, "as_text": as_text}
            try:
                data = core_adapter.preview_file(str(table), table_type, options, limit)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
        return dict(data, path=str(file), **pickled)

    def import_dataset(self, path: str, copy: bool = False, name: Optional[str] = None,
                       sep: Optional[str] = None, sheet: Optional[str] = None,
                       encoding: Optional[str] = None, sample: Optional[Dict[str, Any]] = None,
                       engine: Optional[str] = None, trusted: bool = False,
                       activate: bool = True) -> Dict[str, Any]:
        """Add a file as a new dataset (linked by default) and make it the active one (``activate``: otherwise its
        data is not kept in memory either, it is read again when the dataset is opened). ``sample``: the rows to
        work on (``{"rows", "take", "seed"}``; ``rows`` 0 = all); without it, a file with more than SAMPLE_THRESHOLD
        rows opens with its first SAMPLE_ROWS. ``engine``: auto, pandas or polars (without it, the project's). Of a
        pickle file, which has to be ``trusted``, the project keeps a Parquet copy."""
        with self._lock:
            self._require()
            folder = self.folder
        file, file_type = self._importable(path)
        options = ds.read_options(file_type, sep, sheet, encoding)
        pickled = file if file_type == core_adapter.PICKLE else None
        with ExitStack() as reading:
            if pickled is not None:  # kept until it is copied into the project, even if a preview ends first
                file, file_type = reading.enter_context(self._pickle.reading(pickled, trusted))[0], "parquet"
            return self._add_dataset(folder, file, file_type, options, pickled, copy, name, sample, engine, activate)

    def _add_dataset(self, folder: Optional[Path], file: Path, file_type: str, options: Dict[str, Any],
                     pickled: Optional[Path], copy: bool, name: Optional[str], sample: Optional[Dict[str, Any]],
                     engine: Optional[str], activate: bool = True) -> Dict[str, Any]:
        """The rest of :meth:`import_dataset` once the file to read is known (of a pickle, its table)."""
        with self._lock:
            manifest = self._require()
            if self.folder != folder:
                raise ProjectError("no_project", "The project was closed while the file was read", status_code=409)
            stored, storage = str(file), "linked"
            if pickled is not None:  # copied: a preview or a row count may be reading the table
                stored, storage = ds.copy_into_project(self.folder, file), "copied"
                file = self.folder / stored
                self._pickle.drop()
            if sample is None:
                sample = {"rows": self._count(file, file_type, options)["sample_rows"], "take": "first"}
            chosen = ds.new_sample(sample["rows"], sample["take"], sample.get("seed")) if sample["rows"] else None
            own_engine = {"engine": engine} if engine and engine != self._engine() else {}
            try:  # read first: a file Core cannot read is never copied nor added
                frame = core_adapter.load(str(file), file_type, options, self._engine(own_engine), chosen)
                self._check_cancelled()
            except (CoreOperationError, ProjectError) as exc:
                if pickled is not None:
                    file.unlink(missing_ok=True)
                if isinstance(exc, ProjectError):
                    raise
                raise ProjectError(exc.code, exc.message, str(pickled or file), 422) from exc
            if self._has_every_row(frame, chosen, file, options):
                chosen = None
            if copy and pickled is None:
                stored, storage = ds.copy_into_project(self.folder, file), "copied"
            display = ds.unique_name(manifest, name or (pickled or file).stem)
            alias = ds.unique_alias(manifest, display)
            manifest["sources"][alias] = {"path": stored, "storage": storage, "file_type": file_type,
                                          "read_options": options}
            if pickled is not None:
                manifest["sources"][alias]["converted_from"] = str(pickled)
            dataset = dict(ds.new_dataset(display, alias), **own_engine)
            if chosen:
                dataset["sample"] = chosen
            manifest["datasets"].append(dataset)
            if activate:
                manifest["ui"]["active_dataset"] = dataset["id"]
                self._frames[dataset["id"]] = frame
                self._limit_memory()
            self.dirty = True
            return self.state()

    def separators(self, paths: List[str]) -> Dict[str, Dict[str, Optional[str]]]:
        """``{"separator", "detected"}`` of each delimited text file of ``paths`` (the others are left out)."""
        return {path: core_adapter.text_separators(path) for path in paths
                if core_adapter.file_type_of(path) == "csv" and Path(path).is_file()}

    # -- samples: working on some rows of a large source --------------------------------------
    @staticmethod
    def _count_key(file: Path, options: Dict[str, Any]) -> str:
        stat = file.stat()
        return json.dumps([str(file), stat.st_mtime_ns, stat.st_size, options], sort_keys=True)

    def _count(self, file: Path, file_type: str, options: Dict[str, Any]) -> Dict[str, Optional[int]]:
        """``rows`` of a file (``None``: not known without reading it whole) and ``sample_rows``, the size of the
        sample it opens with unless the user chooses (``None``: whole). Counted once while it does not change."""
        key = self._count_key(file, options)
        if key not in self._row_counts:
            self._row_counts[key] = core_adapter.count_rows(str(file), file_type, options)
        rows = self._row_counts[key]
        return {"rows": rows, "sample_rows": SAMPLE_ROWS if rows is not None and rows > SAMPLE_THRESHOLD else None}

    def count_rows(self, path: Optional[str], sep: Optional[str] = None, sheet: Optional[str] = None,
                   encoding: Optional[str] = None, trusted: bool = False,
                   cancellation: Optional[Cancellation] = None,
                   dataset_id: Optional[str] = None) -> Dict[str, Optional[int]]:
        """Rows of a file before importing it and the sample suggested. It may go through the whole file: the
        lock is not held. A pickle file has to be ``trusted``. With ``dataset_id``, of the source of that dataset."""
        file, file_type = self._read_target(path, dataset_id)
        options = ds.read_options(file_type, sep, sheet, encoding)
        if file_type != core_adapter.PICKLE:
            return self._count(file, file_type, options)
        with self._pickle.reading(file, trusted, cancellation) as (table, _):
            return self._count(table, "parquet", options)

    def source_rows(self, dataset_id: str) -> Dict[str, Optional[int]]:
        """:meth:`count_rows` of the source of a dataset. When only reading it whole tells and that was already
        done for the dataset, it is known."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            file, file_type, options = self._source_file(dataset)
            frame = self._frames.get(dataset_id)
            loaded = None if frame is None or self._is_sample(dataset) else core_adapter.source_rows(frame)
        counted = self._count(file, file_type, options)
        if counted["rows"] is None and loaded is not None:
            self._row_counts[self._count_key(file, options)] = loaded
            counted = self._count(file, file_type, options)
        return counted

    def _has_every_row(self, frame, sample: Optional[Dict[str, Any]], file: Path, options: Dict[str, Any]) -> bool:
        """Whether a sample turned out to be the whole file."""
        if not sample:
            return True
        loaded = core_adapter.source_rows(frame)
        return loaded < sample["rows"] or loaded == self._row_counts.get(self._count_key(file, options))

    def _is_sample(self, dataset: Dict[str, Any]) -> bool:
        """Whether the dataset works on part of its source (not when the file has fewer rows than the sample)."""
        sample = dataset.get("sample")
        if not sample:
            return False
        frame = self._frames.get(dataset["id"])
        return frame is None or core_adapter.source_rows(frame) >= sample["rows"]

    def _cells_editable(self, dataset: Dict[str, Any]) -> bool:
        """A cell edit or a row removed names the row by position: in a sample, it has to be the same row of the
        whole data."""
        return not self._is_sample(dataset) or (dataset["sample"]["take"] == "first"
                                                and core_adapter.positions_match(dataset["steps"]))

    def _sample_status(self, dataset: Dict[str, Any]) -> Dict[str, Any]:
        """``rows`` and ``take`` of the sample (and ``seed`` when random), whether its cells can be edited, and
        ``full``: the result of processing every row with the current steps (``None``: not done since they changed)."""
        status = {"rows": dataset["sample"]["rows"], "take": dataset["sample"]["take"],
                  "editable": self._cells_editable(dataset), "full": None}
        if dataset["sample"]["take"] == "random":
            status["seed"] = dataset["sample"]["seed"]
        run = self._full_runs.get(dataset["id"])
        if run is None:
            return status
        try:
            if run["key"] != self._full_key(self._full_inputs(dataset, dataset["steps"])):
                return status
        except (ProjectError, OSError):  # the source is missing
            return status
        status["full"] = {key: run[key] for key in ("rows", "columns", "source_rows", "issue")}
        frame = self._frames.get(dataset["id"])
        if frame is not None and run["issue"] is None and self._issues.get(dataset["id"]) is None:
            here, there = core_adapter.schema(frame), run["schema"]
            status["full"]["differences"] = {
                "only_full": [name for name in there if name not in here],
                "only_sample": [name for name in here if name not in there],
                "types": [{"name": name, "sample": here[name], "full": there[name]}
                          for name in there if name in here and here[name] != there[name]]}
        return status

    def _sample_now(self, dataset_id: str) -> Optional[Dict[str, Any]]:
        """:meth:`_sample_status` for an answer that is not the project state (``None``: the dataset works on
        every row, or is gone)."""
        with self._lock:
            dataset = next((item for item in (self.manifest or {}).get("datasets", []) if item["id"] == dataset_id),
                           None)
            return self._sample_status(dataset) if dataset is not None and self._is_sample(dataset) else None

    def set_sample(self, dataset_id: str, rows: Optional[int], take: str = "first",
                   seed: Optional[int] = None) -> Dict[str, Any]:
        """Work on other rows of the source (``rows`` ``None``: on all of them) and run the steps on them. The same
        ``seed`` gives the same random rows; without one they are others each time. It is not a change of the
        history (undo does not apply)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            sample = ds.new_sample(rows, take, seed) if rows else None
            file, _, options = self._source_file(dataset)
            frame, issue = self._build(dict(dataset, sample=sample), None)  # when it fails nothing changes
            self._check_cancelled()
            if self._has_every_row(frame, sample, file, options):
                dataset.pop("sample", None)
            else:
                dataset["sample"] = sample
            self._frames[dataset_id] = frame
            self._issues[dataset_id] = issue
            if self._view is not None and self._view[0] == dataset_id:
                self._view = None
            self._pipeline_view = None
            self._limit_memory()
            self.dirty = True
            return self.state()

    # -- how a dataset reads its source: options, rows and engine ------------------------------
    def _read_setup(self, dataset: Dict[str, Any]) -> Dict[str, Any]:
        """How the dataset reads its source: the source's alias and entry, its sample and its own engine."""
        alias = dataset.get("source")
        return {"source": alias, "entry": copy.deepcopy(self.manifest["sources"].get(alias)),
                "sample": copy.deepcopy(dataset.get("sample")), "engine": dataset.get("engine")}

    def _apply_read(self, dataset: Dict[str, Any], setup: Dict[str, Any]) -> None:
        """Make ``setup`` (as :meth:`_read_setup` gives it) the way the dataset reads its source and run its steps
        on the data read: a step that fails is kept and marked. A source that other datasets also read in another
        way is not changed: the dataset gets a source of its own. When the file cannot be read that way, or a
        function of the user is stopped, nothing changes. When only where the data comes from changes, nothing is
        run."""
        manifest = self.manifest
        sources = manifest["sources"]
        same = published.reads_the_same(setup, self._read_setup(dataset))
        dataset_id, old_alias, alias = dataset["id"], dataset.get("source"), setup["source"]
        shared = any(other is not dataset and other.get("source") == alias for other in manifest["datasets"])
        if alias in sources and sources[alias] != setup["entry"] and shared:
            alias = ds.unique_alias(manifest, dataset["name"])
        kept_sources = dict(sources)
        kept = {key: dataset[key] for key in ("source", "sample", "engine") if key in dataset}
        sources[alias] = copy.deepcopy(setup["entry"])
        dataset["source"] = alias
        for key in ("sample", "engine"):
            if setup[key] is None:
                dataset.pop(key, None)
            else:
                dataset[key] = copy.deepcopy(setup[key])
        try:
            frame, issue = (None, None) if same else self._build(dataset, None)
            self._check_cancelled()
            if dataset.get("sample") and not same:
                file, _, options = self._source_file(dataset)
                if self._has_every_row(frame, dataset["sample"], file, options):
                    dataset.pop("sample")
        except BaseException:
            sources.clear()
            sources.update(kept_sources)
            for key in ("source", "sample", "engine"):
                dataset.pop(key, None)
            dataset.update(kept)
            raise
        if old_alias and old_alias != alias and not any(other.get("source") == old_alias
                                                        for other in manifest["datasets"]):
            sources.pop(old_alias, None)
        self.dirty = True
        if same:
            return
        self._frames[dataset_id] = frame
        self._issues[dataset_id] = issue
        self._full_runs.pop(dataset_id, None)
        if self._view is not None and self._view[0] == dataset_id:
            self._view = None
        self._pipeline_view = None
        self._limit_memory()

    def set_read(self, dataset_id: str, sep: Optional[str] = None, sheet: Optional[str] = None,
                 encoding: Optional[str] = None, sample: Optional[Dict[str, Any]] = None,
                 engine: Optional[str] = None) -> Dict[str, Any]:
        """Read the dataset's source in another way: other options (``sep``, ``encoding``, ``sheet``), other rows
        (``sample``: ``{"rows", "take", "seed"}``, ``rows`` 0 or no sample = all) or another engine (``None``: the
        project's). Its steps are kept and run on the data read; one that fails now is kept and marked. It can be
        undone."""
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            _, file_type, _ = self._source_file(dataset)
            before = self._read_setup(dataset)
            entry = dict(before["entry"], read_options=ds.read_options(file_type, sep, sheet, encoding))
            rows = (sample or {}).get("rows")
            chosen = ds.new_sample(rows, sample["take"], sample.get("seed")) if rows else None
            wanted = {"source": before["source"], "entry": entry, "sample": chosen,
                      "engine": engine if engine and engine != self._engine() else None}
            if wanted == before:
                return self.state()
            self._apply_read(dataset, wanted)
            self._remember_read(dataset_id, before)
            return self.state()

    def _remember_read(self, dataset_id: str, before: Dict[str, Any]) -> None:
        """The earlier way of reading the source can be undone; what was undone is dropped."""
        stack = self._undo.setdefault(dataset_id, [])
        stack.append({"read": before})
        del stack[:-MAX_UNDO]
        self._redo.pop(dataset_id, None)

    def change_source(self, dataset_id: str, path: str) -> Dict[str, Any]:
        """Read another file in the place of the one of a dataset: it was moved, it did not come with the project or
        there is a newer one. The steps stay and are run on it, and so does how it is read while it is of the same
        type. The file stays where it is (linked). When the one before is not there, all the datasets that read it
        read this one, and there is nothing to go back to; otherwise only this dataset does, and it can be undone."""
        file, file_type = self._importable(path)
        if file_type == core_adapter.PICKLE:
            raise ProjectError("unsupported_file", "Import a pickle file as another dataset", str(file))
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            before = self._read_setup(dataset)
            old = before["entry"] or {}
            gone = not old or not ds.source_path(self.folder, old).is_file()
            entry = {"path": str(file), "storage": "linked", "file_type": file_type,
                     "read_options": copy.deepcopy(old.get("read_options") or {})
                     if old.get("file_type") == file_type else {}}
            if entry == old:
                return self.state()
            others = [other for other in manifest["datasets"] if gone and old and other is not dataset
                      and other.get("source") == before["source"]]
            alias = before["source"] or ds.unique_alias(manifest, dataset["name"])
            self._apply_read(dataset, dict(before, source=alias, entry=entry))
            if not gone:
                self._remember_read(dataset_id, before)
                return self.state()
            for other in others:
                other["source"] = dataset["source"]
                for kept in (self._frames, self._issues, self._full_runs):
                    kept.pop(other["id"], None)
                if self._view is not None and self._view[0] == other["id"]:
                    self._view = None
            if others:
                manifest["sources"].pop(before["source"], None)
            for item in (dataset, *others):
                self._forget_file(item["id"], old, entry)
            return self.state()

    def _forget_file(self, dataset_id: str, old: Dict[str, Any], entry: Dict[str, Any]) -> None:
        """What can be undone and redone of a dataset whose file is gone reads the new one: the changes of how the old
        one was read stay only when they fit it."""
        for stacks in (self._undo, self._redo):
            kept: List[Any] = []
            for item in stacks.get(dataset_id) or []:
                known = item["read"]["entry"] if isinstance(item, dict) else None
                if known is not None and known.get("path") == old.get("path"):
                    if known.get("file_type") != entry["file_type"]:
                        continue
                    options = known.get("read_options") or {}
                    item = {"read": {**item["read"], "entry": {**entry, "read_options": options}}}
                kept.append(item)
            if dataset_id in stacks:
                stacks[dataset_id] = kept

    # -- sources polars cannot read directly: Core reads them with pandas ----------------------
    def _fallbacks(self) -> Dict[str, Dict[str, str]]:
        """Per dataset id: why polars could not read its source directly, so Core read it with pandas and passed it
        to polars through a Parquet file (slower). From the last read of it: its current state or, for a sample, its
        run on every row."""
        found: Dict[str, Dict[str, str]] = {}
        for dataset in self.manifest["datasets"]:
            frame = self._frames.get(dataset["id"])
            reason = core_adapter.load_fallback(frame) if frame is not None else None
            if reason is None:
                reason = (self._full_runs.get(dataset["id"]) or {}).get("fallback")
            if reason is not None:
                found[dataset["id"]] = {"reason": reason}
        return found

    def save_parquet_copy(self, dataset_id: str) -> Dict[str, Any]:
        """Keep the source of a dataset that polars cannot read directly as a Parquet file in the project's
        ``datasets/`` (``converted_from``: the file it was made from), so it is read directly from then on. The data
        is the same (Core makes it with pandas, as it did) and the dataset keeps the polars engine. Its steps run
        again; it can be undone. A large file takes a while: it is written without holding the lock."""
        with self._lock:
            manifest = self._require()
            folder = self.folder
            dataset = ds.find(manifest, dataset_id)
            if dataset_id not in self._fallbacks():
                raise ProjectError("no_fallback", "Polars reads the source of this dataset directly", status_code=409)
            file, _, options = self._source_file(dataset)
            before = self._read_setup(dataset)
            frame = self._frames.get(dataset_id)
            made = core_adapter.load_temp_parquet(frame) if frame is not None else None
        part = folder / recovery.FOLDER / f"parquet-{uuid.uuid4().hex}.parquet"
        try:
            part.parent.mkdir(parents=True, exist_ok=True)
            if made:  # Core made it of the whole file with these options when it read it
                shutil.copyfile(made, part)
            else:
                core_adapter.convert_to_parquet(str(file), options, str(part))
        except CoreOperationError as exc:
            part.unlink(missing_ok=True)
            raise ProjectError(exc.code, exc.message, str(file), 422) from exc
        except OSError as exc:
            part.unlink(missing_ok=True)
            raise ProjectError("write_failed", f"Cannot write the Parquet file: {exc}", str(part)) from exc
        with self._lock:
            stored = None
            try:
                self._check_cancelled()
                if self.folder != folder or self.manifest is None:
                    raise ProjectError("no_project", "The project was closed while the file was written",
                                       status_code=409)
                dataset = ds.find(self.manifest, dataset_id)
                if self._read_setup(dataset) != before:
                    raise ProjectError("source_changed", "How the dataset reads its source changed meanwhile",
                                       status_code=409)
                stored = ds.copy_into_project(folder, part, move=True, name=f"{file.stem}.parquet")
                entry = {"path": stored, "storage": "copied", "file_type": "parquet",
                         "converted_from": before["entry"]["path"]}
                # polars read it before (that is when Core goes through pandas): the dataset keeps it
                engine = before["engine"] or (None if self._engine() == "polars" else "polars")
                self._apply_read(dataset, dict(before, entry=entry, engine=engine))
            except BaseException:
                if stored is not None:
                    (folder / stored).unlink(missing_ok=True)
                raise
            finally:
                part.unlink(missing_ok=True)
            self._remember_read(dataset_id, before)
            return self.state()

    # -- every row of a sampled dataset: exports, code, inputs of other datasets ----------------
    def _full_inputs(self, dataset: Dict[str, Any], steps: List[Dict[str, Any]],
                     sources: Optional[Dict[str, Any]] = None, missing: bool = False) -> Dict[str, Any]:
        """All that :meth:`_process` needs to run ``steps`` on the whole source, copied from the project.
        ``sources``: named datasets that are not snapshots of the project (a pipeline's own). ``missing``: the
        source may not be there (``stamp`` is ``None``)."""
        file, file_type, options = self._source_file(dataset, missing)
        try:
            stat = file.stat()
        except FileNotFoundError:
            if not missing:
                raise
            stat = None
        return {"path": str(file), "stamp": stat and [stat.st_mtime_ns, stat.st_size], "file_type": file_type,
                "read_options": dict(options), "engine": self._engine(dataset), "steps": copy.deepcopy(steps),
                "sources": {**self._snapshot_sources(core_adapter.referenced_aliases(steps)), **(sources or {})}}

    def _full_key(self, inputs: Dict[str, Any]) -> str:
        steps = inputs["steps"]
        return json.dumps(dict(inputs, steps=self._signature(steps, len(steps))), sort_keys=True, default=str)

    def _process(self, inputs: Dict[str, Any]) -> Tuple[Any, Dict[str, Any]]:
        """``(frame, run)``: the steps run on every row. It uses nothing of the project, so the lock is not
        needed: the app keeps working meanwhile. ``run`` is what is kept of it, without the data."""
        try:
            frame = core_adapter.load(inputs["path"], inputs["file_type"], inputs["read_options"], inputs["engine"])
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, inputs["path"], 422) from exc
        core_adapter.limit_states(frame, 0)
        broken = core_adapter.register_datasets(frame, inputs["sources"])
        issue = self._explained(core_adapter.resume(frame, inputs["steps"], 0), inputs["steps"], broken,
                                inputs["sources"])
        if issue is not None and issue.get("code") in (*core_adapter.STOPPED, core_adapter.UNTRUSTED):
            raise self._stopped(issue)  # not a result of these steps
        rows, columns = core_adapter.shape(frame)
        return frame, {"key": self._full_key(inputs), "steps": inputs["steps"], "rows": rows, "columns": columns,
                       "source_rows": core_adapter.source_rows(frame), "issue": issue,
                       "fallback": core_adapter.load_fallback(frame),
                       "schema": core_adapter.schema(frame), "recipe": core_adapter.recipe(frame)}

    def _full_run(self, dataset_id: str) -> Dict[str, Any]:
        """The result of the dataset's steps on every row: the last one while nothing changed, or a new one."""
        with self._full_lock:
            with self._lock:
                dataset = ds.find(self._require(), dataset_id)
                inputs = self._full_inputs(dataset, dataset["steps"])
                known = self._full_runs.get(dataset_id)
                if known is not None and known["key"] == self._full_key(inputs):
                    return known
            run = self._process(inputs)[1]
            self._remember_run(dataset_id, run)
            return run

    def _remember_run(self, dataset_id: str, run: Dict[str, Any]) -> None:
        with self._lock:
            if self.manifest is not None and any(item["id"] == dataset_id for item in self.manifest["datasets"]):
                self._full_runs[dataset_id] = run

    def process_all(self, dataset_id: str) -> Dict[str, Any]:
        """Run the dataset's steps on every row of its source and report the result in ``state()["samples"]``.
        The dataset keeps working on its sample."""
        with self._lock:
            sampled = self._is_sample(ds.find(self._require(), dataset_id))
        if sampled:
            self._full_run(dataset_id)
        return self.state()

    def _full_error(self, dataset: Dict[str, Any], issue: Dict[str, Any]) -> ProjectError:
        return ProjectError("step_failing_full", f"Step {issue['index'] + 1} of '{dataset['name']}' fails on the whole "
                            f"dataset: {issue['message']}", status_code=409,
                            details={"dataset": dataset["name"], "step": issue["index"] + 1,
                                     "message": issue["message"], "dataset_id": dataset["id"],
                                     "sample": self._sample_now(dataset["id"])})

    def _whole_frame(self, dataset: Dict[str, Any]):
        """The current state on every row, to be frozen as the input of other datasets (lock held)."""
        frame = self._frame(dataset)
        if self._issues.get(dataset["id"]) is not None:
            raise ProjectError("input_failing", f"A step of the dataset '{dataset['name']}' fails: fix it first",
                               status_code=409, details={"dataset": dataset["name"]})
        if not self._is_sample(dataset):
            return frame
        frame, run = self._process(self._full_inputs(dataset, dataset["steps"]))
        self._full_runs[dataset["id"]] = run
        if run["issue"] is not None:
            raise self._full_error(dataset, run["issue"])
        return frame

    def _limit_memory(self) -> None:
        """Only the active dataset keeps earlier states in memory, up to the limit. The others keep their
        original data and their current state; an earlier one is computed again when it is needed."""
        active = self.manifest["ui"].get("active_dataset")
        for dataset_id, frame in self._frames.items():
            core_adapter.limit_states(frame, state_memory_mb() if dataset_id == active else 0)

    def _frame(self, dataset: Dict[str, Any]):
        """The current state (the last valid one when a step fails), built from the source on first use."""
        frame = self._frames.get(dataset["id"])
        if frame is None:
            frame, issue = self._build(dataset, None, stop=False)
            self._frames[dataset["id"]] = frame
            self._issues[dataset["id"]] = issue
            self._limit_memory()
        return frame

    @staticmethod
    def _signature(steps: List[Dict[str, Any]], at: int) -> str:
        """Identity of the state after ``steps[:at]``: what each step runs, not its id."""
        return json.dumps([[step.get("function"), step.get("args") or [], step.get("kwargs") or {},
                            step.get("enabled", True) is not False] for step in steps[:at]],
                          sort_keys=True, default=str)

    def _frame_at(self, dataset: Dict[str, Any], at: Optional[int]):
        """The state after the first ``at`` steps (``None`` or ``at`` >= the step count: the current state).

        An earlier state comes from the history of the current one, and the last one viewed is kept. When a
        step before ``at`` fails, it is the state before that step."""
        current = self._frame(dataset)
        issue = self._issues.get(dataset["id"])
        if at is None or at >= len(dataset["steps"]) or (issue is not None and issue["index"] < at):
            return current
        signature = self._signature(dataset["steps"], at)
        if self._view is not None and self._view[0] == dataset["id"] and self._view[1] == signature:
            return self._view[2]
        self._view = None  # release the previous one before getting the next
        frame, issue = self._earlier(dataset, at)
        if issue is not None:  # it ran before: the source changed meanwhile
            self._issues[dataset["id"]] = issue
        core_adapter.limit_states(frame, 0)  # only shown: the current state keeps the others
        self._view = (dataset["id"], signature, frame)
        return frame

    def _earlier(self, dataset: Dict[str, Any], at: int):
        """``(frame, issue)``: an independent frame with the state after ``at`` steps, from the history of the
        current state; from the source only if that history cannot give it."""
        frame = core_adapter.state_at(self._frame(dataset), dataset["steps"], at)
        return (frame, None) if frame is not None else self._build(dataset, at)

    def _source_file(self, dataset: Dict[str, Any], missing: bool = False) -> Tuple[Path, str, Dict[str, Any]]:
        """Path, file type and read options of the dataset's source, which has to exist unless ``missing``."""
        source = self.manifest["sources"].get(dataset.get("source"))
        if source is None:
            raise ProjectError("source_missing", "The dataset has no source file", status_code=409)
        path = ds.source_path(self.folder, source)
        if not missing and not path.is_file():
            raise ProjectError("source_missing", "The source file was not found", str(path), 409)
        return path, source.get("file_type") or core_adapter.file_type_of(str(path)), source.get("read_options") or {}

    def _build(self, dataset: Dict[str, Any], until: Optional[int], steps: Optional[List[Dict[str, Any]]] = None,
               stop: bool = True):
        """``(frame, issue)``: the state after ``steps[:until]`` (the dataset's steps by default) read from the
        source; when a step fails, the state before it and that step as the issue. ``stop`` as in
        :meth:`_resume`."""
        path, file_type, options = self._source_file(dataset)
        try:
            frame = core_adapter.load(str(path), file_type, options, self._engine(dataset), dataset.get("sample"))
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(path), 422) from exc
        return frame, self._resume(frame, dataset["steps"] if steps is None else steps, 0, until, stop)

    @staticmethod
    def _check_cancelled() -> None:
        """A task that was cancelled stops here, before it changes anything (see services/tasks.py)."""
        if function_runner.cancelled():
            raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)

    # -- snapshots: inputs of join / concat steps ----------------------------------------
    @staticmethod
    def _stopped(issue: Dict[str, Any]) -> ProjectError:
        return ProjectError(issue["code"], issue["message"], status_code=409,
                            details=dict(issue["details"] or {}, step=issue["index"] + 1))

    def _resume(self, frame, steps: List[Dict[str, Any]], start: int, until: Optional[int] = None,
                stop: bool = True):
        """``core_adapter.resume`` with the snapshots the steps reference registered first. A step that fails
        because its snapshot is missing or changed is reported with that reason.

        A function of the user that was cancelled or ran out of time stops the change being made (``stop``): the
        error is raised and the caller leaves everything as it was. Without it, it is the failing step."""
        selected = steps if until is None else steps[:until]
        self._prepare(frame, core_adapter.referenced_aliases(selected[start:]))
        issue = core_adapter.resume(frame, steps, start, until)
        if issue is not None and (issue.get("code") == core_adapter.CANCELLED
                                  or stop and issue.get("code") in core_adapter.STOPPED):
            raise self._stopped(issue)  # a cancelled task never leaves a failing step behind
        return self._explained(issue, steps, self._broken, sn.by_alias(self.manifest))

    @staticmethod
    def _explained(issue: Optional[Dict[str, Any]], steps: List[Dict[str, Any]], broken: Dict[str, str],
                   known: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """The failing step, with the reason when it is one of the named datasets it uses: one that could not be
        read (``broken``) or that does not exist (not in ``known``)."""
        if issue is None or not 0 <= issue["index"] < len(steps):
            return issue
        step = steps[issue["index"]]
        for alias in core_adapter.step_aliases(step.get("function"), step.get("kwargs") or {}):
            if alias in broken:
                return dict(issue, message=f"Snapshot '{alias}': {broken[alias]}", snapshot=alias)
            if alias not in known:
                return dict(issue, message=f"The snapshot '{alias}' is not in the project", snapshot=alias)
        return issue

    def _snapshot_sources(self, aliases: List[str]) -> Dict[str, Dict[str, Any]]:
        """How Core reads the project's snapshots among ``aliases``."""
        known = sn.by_alias(self.manifest)
        return {alias: {"path": str(self.folder / known[alias]["path"]), "file_type": "parquet",
                        "read_options": {}, "sha256": known[alias]["sha256"]}
                for alias in aliases if alias in known}

    def _prepare(self, frame, aliases: List[str]) -> None:
        """Register on ``frame`` the project snapshots among ``aliases`` it does not have yet (checked
        against their SHA-256). One that cannot be read is remembered in ``_broken``."""
        registered = set(core_adapter.registered_aliases(frame))
        sources = self._snapshot_sources([alias for alias in aliases if alias not in registered])
        if not sources:
            return
        errors = core_adapter.register_datasets(frame, sources)
        for alias in sources:
            if alias in errors:
                self._broken[alias] = errors[alias]
            else:
                self._broken.pop(alias, None)

    def _prepare_step(self, frame, function: str, kwargs: Dict[str, Any]) -> None:
        """Before running a new step: its snapshots are registered, and one that cannot be read stops it."""
        aliases = core_adapter.step_aliases(function, kwargs)
        self._prepare(frame, aliases)
        for alias in aliases:
            if alias in self._broken:
                raise ProjectError("snapshot_invalid", f"Snapshot '{alias}': {self._broken[alias]}",
                                   status_code=409, details={"alias": alias})

    def _origin_state(self, dataset: Dict[str, Any]) -> str:
        return sn.origin_state(self.folder, self.manifest, dataset, self._signature(dataset["steps"],
                                                                                   len(dataset["steps"])))

    def _users(self, alias: str) -> List[Dict[str, Any]]:
        """Datasets with a step (enabled or not) that references the snapshot ``alias``."""
        return [dataset for dataset in self.manifest["datasets"]
                if alias in core_adapter.referenced_aliases(dataset["steps"])]

    def _snapshot_status(self) -> Dict[str, Dict[str, Any]]:
        status = {}
        datasets = {dataset["id"]: dataset for dataset in self.manifest["datasets"]}
        for entry in self.manifest["snapshots"]:
            origin = datasets.get((entry.get("origin") or {}).get("dataset"))
            status[entry["id"]] = {
                "used_by": [dataset["id"] for dataset in self._users(entry["alias"])],
                "origin_missing": origin is None,
                "outdated": origin is not None and self._origin_state(origin) != entry["origin"].get("state"),
                "file_missing": not (self.folder / entry["path"]).is_file(),
                "error": self._broken.get(entry["alias"]),
            }
        return status

    def _take_snapshot(self, origin: Dict[str, Any], created: List[Dict[str, Any]]) -> str:
        """The alias of a snapshot of ``origin``'s current state, always with every row: an existing one taken
        from the same state, or a new one (appended to ``created``, to be dropped if the change fails)."""
        manifest = self.manifest
        self._frame(origin)
        if self._issues.get(origin["id"]) is not None:
            raise ProjectError("input_failing", f"A step of the dataset '{origin['name']}' fails: fix it first",
                               status_code=409, details={"dataset": origin["name"]})
        state = self._origin_state(origin)
        for entry in manifest["snapshots"]:
            if ((entry.get("origin") or {}).get("dataset") == origin["id"] and entry["origin"].get("state") == state
                    and entry["alias"] not in self._broken and (self.folder / entry["path"]).is_file()):
                return entry["alias"]
        frame = self._whole_frame(origin)
        alias = sn.unique_alias(manifest, origin["name"])
        relative = sn.new_file(alias)
        (self.folder / sn.FOLDER).mkdir(parents=True, exist_ok=True)
        try:
            info = core_adapter.write_snapshot(frame, str(self.folder / relative))
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(self.folder / relative), 500) from exc
        self._created.add(relative)
        entry = sn.new_entry(alias, origin["name"], relative, info,
                             {"dataset": origin["id"], "name": origin["name"], "state": state})
        manifest["snapshots"].append(entry)
        created.append(entry)
        self.dirty = True
        return alias

    def _drop_snapshots(self, entries: List[Dict[str, Any]]) -> None:
        for entry in entries:
            if entry in self.manifest["snapshots"]:
                self.manifest["snapshots"].remove(entry)
            self._delete_files([entry["path"]])

    def _inputs(self, dataset: Dict[str, Any], function: str, kwargs: Dict[str, Any], created=None,
                preview: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """``kwargs`` with every other dataset of the project picked in a dataset parameter (by its id)
        replaced by a snapshot alias of its current state (taking one when needed, see ``_take_snapshot``).

        With ``preview`` (a dict) nothing is written: the id stays as the alias and ``preview[id]`` gets
        that dataset's current data, to be registered for the preview only."""
        params = core_adapter.dataset_params(function)
        if not params:
            return kwargs
        datasets = {item["id"]: item for item in self.manifest["datasets"]}
        result = dict(kwargs)

        def resolve(value):
            if not isinstance(value, str) or value not in datasets:
                return value
            if value == dataset["id"]:
                raise ProjectError("invalid_input", "A dataset cannot be combined with itself", status_code=422)
            origin = datasets[value]
            if preview is not None:
                frame = self._frame(origin)
                if self._issues.get(origin["id"]) is not None:
                    raise ProjectError("input_failing", f"A step of the dataset '{origin['name']}' fails: fix it first",
                                       status_code=409, details={"dataset": origin["name"]})
                preview[value] = core_adapter.frame_data(frame)
                return value
            return self._take_snapshot(origin, created)

        for name in params:
            if name in result:
                value = result[name]
                result[name] = [resolve(item) for item in value] if isinstance(value, list) else resolve(value)
        return result

    def _refresh_users(self, alias: str) -> None:
        """Rebuild the datasets that use snapshot ``alias`` (its file changed)."""
        for user in self._users(alias):
            self._frames.pop(user["id"], None)
            self._issues.pop(user["id"], None)
            if self._view is not None and self._view[0] == user["id"]:
                self._view = None
            try:
                self._frame(user)
            except ProjectError:
                pass  # the source is missing: reported when the dataset is shown

    def update_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Freeze the origin dataset's current state in the snapshot again (decision D4). The datasets that
        use it run again with the new data; the previous version can be put back with ``revert_snapshot``."""
        with self._lock:
            manifest = self._require()
            entry = sn.find(manifest, snapshot_id)
            origin = next((item for item in manifest["datasets"]
                           if item["id"] == (entry.get("origin") or {}).get("dataset")), None)
            if origin is None:
                raise ProjectError("origin_missing", "The dataset this snapshot was taken from is no longer in "
                                   "the project", status_code=409)
            frame = self._whole_frame(origin)
            relative = sn.new_file(entry["alias"])
            (self.folder / sn.FOLDER).mkdir(parents=True, exist_ok=True)
            try:
                info = core_adapter.write_snapshot(frame, str(self.folder / relative))
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(self.folder / relative), 500) from exc
            self._created.add(relative)
            self._snapshot_undo.setdefault(snapshot_id, []).append(copy.deepcopy(entry))
            self._orphans.add(entry["path"])
            entry.update(info)
            entry.update({"path": relative, "name": origin["name"], "updated_at": mf.now_iso(),
                          "origin": {"dataset": origin["id"], "name": origin["name"],
                                     "state": self._origin_state(origin)}})
            self._broken.pop(entry["alias"], None)
            self.dirty = True
            self._refresh_users(entry["alias"])
            return self.state()

    def revert_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Put back the version the snapshot had before its last update."""
        with self._lock:
            manifest = self._require()
            entry = sn.find(manifest, snapshot_id)
            stack = self._snapshot_undo.get(snapshot_id) or []
            if not stack:
                raise ProjectError("nothing_to_undo", "The snapshot has no update to undo", status_code=409)
            previous = stack.pop()
            self._orphans.add(entry["path"])
            self._orphans.discard(previous["path"])
            entry.clear()
            entry.update(previous)
            self._broken.pop(entry["alias"], None)
            self.dirty = True
            self._refresh_users(entry["alias"])
            return self.state()

    def remove_snapshot(self, snapshot_id: str) -> Dict[str, Any]:
        """Remove a snapshot that no step uses (its file is deleted when the project is saved or closed)."""
        with self._lock:
            manifest = self._require()
            entry = sn.find(manifest, snapshot_id)
            users = self._users(entry["alias"])
            if users:
                raise ProjectError("snapshot_in_use", "Steps of other datasets use this snapshot", status_code=409,
                                   details={"datasets": ", ".join(user["name"] for user in users),
                                            "count": len(users)})
            manifest["snapshots"].remove(entry)
            self._orphans.add(entry["path"])
            for item in self._snapshot_undo.pop(snapshot_id, []):
                self._orphans.add(item["path"])
            self._broken.pop(entry["alias"], None)
            self.dirty = True
            return self.state()

    def _shown(self, dataset: Dict[str, Any], at: Optional[int]) -> Dict[str, Any]:
        viewing = at is not None and at < len(dataset["steps"])
        return {"dataset_id": dataset["id"], "at": at if viewing else None, "steps": len(dataset["steps"])}

    # -- history changes ------------------------------------------------------------
    def _guard_issue(self, dataset: Dict[str, Any], index: Optional[int] = None) -> None:
        """A failing step blocks anything that needs a state after it (``index`` > the failing step; ``None``:
        the end of the history)."""
        issue = self._issues.get(dataset["id"])
        if issue is not None and (index is None or index > issue["index"]):
            raise ProjectError("step_failing",
                               f"Step {issue['index'] + 1} fails: fix, disable or remove it first", status_code=409)

    @staticmethod
    def _index(dataset: Dict[str, Any], step_id: str) -> int:
        for index, step in enumerate(dataset["steps"]):
            if step.get("id") == step_id:
                return index
        raise ProjectError("step_not_found", "The step does not exist", status_code=404)

    def _state_before(self, dataset: Dict[str, Any], steps: List[Dict[str, Any]], index: int, keep: bool = False):
        """Take the dataset's frame out of the cache and bring it to the state after ``steps[:index]``
        (``steps`` = what it was built from) with Core's history; rebuild from the source if it cannot.

        Returns ``(frame, issue)``: ``issue`` is set when a step before ``index`` fails (``frame`` then holds
        the state before that step).

        ``keep``: the current state stays in the cache and the frame returned is another one. For changes that run
        functions of the user: they can take long and be stopped, and then everything is still as it was."""
        dataset_id = dataset["id"]
        if keep:
            issue = self._issues.get(dataset_id)
            if issue is not None and issue["index"] < index:
                return self._frames[dataset_id], issue
            frame = core_adapter.state_at(self._frames[dataset_id], steps, index)
            return (frame, None) if frame is not None else self._build(dataset, index, steps)
        frame = self._frames.pop(dataset_id, None)
        issue = self._issues.pop(dataset_id, None)
        if frame is not None and issue is not None and issue["index"] < index:
            return frame, issue  # nothing before the failing step changes
        if frame is not None and core_adapter.rewind(frame, steps, index):
            return frame, None
        return self._build(dataset, index, steps)

    def _commit(self, dataset: Dict[str, Any], new_steps: List[Dict[str, Any]], frame, issue,
                remember: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        """Make ``new_steps`` the dataset's history with ``frame`` / ``issue`` as its current state.
        ``remember`` (the previous steps) is pushed to be undone, and a new change drops what was undone."""
        dataset_id = dataset["id"]
        if remember is not None:
            self._remember(dataset_id, remember)
        dataset["steps"] = new_steps
        self._frames[dataset_id] = frame
        self._issues[dataset_id] = issue
        self.dirty = True
        return self.state()

    def _remember(self, dataset_id: str, previous: List[Dict[str, Any]]) -> None:
        """``previous`` (steps) can be put back with undo; what was undone can no longer be redone."""
        stack = self._undo.setdefault(dataset_id, [])
        stack.append(previous)
        del stack[:-MAX_UNDO]
        self._redo.pop(dataset_id, None)

    def _change(self, dataset: Dict[str, Any], new_steps: List[Dict[str, Any]], first: int,
                remember: bool = True, required: Sequence[int] = ()) -> Dict[str, Any]:
        """Replace the history by ``new_steps`` (same as the current one before ``first``) and run them from
        the state after ``steps[:first]``. A step that fails is kept and reported as the dataset's issue, unless
        it is one of the ``required`` ones: then nothing changes."""
        old = dataset["steps"]
        self._frame(dataset)  # the current state exists, to be brought back to ``first``
        keep = bool(required) or core_adapter.runs_functions(old[first:] + new_steps[first:])
        frame, issue = self._state_before(dataset, old, first, keep)
        if issue is None:
            issue = self._resume(frame, new_steps, first)
            if issue is not None and issue["index"] in required:
                raise ProjectError(issue.get("code") or "step_failing", issue["message"], status_code=409,
                                   details=issue.get("details"))
        return self._commit(dataset, new_steps, frame, issue, copy.deepcopy(old) if remember else None)

    def _run_new_step(self, dataset: Dict[str, Any], index: int, function: str, args: List[Any],
                      kwargs: Dict[str, Any], enabled: bool = True):
        """Run a new or edited step on the state before position ``index`` and return ``(frame, step)``:
        ``frame`` holds the state after it and ``step`` is the step as Core recorded it.

        The step is validated on the full data (on a sample when it is disabled). When it fails nothing
        changes: the current state is put back and the error is raised."""
        old = dataset["steps"]
        self._frame(dataset)
        keep = function == core_adapter.OWN_FUNCTION or core_adapter.runs_functions(old[index:])
        frame, issue = self._state_before(dataset, old, index, keep)
        try:
            if issue is not None:  # cannot happen after _guard_issue; kept as a safety net
                raise ProjectError("step_failing", issue["message"], status_code=409)
            self._prepare_step(frame, function, kwargs)
            if enabled:
                step = core_adapter.apply_step(frame, function, args, kwargs)
            else:
                step = core_adapter.preview_step(frame, function, args, kwargs, PREVIEW_SAMPLE_ROWS, 0)["step"]
        except (CoreOperationError, ProjectError) as exc:
            if not keep:  # put the current state back: the frame is at ``index`` (or after a partly run step)
                self._frames.pop(dataset["id"], None)
                if issue is None and core_adapter.rewind(frame, old, index):
                    self._frames[dataset["id"]] = frame
                    self._issues[dataset["id"]] = self._resume(frame, old, index)
            if isinstance(exc, ProjectError):
                raise
            raise project_error(exc) from exc
        return frame, step

    def preview(self, dataset_id: str, limit: int, at: Optional[int] = None) -> Dict[str, Any]:
        """First rows, shape and columns of the current state, or of the state after ``at`` steps."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            data = core_adapter.preview(self._frame_at(dataset, at), limit)
            data.update(self._shown(dataset, at))
            data["issue"] = self._issues.get(dataset_id)  # a failing step: the data is the state before it
            return data

    def profile(self, dataset_id: str, top: int, at: Optional[int] = None) -> Dict[str, Any]:
        """Schema and statistics of the current state, or of the state after ``at`` steps, on all its rows.
        Computed outside the lock: it can take seconds, and the table must keep working meanwhile."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            df = core_adapter.data_of(self._frame_at(dataset, at))
            shown = self._shown(dataset, at)
        try:
            data = core_adapter.profile(df, top)
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, status_code=422) from exc
        data.update(shown)
        return data

    def rows(self, dataset_id: str, offset: int, limit: int, at: Optional[int] = None) -> Dict[str, Any]:
        """A window of rows of the current state, or of the state after ``at`` steps (virtualized table)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            data = core_adapter.rows(self._frame_at(dataset, at), offset, limit)
            data.update(self._shown(dataset, at))
            return data

    def copy_range(self, dataset_id: str, offset: int, limit: int, columns: List[int], header: bool = False,
                   at: Optional[int] = None) -> Dict[str, Any]:
        """A rectangle of the current state (or of the state after ``at`` steps) as tab-separated text, to put
        on the clipboard. At most MAX_COPY_CELLS cells (``selection_too_large`` otherwise)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            if not columns or limit < 1:
                raise ProjectError("invalid_request", "Select at least one cell", status_code=422)
            if limit * len(columns) > MAX_COPY_CELLS:
                raise ProjectError("selection_too_large",
                                   f"At most {MAX_COPY_CELLS} cells can be copied at once", status_code=413)
            try:
                data = core_adapter.copy_text(self._frame_at(dataset, at), offset, limit, columns, header)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            data.update(self._shown(dataset, at))
            return data

    @staticmethod
    def _same_value(a: Any, b: Any) -> bool:
        return (a is None and b is None) or (type(a) is type(b) and a == b)

    def edit_cells(self, dataset_id: str, row: int, column: int, mode: str, text: str = "",
                   height: int = 1, width: int = 1) -> Dict[str, Any]:
        """Change cells of the current state from the table, recorded as a Core ``edit_cells`` step.

        ``row`` / ``column`` (positions) are the top-left cell and ``height`` x ``width`` the selection.
        ``mode`` ``edit``: ``text`` goes in that one cell. ``paste``: ``text`` is tab-separated; one value fills
        the selection, several are written from the top-left cell and must fit in the data (rows and columns
        are never added). ``clear``: the selection is emptied. Each text is converted to the column type; if
        one does not fit nothing changes (``invalid_value``). Cells that keep their value are left out; when
        nothing changes the history is not touched. When the last step is also an edit made in the table
        both become one step (the value each cell had before the first edit is kept)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            self._guard_issue(dataset)
            frame = self._frame(dataset)
            if not self._cells_editable(dataset):
                raise ProjectError("sample_positions", "The rows of this sample are not at the same positions in the "
                                   "whole dataset: load every row to edit cells", status_code=409)
            total_rows, total_columns = core_adapter.shape(frame)
            if mode not in ("edit", "paste", "clear") or min(row, column) < 0 or min(height, width) < 1 \
                    or row + height > total_rows or column + width > total_columns:
                raise ProjectError("invalid_request", "Give a cell range inside the data", status_code=422)
            if mode == "edit":
                grid: List[List[Optional[str]]] = [[text]]
            elif mode == "clear":
                grid = [[""] * width for _ in range(height)]
            else:
                grid = core_adapter.parse_tsv(text)
                if not grid:
                    raise ProjectError("invalid_request", "There is nothing to paste", status_code=422)
                if len(grid) == 1 and len(grid[0]) == 1:
                    grid = [[grid[0][0]] * width for _ in range(height)]
                need_rows, need_columns = len(grid), max(len(line) for line in grid)
                if row + need_rows > total_rows or column + need_columns > total_columns:
                    raise ProjectError(
                        "paste_out_of_bounds",
                        f"The pasted block has {need_rows} x {need_columns} cells and does not fit from this cell",
                        status_code=422,
                        details={"rows": need_rows, "columns": need_columns,
                                 "available_rows": total_rows - row, "available_columns": total_columns - column})
            cells = sum(len(line) for line in grid)
            if cells > MAX_EDIT_CELLS:
                raise ProjectError("edit_too_large", f"At most {MAX_EDIT_CELLS} cells can be changed at once",
                                   status_code=413, details={"cells": cells, "limit": MAX_EDIT_CELLS})
            names = core_adapter.column_names(frame)
            targets = [(row + r, names[column + c], value)
                       for r, line in enumerate(grid) for c, value in enumerate(line)]
            values, errors = core_adapter.parse_cells(frame, targets)
            if errors:
                first = errors[0]
                raise ProjectError(
                    "invalid_value", f"Row {first['row'] + 1}, column '{first['column']}': {first['message']}",
                    status_code=422,
                    details={"row": first["row"], "column": first["column"], "value": first["value"],
                             "category": first["category"], "count": len(errors)})
            edits = []
            for (r, name, _), new in zip(targets, values):
                old = core_adapter.cell_value(frame, r, name)
                if not self._same_value(old, new):
                    edits.append({"row": r, "column": name, "old": old, "new": new})
            if not edits:
                return self.state()
            return self._record_edits(dataset, frame, edits)

    def _record_edits(self, dataset: Dict[str, Any], frame, edits: List[Dict[str, Any]]) -> Dict[str, Any]:
        steps = dataset["steps"]
        last = steps[-1] if steps else None
        if last is None or last.get("function") != "edit_cells" or last.get("source") != GRID_EDIT \
                or last.get("enabled", True) is False:
            try:
                step = core_adapter.apply_step(frame, "edit_cells", [], {"edits": edits})
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            new_steps = copy.deepcopy(steps) + [{**ds.new_step(step), "source": GRID_EDIT}]
            return self._commit(dataset, new_steps, frame, None, copy.deepcopy(steps))
        merged = {(e["row"], e["column"]): dict(e) for e in last.get("kwargs", {}).get("edits", [])}
        for e in edits:
            key = (e["row"], e["column"])
            if key in merged:
                merged[key]["new"] = e["new"]
            else:
                merged[key] = dict(e)
        combined = [e for e in merged.values() if not self._same_value(e["old"], e["new"])]
        index = len(steps) - 1
        if not combined:  # every cell is back to its value before the edits: the step goes away
            return self._change(dataset, copy.deepcopy(steps[:index]), index)
        frame, step = self._run_new_step(dataset, index, "edit_cells", [], {"edits": combined})
        replaced = self._merged(last, step)
        return self._commit(dataset, copy.deepcopy(steps[:index]) + [replaced], frame, None, copy.deepcopy(steps))

    @staticmethod
    def _merged(last: Dict[str, Any], step: Dict[str, Any]) -> Dict[str, Any]:
        """The step ``last``, made in the table, with the parameters of ``step``: what else it has stays."""
        return {**copy.deepcopy(last), "args": list(step.get("args") or []), "kwargs": dict(step.get("kwargs") or {})}

    def remove_rows(self, dataset_id: str, rows: List[List[int]]) -> Dict[str, Any]:
        """Remove rows of the current state chosen in the table, recorded as a Core ``remove_rows`` step.

        ``rows``: ``[first, last]`` ranges of positions, both included. When the last step also removed rows in the
        table both become one step: the new positions are turned into those of the data that step receives. The
        step keeps in ``rows_state`` what the positions were chosen on (see ``_rows_state``)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            self._guard_issue(dataset)
            frame = self._frame(dataset)
            if not self._cells_editable(dataset):
                raise ProjectError("sample_positions", "The rows of this sample are not at the same positions in the "
                                   "whole dataset: load every row to remove some by hand", status_code=409)
            total = core_adapter.shape(frame)[0]
            if not rows or any(not 0 <= first <= last < total for first, last in rows):
                raise ProjectError("invalid_request", "Give rows inside the data", status_code=422)
            steps = dataset["steps"]
            index = len(steps) - 1
            last = steps[-1] if steps else None
            if last is not None and last.get("function") == "remove_rows" and last.get("source") == GRID_EDIT \
                    and last.get("enabled", True) and last.get("rows_state") == self._rows_state(dataset, steps, index):
                removed = last["kwargs"]["rows"]
                together = row_positions.ranges([*removed, *row_positions.before_removal(removed, rows)])
                frame, step = self._run_new_step(dataset, index, "remove_rows", [], {"rows": together})
                return self._commit(dataset, copy.deepcopy(steps[:index]) + [self._merged(last, step)], frame, None,
                                    copy.deepcopy(steps))
            try:
                step = core_adapter.apply_step(frame, "remove_rows", [], {"rows": row_positions.ranges(rows)})
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            new = {**ds.new_step(step), "source": GRID_EDIT, "rows_state": self._rows_state(dataset, steps, len(steps))}
            return self._commit(dataset, copy.deepcopy(steps) + [new], frame, None, copy.deepcopy(steps))

    def _rows_state(self, dataset: Dict[str, Any], steps: List[Dict[str, Any]], index: int) -> str:
        """Fingerprint of the data step ``index`` receives: the source, the enabled steps before it with the snapshots
        they use and, when the dataset works on rows that are not the first ones, which ones. When it changes, other
        rows may be at the positions chosen."""
        before = [step for step in steps[:index] if step.get("enabled", True)]
        signature = self._signature(before, len(before))
        aliases = core_adapter.referenced_aliases(before)
        if aliases:
            known = sn.by_alias(self.manifest)
            signature += json.dumps([[alias, known.get(alias, {}).get("sha256")] for alias in aliases])
        sample = dataset.get("sample")
        if sample and sample["take"] != "first":
            signature += json.dumps(sample, sort_keys=True)
        return sn.origin_state(self.folder, self.manifest, dataset, signature)

    def _rows_to_check(self) -> Dict[str, List[str]]:
        """Dataset -> its enabled steps that remove rows chosen when the data before them was other."""
        found: Dict[str, List[str]] = {}
        for dataset in self.manifest["datasets"]:
            steps = dataset["steps"]
            changed = [step["id"] for index, step in enumerate(steps)
                       if step.get("rows_state") and step.get("enabled", True)
                       and step["rows_state"] != self._rows_state(dataset, steps, index)]
            if changed:
                found[dataset["id"]] = changed
        return found

    def accept_rows(self, dataset_id: str, step_id: str) -> Dict[str, Any]:
        """The rows a step removes are the right ones, though something before it changed: nothing runs."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            step = dataset["steps"][index]
            if step.get("rows_state"):
                state = self._rows_state(dataset, dataset["steps"], index)
                if step["rows_state"] != state:
                    step["rows_state"] = state
                    self.dirty = True
            return self.state()

    def _sample_shown(self, dataset: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        return {key: dataset["sample"][key] for key in ("rows", "take")} if self._is_sample(dataset) else None

    def preview_step(self, dataset_id: str, function: str, args: List[Any], kwargs: Dict[str, Any],
                     sample_rows: int, shown_rows: int, at: Optional[int] = None, mode: str = "append",
                     cancellation: Optional[function_runner.Cancellation] = None) -> Dict[str, Any]:
        """Effect of one operation on the first rows of a state of the dataset (nothing changes).

        ``mode`` ``append`` (default): a new last step, on the current state. ``edit``: new parameters for
        the step at index ``at``, on the state before it. ``insert``: a new step at index ``at``, on the
        state after ``steps[:at]``. For ``edit`` and ``insert`` the answer also has ``later``: how the steps
        from ``at`` on behave with the change, on the same sample (Core ``check_steps``). ``cancellation`` stops the
        functions of the user it runs on the sample."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            steps = dataset["steps"]
            if mode == "append":
                frame = self._frame(dataset)
                self._guard_issue(dataset)
            else:
                upper = len(steps) - 1 if mode == "edit" else len(steps)
                if mode not in ("edit", "insert") or at is None or not 0 <= at <= upper:
                    raise ProjectError("invalid_request", "Give a valid step position", status_code=422)
                self._frame(dataset)
                self._guard_issue(dataset, at)
                frame = self._frame_at(dataset, at)
            inputs: Dict[str, Any] = {}
            kwargs, _ = self._with_code(function, self._inputs(dataset, function, kwargs, preview=inputs))
            self._prepare_step(frame, function, kwargs)
            errors = core_adapter.register_datasets(frame, inputs)  # other datasets' current data, for now
            try:
                if errors:
                    raise CoreOperationError("preview_failed", next(iter(errors.values())))
                with function_runner.time_limit(function_runner.PREVIEW_LIMIT, cancellation):
                    data = core_adapter.preview_step(frame, function, args, kwargs, sample_rows, shown_rows)
                if mode != "append":
                    step = dict(data["step"])
                    if mode == "edit":
                        step["enabled"] = steps[at].get("enabled", True)
                        changed, _ = core_adapter.edit_history("replace_step", steps, at, step)
                    else:
                        changed, _ = core_adapter.edit_history("insert_step", steps, at, step)
                    self._prepare(frame, core_adapter.referenced_aliases(changed[at:]))
                    with function_runner.time_limit(function_runner.PREVIEW_LIMIT, cancellation):
                        data["later"] = core_adapter.check_steps(frame, changed, at, sample_rows)
            except CoreOperationError as exc:
                raise project_error(exc) from exc
            finally:
                for alias in inputs:
                    core_adapter.unregister_dataset(frame, alias)
            data["dataset_id"] = dataset_id
            data["at"] = None if mode == "append" else at
            data["mode"] = mode
            # the rows it ran on are part of the source: the dataset's own sample, or the one of another dataset
            data["dataset_sample"] = self._sample_shown(dataset)
            data["inputs_sampled"] = any(self._is_sample(ds.find(self.manifest, item)) for item in inputs)
            return data

    def apply_step(self, dataset_id: str, function: str, args: List[Any], kwargs: Dict[str, Any],
                   index: Optional[int] = None, replace: bool = False) -> Dict[str, Any]:
        """Run one Core operation on the dataset and record it as a new step: at the end (``index`` None), or
        inserted at ``index`` (the steps after it run again from there). With ``replace`` the steps from
        ``index`` on are removed instead and the new step becomes the last one (one change, undoable)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            steps = dataset["steps"]
            frame = self._frame(dataset)
            if index is not None and index != len(steps) and not 0 <= index < len(steps):
                raise ProjectError("invalid_request", "Give a valid step position", status_code=422)
            self._guard_issue(dataset, None if index is None or index == len(steps) else index)
            created: List[Dict[str, Any]] = []
            try:
                kwargs, new = self._with_code(function, self._inputs(dataset, function, kwargs, created))
                return self._adopt(new, self._apply_step(dataset, frame, function, args, kwargs, index, replace))
            except ProjectError:
                self._drop_snapshots(created)
                raise

    def _apply_step(self, dataset: Dict[str, Any], frame, function: str, args: List[Any], kwargs: Dict[str, Any],
                    index: Optional[int], replace: bool) -> Dict[str, Any]:
        steps = dataset["steps"]
        if index is None or index == len(steps):
            self._prepare_step(frame, function, kwargs)
            try:
                step = core_adapter.apply_step(frame, function, args, kwargs)
            except CoreOperationError as exc:
                raise project_error(exc) from exc
            new_steps = copy.deepcopy(steps) + [ds.new_step(step)]
            return self._commit(dataset, new_steps, frame, None, copy.deepcopy(steps))
        frame, step = self._run_new_step(dataset, index, function, args, kwargs)
        if replace:
            kept, _ = core_adapter.edit_history("truncate", steps, index)
            return self._commit(dataset, kept + [ds.new_step(step)], frame, None, copy.deepcopy(steps))
        new_steps, _ = core_adapter.edit_history("insert_step", steps, index, ds.new_step(step))
        issue = self._resume(frame, new_steps, index + 1)
        return self._commit(dataset, new_steps, frame, issue, copy.deepcopy(steps))

    def branch_dataset(self, dataset_id: str, at: int, name: Optional[str] = None, function: Optional[str] = None,
                       args: Optional[List[Any]] = None, kwargs: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """A new, independent dataset from the state after ``at`` steps (decision D3): the same source and a
        copy of ``steps[:at]`` (new step ids), plus one new step when ``function`` is given. It is placed after
        the original, which does not change; it becomes the active dataset. When the new step fails nothing is
        added. Creating it is not undone with undo (remove the dataset)."""
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            steps = dataset["steps"]
            if not 0 <= at <= len(steps):
                raise ProjectError("invalid_request", "Give a valid step position", status_code=422)
            self._frame(dataset)
            self._guard_issue(dataset, at)
            new_steps = [dict(copy.deepcopy(step), id=mf.new_id("st")) for step in steps[:at]]
            frame, issue = self._earlier(dataset, at)
            if issue is not None:  # the same steps run in the original: only if the source changed meanwhile
                raise ProjectError("step_failing", issue["message"], status_code=409)
            new = None
            if function is not None:
                created: List[Dict[str, Any]] = []
                try:
                    kwargs, new = self._with_code(function, self._inputs(dataset, function, kwargs or {}, created))
                    self._prepare_step(frame, function, kwargs)
                    step = core_adapter.apply_step(frame, function, args or [], kwargs)
                except (CoreOperationError, ProjectError) as exc:
                    self._drop_snapshots(created)
                    if isinstance(exc, ProjectError):
                        raise
                    raise project_error(exc) from exc
                new_steps.append(ds.new_step(step))
            branch = ds.new_dataset(ds.unique_name(manifest, name or f"{dataset['name']} - step {at}"),
                                    dataset["source"])
            branch["steps"] = new_steps
            if dataset.get("sample"):
                branch["sample"] = dict(dataset["sample"])
            if dataset.get("engine"):
                branch["engine"] = dataset["engine"]
            manifest["datasets"].insert(manifest["datasets"].index(dataset) + 1, branch)
            manifest["ui"]["active_dataset"] = branch["id"]
            self._frames[branch["id"]] = frame
            self._issues[branch["id"]] = None
            self._limit_memory()
            self.dirty = True
            state = self._adopt(new, self.state())
            state["dataset_id"] = branch["id"]
            return state

    def edit_step(self, dataset_id: str, step_id: str, function: str, args: List[Any],
                  kwargs: Dict[str, Any]) -> Dict[str, Any]:
        """Give a step new parameters. It is validated on the state before it; the steps after it run again
        and one that now fails is kept and reported (``issues``)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            steps = dataset["steps"]
            index = self._index(dataset, step_id)
            self._frame(dataset)
            self._guard_issue(dataset, index)
            enabled = steps[index].get("enabled", True) is not False
            created: List[Dict[str, Any]] = []
            try:
                kwargs, new = self._with_code(function, self._inputs(dataset, function, kwargs, created))
                frame, step = self._run_new_step(dataset, index, function, args, kwargs, enabled)
                new_steps, first = core_adapter.edit_history("replace_step", steps, index, step)
                issue = self._resume(frame, new_steps, index + 1)
            except ProjectError:
                self._drop_snapshots(created)
                raise
            if first == len(new_steps):  # same parameters: nothing to undo
                return self._commit(dataset, new_steps, frame, issue)
            return self._adopt(new, self._commit(dataset, new_steps, frame, issue, copy.deepcopy(steps)))

    def set_step_enabled(self, dataset_id: str, step_id: str, enabled: bool) -> Dict[str, Any]:
        """Enable or disable a step: a disabled step is kept in the history but not run."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            new_steps, first = core_adapter.edit_history("set_enabled", dataset["steps"], index, enabled)
            if first == len(new_steps):
                return self.state()
            return self._change(dataset, new_steps, first)

    def comment_step(self, dataset_id: str, step_id: str, comment: str) -> Dict[str, Any]:
        """Describe a step (Markdown text; blank: no description). It can be undone and nothing runs: the
        description only appears in the interface and in the code written from the steps."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            text = comment.replace("\r\n", "\n").strip("\n") if comment.strip() else None
            if text == dataset["steps"][index].get("comment"):
                return self.state()
            previous = copy.deepcopy(dataset["steps"])
            new_steps = copy.deepcopy(previous)
            if text is None:
                del new_steps[index]["comment"]
            else:
                new_steps[index]["comment"] = text
            self._remember(dataset_id, previous)
            dataset["steps"] = new_steps
            self.dirty = True
            return self.state()

    def move_step(self, dataset_id: str, step_id: str, to: int) -> Dict[str, Any]:
        """Move a step to position ``to``; the history runs again from the first position that changed."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            try:
                new_steps, first = core_adapter.edit_history("move_step", dataset["steps"], index, to)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            if first == len(new_steps):
                return self.state()
            return self._change(dataset, new_steps, first)

    def remove_step(self, dataset_id: str, step_id: str) -> Dict[str, Any]:
        """Remove a step (it can be undone); the steps after it run again."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            new_steps, first = core_adapter.edit_history("remove_step", dataset["steps"], index)
            return self._change(dataset, new_steps, first)

    def undo(self, dataset_id: str) -> Dict[str, Any]:
        """Undo the dataset's last history change (a new step, an edit, a move...), keeping it to be redone.

        Changes are remembered for this app session only: with none left (for example after reopening the
        project), the last step is removed."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            current = dataset["steps"]
            stack = self._undo.get(dataset_id) or []
            if stack and isinstance(stack[-1], dict):  # a change of how the source is read
                setup = self._read_setup(dataset)
                self._apply_read(dataset, stack[-1]["read"])
                stack.pop()
                self._redo.setdefault(dataset_id, []).append({"read": setup})
                return self.state()
            if stack:
                previous = stack[-1]
            elif current:
                previous = copy.deepcopy(current[:-1])
            else:
                raise ProjectError("nothing_to_undo", "The dataset has no change to undo", status_code=409)
            self._change(dataset, previous, core_adapter.first_difference(current, previous), remember=False)
            if stack:
                stack.pop()
            self._redo.setdefault(dataset_id, []).append(copy.deepcopy(current))
            return self.state()

    def redo(self, dataset_id: str) -> Dict[str, Any]:
        """Redo the last undone change (steps keep their ids)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            stack = self._redo.get(dataset_id) or []
            if not stack:
                raise ProjectError("nothing_to_redo", "The dataset has no undone change", status_code=409)
            if isinstance(stack[-1], dict):  # a change of how the source is read
                setup = self._read_setup(dataset)
                self._apply_read(dataset, stack[-1]["read"])
                stack.pop()
                self._undo.setdefault(dataset_id, []).append({"read": setup})
                return self.state()
            current = dataset["steps"]
            following = stack[-1]
            self._change(dataset, following, core_adapter.first_difference(current, following), remember=False)
            stack.pop()
            self._undo.setdefault(dataset_id, []).append(copy.deepcopy(current))
            return self.state()

    # -- pipelines ------------------------------------------------------------------
    def save_pipeline(self, dataset_id: str, name: str, folder: Optional[str] = None,
                      overwrite: bool = False) -> Dict[str, Any]:
        """Write the dataset's enabled steps as a Core pipeline v2 file.

        Without ``folder`` it goes to the project's pipelines/ folder and is listed in the project;
        with ``folder`` it is exported there (not listed). An existing file is replaced only with
        ``overwrite``.

        Decision D8: the snapshots the steps use are copied beside the file
        (``<name>_snapshots/<alias>.parquet``, with their SHA-256 in the ``datasets`` section) and the answer
        lists ``warnings`` (``snapshots``, ``edit_cells``, ``remove_rows``): such a pipeline depends on that data.
        """
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            if not any(step.get("enabled", True) for step in dataset["steps"]):
                raise ProjectError("no_steps", "The dataset has no step to save", status_code=409)
            stem = check_name(name[:-5] if name.lower().endswith(".json") else name)
            if folder:
                target_dir = Path(folder).expanduser()
                if not target_dir.is_dir():
                    raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
            else:
                target_dir = self.folder / "pipelines"
                target_dir.mkdir(parents=True, exist_ok=True)
            target = target_dir / f"{stem}.json"
            if target.exists() and not overwrite:
                raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
            enabled = [step for step in dataset["steps"] if step.get("enabled", True)]
            aliases = core_adapter.referenced_aliases(enabled)
            known = sn.by_alias(manifest)
            copies = []
            for alias in aliases:
                entry = known.get(alias)
                if entry is None:
                    raise ProjectError("snapshot_missing", f"The snapshot '{alias}' is not in the project",
                                       status_code=409, details={"alias": alias})
                problem = core_adapter.verify_snapshot(str(self.folder / entry["path"]), entry["sha256"])
                if problem is not None:
                    raise ProjectError("snapshot_invalid", f"Snapshot '{alias}': {problem}", status_code=409,
                                       details={"alias": alias})
                copies.append((entry, f"{stem}_snapshots/{alias}.parquet"))
            datasets = {entry["alias"]: {"path": relative, "file_type": "parquet", "read_options": {},
                                         "sha256": entry["sha256"]} for entry, relative in copies}
            document = core_adapter.pipeline_document(dataset["steps"], datasets)
            replaced = next((item for item in manifest["pipelines"]
                             if item.get("path") == f"pipelines/{target.name}"), {}) if not folder else {}
            if replaced.get("id") and target.exists():
                self._keep_version(replaced["id"], {"pipeline": document})
            try:
                for entry, relative in copies:
                    (target_dir / relative).parent.mkdir(parents=True, exist_ok=True)
                    mf.copy_file(self.folder / entry["path"], target_dir / relative)
                mf.write_json(target, document)
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot write the pipeline: {exc}", str(target)) from exc
            warnings = []
            if aliases:
                warnings.append({"code": "snapshots", "aliases": aliases})
            for function in ("edit_cells", "remove_rows"):  # by position: for data with the same rows
                found = sum(1 for step in enabled if step.get("function") == function)
                if found:
                    warnings.append({"code": function, "count": found})
            if not folder:
                relative = f"pipelines/{target.name}"
                entry = next((item for item in manifest["pipelines"] if item.get("path") == relative), None)
                if entry is None:
                    entry = {"id": mf.new_id("pl"), "name": stem, "path": relative}
                    manifest["pipelines"].append(entry)
                entry.update({"steps": len(document["steps"]), "updated_at": mf.now_iso()})
                self.dirty = True
            state = self.state()
            state["written"] = str(target)
            state["warnings"] = warnings
            return state

    def apply_pipeline(self, dataset_id: str, pipeline_id: Optional[str] = None,
                       path: Optional[str] = None) -> Dict[str, Any]:
        """Append a pipeline's steps to the dataset, running them on the full data.

        All or nothing: when a step fails, no step is recorded and the error names that step.
        """
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            if pipeline_id:
                entry = next((item for item in manifest["pipelines"] if item.get("id") == pipeline_id), None)
                if entry is None:
                    raise ProjectError("pipeline_not_found", "The pipeline is not in the project", status_code=404)
                file = self.folder / entry["path"]
            elif path:
                file = Path(path).expanduser()
            else:
                raise ProjectError("invalid_request", "Give a pipeline of the project or a file")
            if not file.is_file():
                raise ProjectError("not_found", "The pipeline file was not found", str(file), 404)
            try:
                document = core_adapter.read_pipeline_document(str(file))
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
            steps = document["steps"]
            if not steps:
                raise ProjectError("no_steps", "The pipeline has no steps", str(file), 409)
            unknown = core_adapter.untrusted_functions(steps)
            if unknown:
                raise untrusted(unknown)
            frame = self._frame(dataset)
            self._guard_issue(dataset)
            created: List[Dict[str, Any]] = []
            try:
                self._import_pipeline_datasets(document, file, created)
                self._prepare(frame, core_adapter.referenced_aliases(steps))
                recorded = core_adapter.run_pipeline(frame, steps)
            except (CoreOperationError, ProjectError) as exc:
                self._drop_snapshots(created)
                if not core_adapter.rewind(frame, dataset["steps"], len(dataset["steps"])):
                    self._frames.pop(dataset_id, None)  # partly changed: rebuilt from the recorded steps
                if isinstance(exc, ProjectError):
                    raise
                raise project_error(exc, str(file)) from exc
            previous = copy.deepcopy(dataset["steps"])
            new_steps = previous + [ds.new_step(step) for step in recorded]
            return self._commit(dataset, new_steps, frame, None, copy.deepcopy(previous))

    def _import_pipeline_datasets(self, document: Dict[str, Any], file: Path, created: List[Dict[str, Any]]) -> None:
        """The datasets of a pipeline its steps use become snapshots of the project (decision D8): a
        snapshot with the same alias and content is reused, one with the same alias and other content is
        a conflict. Each file is checked with its SHA-256 when the pipeline has it."""
        known = sn.by_alias(self.manifest)
        sources = document.get("datasets") or {}
        for alias in core_adapter.referenced_aliases(document["steps"]):
            source = sources.get(alias)
            if source is None:
                continue  # not in the pipeline: a snapshot of the project, or Core reports it missing
            if alias in known:
                if source.get("sha256") and source["sha256"] == known[alias]["sha256"]:
                    continue
                raise ProjectError("snapshot_conflict", f"The project already has a snapshot '{alias}' with "
                                   "other data", str(file), 409, details={"alias": alias})
            if not mf.ALIAS_RE.match(alias):
                raise ProjectError("invalid_pipeline", f"'{alias}' is not a valid dataset alias", str(file), 422)
            relative = sn.new_file(alias)
            (self.folder / sn.FOLDER).mkdir(parents=True, exist_ok=True)
            try:
                info = core_adapter.snapshot_from_source(source, str(file.parent), str(self.folder / relative))
            except CoreOperationError as exc:
                raise ProjectError(exc.code, f"Dataset '{alias}' of the pipeline: {exc.message}", str(file),
                                   422) from exc
            self._created.add(relative)
            entry = sn.new_entry(alias, alias, relative, info, {"dataset": None, "name": None, "state": None,
                                                                "pipeline": file.name})
            self.manifest["snapshots"].append(entry)
            created.append(entry)
            known[alias] = entry

    # -- code: generated scripts and the project's scripts/ ---------------------------------
    def generate_code(self, dataset_id: str, language: str, at: Optional[int] = None) -> Dict[str, Any]:
        """The script that rebuilds the dataset's current state (or the state after ``at`` steps) from its
        source file, in ``language`` (Core code generator). Nothing changes.

        The script reads the source by its absolute path and the snapshots its steps use by theirs. When a
        step fails the script covers the steps before it (``issue`` names the failing one). ``spans`` gives the
        script lines of each step (``{"index", "first", "last"}``, ``index`` = 0-based position in the dataset's
        steps; disabled steps write no line); ``None`` when the installed Core does not report them.

        Part of the script depends on the data (types, categories): a dataset that works on a sample is
        processed whole first, see :meth:`_code_source`."""
        dataset, recipe, issue, source = self._code_source(dataset_id, at)
        try:
            data = core_adapter.generate_code(recipe, language, *source)
        except CoreOperationError as exc:
            status = 400 if exc.code == "invalid_language" else 422
            raise ProjectError(exc.code, exc.message, status_code=status) from exc
        self._number_steps(data, dataset["steps"], at)
        data.update(self._shown(dataset, at))
        data["issue"] = issue
        data["sample"] = self._sample_now(dataset_id)
        return data

    def _code_source(self, dataset_id: str, at: Optional[int]):
        """``(dataset, recipe, issue, source args)`` to write the code of the state after ``at`` steps. ``dataset``
        is the dataset as it was then (``id``, ``name``, ``steps``)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            source = self._source_args(dataset)
            shown = {key: dataset.get(key) for key in ("id", "name", "steps")}
            recipe = core_adapter.recipe(self._frame_at(dataset, at))
            if not self._is_sample(dataset) or not recipe.history:
                return shown, recipe.commented(shown["steps"]), self._issues.get(dataset_id), source
            comments = {step["id"]: step.get("comment") for step in shown["steps"]}
        run = self._full_run(dataset_id)
        steps = run["steps"]
        ran = sum(1 for step in (steps if at is None else steps[:at]) if step.get("enabled", True))
        now = [dict(step, comment=comments.get(step["id"])) for step in steps]  # processed before they were written
        return dict(shown, steps=steps), run["recipe"].commented(now).first(ran), run["issue"], source

    @staticmethod
    def _number_steps(data: Dict[str, Any], steps: List[Dict[str, Any]], at: Optional[int]) -> None:
        """Core numbers the operations the frame ran (one per enabled step, in order): say the position (``index``)
        in the dataset's history of the step of each span and of each problem."""
        enabled = [index for index, step in enumerate(steps if at is None else steps[:at]) if step.get("enabled", True)]
        ran = data["history_steps"]
        positions = enabled[:ran] if ran <= len(enabled) else []  # the frame does not match the steps: unknown
        for problem in data["problems"]:
            number = problem["step"]
            problem["index"] = positions[number - 1] if 1 <= number <= len(positions) else None
        if data.get("spans") is not None:
            data["spans"] = [{"index": positions[span["step"] - 1], "first": span["first"], "last": span["last"]}
                             for span in data["spans"] if 1 <= span["step"] <= len(positions)]

    def export_notebook(self, dataset_id: str, language: str, at: Optional[int], name: str,
                        folder: Optional[str] = None, overwrite: bool = False) -> Dict[str, Any]:
        """Write the dataset's code (current state or after ``at`` steps) as a Jupyter notebook ``<name>.ipynb``
        in the project's scripts/ folder or in ``folder``. It is an export: the project's list of scripts and
        the project itself do not change. An existing file is replaced only with ``overwrite``."""
        dataset, recipe, _, source = self._code_source(dataset_id, at)
        try:
            text = core_adapter.generate_notebook(recipe, language, *source, title=dataset.get("name"))
        except CoreOperationError as exc:
            status = 400 if exc.code in ("invalid_language", "notebook_unavailable") else 422
            raise ProjectError(exc.code, exc.message, status_code=status) from exc
        with self._lock:
            self._require()
            target = self._write_code_file(name, ".ipynb", text, folder, overwrite)
            return {"written": str(target)}

    # -- code of a project pipeline applied to a dataset's source (nothing is saved) --------------
    def _pipeline_state(self, pipeline_id: str, dataset_id: str, at: Optional[int]) -> Dict[str, Any]:
        """The project pipeline's steps (``steps[:at]``, all when ``at`` is ``None``) run on a temporary frame
        with the dataset's original data, as applying the pipeline would (Core ``run_steps``). The dataset and
        the project do not change.

        The pipeline's own datasets (join / concat inputs) are read from its file's folder; the others are the
        project's snapshots. A failing step is reported as ``issue`` (the frame then holds the state before it).
        The last result is kept while the pipeline file, the source and the snapshots stay the same."""
        manifest = self._require()
        entry = next((item for item in manifest["pipelines"] if item.get("id") == pipeline_id), None)
        if entry is None:
            raise ProjectError("pipeline_not_found", "The pipeline is not in the project", status_code=404)
        dataset = ds.find(manifest, dataset_id)
        file = self.folder / entry["path"]
        if not file.is_file():
            raise ProjectError("not_found", "The pipeline file was not found", str(file), 404)
        try:
            document = core_adapter.read_pipeline_document(str(file))
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(file), 422) from exc
        steps = document["steps"]
        if at is not None and at >= len(steps):
            at = None
        files = [file] + [file.parent / source["path"] for source in (document.get("datasets") or {}).values()
                          if isinstance(source, dict) and isinstance(source.get("path"), str)]
        stats = [(str(item), item.stat().st_mtime_ns, item.stat().st_size) if item.is_file() else (str(item),)
                 for item in files]  # the pipeline file and its own datasets
        key = json.dumps([pipeline_id, stats, dataset_id, manifest["sources"].get(dataset.get("source")), at,
                          sorted((item["alias"], item.get("sha256")) for item in manifest["snapshots"])],
                         sort_keys=True, default=str)
        if self._pipeline_view is not None and self._pipeline_view[0] == key:
            _, frame, issue, sources = self._pipeline_view
        else:
            self._pipeline_view = None  # release the previous one before building the next
            frame, _ = self._earlier(dataset, 0)
            selected = steps if at is None else steps[:at]
            try:
                sources = core_adapter.pipeline_sources(document, str(file.parent),
                                                        core_adapter.referenced_aliases(selected))
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
            errors = core_adapter.register_datasets(frame, sources)
            if errors:
                alias, message = next(iter(errors.items()))
                raise ProjectError("invalid_pipeline", f"Dataset '{alias}' of the pipeline: {message}", str(file),
                                   422, details={"alias": alias})
            issue = self._resume(frame, steps, 0, at)
            core_adapter.limit_states(frame, 0)  # only the result is shown
            self._pipeline_view = (key, frame, issue, sources)
        return {"entry": entry, "dataset": dataset, "steps": steps, "at": at, "frame": frame, "issue": issue,
                "sources": sources}

    def _pipeline_code_source(self, pipeline_id: str, dataset_id: str, at: Optional[int]):
        """``(state, recipe, source args)`` like :meth:`_code_source`, for a project pipeline."""
        with self._lock:
            state = self._pipeline_state(pipeline_id, dataset_id, at)
            source = self._source_args(state["dataset"])
            recipe = core_adapter.recipe(state["frame"]).commented(state["steps"])
            if not self._is_sample(state["dataset"]) or not recipe.history:
                return state, recipe, source
            steps = state["steps"] if state["at"] is None else state["steps"][:state["at"]]
            inputs = self._full_inputs(state["dataset"], steps, state["sources"])
        with self._full_lock:
            run = self._pipeline_run
            if run is None or run["key"] != self._full_key(inputs):
                run = self._pipeline_run = self._process(inputs)[1]
        return dict(state, issue=run["issue"]), run["recipe"].commented(steps), source

    def _source_args(self, dataset: Dict[str, Any]) -> Tuple[str, Dict[str, Any], Optional[str]]:
        """Path, read options and file type of the dataset's source, as a generated script reads it."""
        source = self.manifest["sources"].get(dataset.get("source")) or {}
        path = ds.source_path(self.folder, source) if source else None
        return str(path) if path else "", source.get("read_options") or {}, source.get("file_type")

    def _pipeline_shown(self, state: Dict[str, Any]) -> Dict[str, Any]:
        steps = state["steps"]
        return {"pipeline_id": state["entry"]["id"], "dataset_id": state["dataset"]["id"], "at": state["at"],
                "steps": len(steps), "issue": state["issue"],
                "pipeline_steps": [{"function": step.get("function"), "kwargs": step.get("kwargs") or {},
                                    **({"comment": step["comment"]} if step.get("comment") else {})}
                                   for step in steps]}

    def pipeline_code(self, pipeline_id: str, dataset_id: str, language: str,
                      at: Optional[int] = None) -> Dict[str, Any]:
        """The script that applies the project pipeline (its first ``at`` steps, or all) to the dataset's source
        file, generated like a dataset's code (:meth:`generate_code`). ``spans`` index the pipeline's steps,
        ``pipeline_steps`` lists them (``function``, ``kwargs`` and ``comment``; a pipeline file holds only steps
        that run).
        Nothing is saved."""
        state, recipe, source = self._pipeline_code_source(pipeline_id, dataset_id, at)
        try:
            data = core_adapter.generate_code(recipe, language, *source)
        except CoreOperationError as exc:
            status = 400 if exc.code == "invalid_language" else 422
            raise ProjectError(exc.code, exc.message, status_code=status) from exc
        self._number_steps(data, state["steps"], state["at"])
        data.update(self._pipeline_shown(state))
        return data

    def pipeline_preview(self, pipeline_id: str, dataset_id: str, limit: int,
                         at: Optional[int] = None) -> Dict[str, Any]:
        """First rows, shape and columns of the pipeline (its first ``at`` steps, or all) applied to the
        dataset's source; nothing is saved."""
        with self._lock:
            state = self._pipeline_state(pipeline_id, dataset_id, at)
            data = core_adapter.preview(state["frame"], limit)
            data.update(self._pipeline_shown(state))
            del data["pipeline_steps"]
            return data

    def export_pipeline_notebook(self, pipeline_id: str, dataset_id: str, language: str, at: Optional[int],
                                 name: str, folder: Optional[str] = None, overwrite: bool = False) -> Dict[str, Any]:
        """:meth:`pipeline_code` as a Jupyter notebook ``<name>.ipynb`` (an export, like
        :meth:`export_notebook`: the project does not change)."""
        state, recipe, source = self._pipeline_code_source(pipeline_id, dataset_id, at)
        try:
            text = core_adapter.generate_notebook(recipe, language, *source, title=state["entry"].get("name"))
        except CoreOperationError as exc:
            status = 400 if exc.code in ("invalid_language", "notebook_unavailable") else 422
            raise ProjectError(exc.code, exc.message, status_code=status) from exc
        with self._lock:
            self._require()
            target = self._write_code_file(name, ".ipynb", text, folder, overwrite)
            return {"written": str(target)}

    def _write_code_file(self, name: str, extension: str, text: str, folder: Optional[str],
                         overwrite: bool) -> Path:
        """Write ``text`` to ``<name><extension>`` in ``folder`` or the project's scripts/ folder, through a
        temporary file (a failed write leaves no partial file). Code extensions are never those of the
        project's data files, so only an existing file of the same name is at stake (``overwrite``)."""
        stem = name.strip()
        if stem.lower().endswith(extension.lower()):
            stem = stem[: -len(extension)]
        stem = check_name(stem)
        if folder:
            target_dir = Path(folder).expanduser()
            if not target_dir.is_dir():
                raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
        else:
            target_dir = self.folder / "scripts"
            target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / f"{stem}{extension}"
        if target.exists() and not overwrite:
            raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
        try:
            before = trust.digest(target) if target.is_file() else None
        except OSError:
            before = None
        temporary = target_dir / f".{stem}.{mf.new_id('tmp')}{extension}"
        try:
            temporary.write_text(text, encoding="utf-8", newline="\n")
            temporary.replace(target)
        except OSError as exc:
            temporary.unlink(missing_ok=True)
            raise ProjectError("write_failed", f"Cannot write the file: {exc}", str(target)) from exc
        trust.carry(target, before, trust.digest(target))  # an edit made in the app keeps a script trusted
        return target

    def _script_entry(self, script_id: str) -> Dict[str, Any]:
        manifest = self._require()
        entry = next((item for item in manifest["scripts"] if item.get("id") == script_id), None)
        if entry is None:
            raise ProjectError("script_not_found", "The script is not in the project", status_code=404)
        return entry

    def save_script(self, name: str, language: str, code: str, dataset_id: Optional[str] = None,
                    folder: Optional[str] = None, overwrite: bool = False) -> Dict[str, Any]:
        """Write ``code`` as a script file named after ``name`` with the extension of ``language``.

        Without ``folder`` it goes to the project's scripts/ folder and is listed in the project (an entry with
        the same file is updated); with ``folder`` it is exported there (not listed). An existing file is
        replaced only with ``overwrite`` (script extensions are never those of the project's data files). The
        file is written to a temporary file first, so a failed write leaves no partial script."""
        with self._lock:
            manifest = self._require()
            extensions = core_adapter.CODE_LANGUAGES
            if language not in extensions:
                raise ProjectError("invalid_language", f"Unsupported language: {language}")
            if dataset_id is not None:
                ds.find(manifest, dataset_id)
            target = self._write_code_file(name, extensions[language], code, folder, overwrite)
            stem = target.stem
            if not folder:
                relative = f"scripts/{target.name}"
                entry = next((item for item in manifest["scripts"] if item.get("path") == relative), None)
                if entry is None:
                    entry = {"id": mf.new_id("sc"), "name": stem, "path": relative, "dataset": dataset_id}
                    manifest["scripts"].append(entry)
                elif dataset_id is not None:
                    entry["dataset"] = dataset_id
                entry.update({"language": language, "updated_at": mf.now_iso()})
                self.dirty = True
            state = self.state()
            state["written"] = str(target)
            return state

    def read_script(self, script_id: str) -> Dict[str, Any]:
        """A script of the project and its text."""
        with self._lock:
            entry = self._script_entry(script_id)
            file = self.folder / entry["path"]
            try:
                code = file.read_text(encoding="utf-8")
            except FileNotFoundError as exc:
                raise ProjectError("not_found", "The script file was not found", str(file), 404) from exc
            except (OSError, UnicodeDecodeError) as exc:
                raise ProjectError("read_failed", f"Cannot read the script: {exc}", str(file), 422) from exc
            return {"script": dict(entry), "code": code}

    def prepare_run(self, script_id: str, trust_sha256: Optional[str] = None) -> Dict[str, Path]:
        """Where and how a project script runs: ``{"path", "cwd", "log_dir"}`` (the project folder is the working
        folder; logs go to ``.databroom/logs/``).

        A script runs only when this computer trusts its current content. Without that, ``untrusted`` (409)
        gives the file's ``sha256``; sending it back as ``trust_sha256`` trusts that content (the user
        confirmed). A file changed since then is ``untrusted`` again, so the confirmation is about the code
        that runs."""
        with self._lock:
            entry = self._script_entry(script_id)
            file = self.folder / entry["path"]
            if not file.is_file():
                raise ProjectError("not_found", "The script file was not found", str(file), 404)
            script_runner.command_for(file)  # not_runnable / rscript_missing before asking for trust
            try:
                sha256 = trust.digest(file)
            except OSError as exc:
                raise ProjectError("read_failed", f"Cannot read the script: {exc}", str(file), 422) from exc
            if not trust.is_trusted(file, sha256):
                if trust_sha256 != sha256:
                    raise ProjectError("untrusted", "Confirm that you trust the script before running it", str(file),
                                       409, details={"sha256": sha256, "name": file.name})
                trust.trust(file, sha256)
            return {"path": file, "cwd": self.folder, "log_dir": self.folder / ".databroom" / "logs"}

    def remove_script(self, script_id: str) -> Dict[str, Any]:
        """Take a script out of the project's list. Its file stays in scripts/ (nothing is deleted)."""
        with self._lock:
            manifest = self._require()
            entry = self._script_entry(script_id)
            manifest["scripts"].remove(entry)
            self.dirty = True
            return self.state()

    # -- exporting data ---------------------------------------------------------------
    def _protected_files(self) -> List[Path]:
        """Files an export must never replace: the manifest and every source file, snapshot and workflow of the
        project, with the files they keep."""
        manifest = self._require()
        files = [self.folder / mf.MANIFEST_NAME]
        files.extend(ds.source_path(self.folder, source) for source in manifest["sources"].values())
        files.extend(self.folder / entry["path"] for entry in manifest["snapshots"] + manifest["workflows"])
        files.extend(frozen_files(self.folder))
        files.extend(published.managed_files(self.folder))
        return [real_path(file) for file in files]

    def export_dataset(self, dataset_id: str, folder: str, name: str, fmt: str, at: Optional[int] = None,
                       overwrite: bool = False) -> Dict[str, Any]:
        """Write the dataset's current state (or the state after ``at`` steps) to ``folder/name.<fmt>``, always
        with every row: a dataset that works on a sample is processed whole (the lock is not held meanwhile),
        and when a step fails there nothing is written.

        The file is not added to the project and the project is not marked as changed. An existing file is
        replaced only with ``overwrite``, and never when it is the manifest or a source file of the project.
        The data is written to a temporary file first, so a failed export leaves no partial file behind.
        """
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            target = self._export_target(folder, name, fmt, overwrite)
            frame = self._frame_at(dataset, at)
            data = self._shown(dataset, at)
            sampled = self._is_sample(dataset)
            if not sampled:
                data.update(self._write_export(frame, target))
        if sampled:
            del frame
            with self._full_lock:
                with self._lock:
                    self._require()
                    inputs = self._full_inputs(dataset, dataset["steps"] if at is None else dataset["steps"][:at])
                frame, run = self._process(inputs)
                if at is None:
                    self._remember_run(dataset_id, run)
                if run["issue"] is not None:
                    raise self._full_error(dataset, run["issue"])
                with self._lock:
                    self._require()
                    self._check_cancelled()
                    self._export_target(folder, name, fmt, overwrite)  # it may exist now
                data.update(self._write_export(frame, target))
        data.update({"format": fmt, "written": str(target), "sample": self._sample_now(dataset_id)})
        return data

    def _export_target(self, folder: str, name: str, fmt: str, overwrite: bool) -> Path:
        """The file an export writes, checked."""
        extension = core_adapter.EXPORT_FORMATS.get(fmt)
        if extension is None:
            raise ProjectError("invalid_format", f"Unsupported export format: {fmt}", status_code=422)
        target_dir = Path(folder or "").expanduser()
        if not folder or not target_dir.is_dir():
            raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
        clean = (name or "").strip()
        if clean.lower().endswith(extension):
            clean = clean[: -len(extension)]
        target = target_dir / f"{check_name(clean)}{extension}"
        if real_path(target) in self._protected_files():
            raise ProjectError("protected_file", "A project's source file or manifest cannot be replaced",
                               str(target), 409)
        if target.exists() and not overwrite:
            raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
        return target

    @staticmethod
    def _write_export(frame, target: Path) -> Dict[str, Any]:
        temporary = target.parent / f".{target.stem}.{mf.new_id('tmp')}{target.suffix}"
        try:
            written = core_adapter.export(frame, str(temporary))
            temporary.replace(target)
            return written
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(target), 422) from exc
        except OSError as exc:
            raise ProjectError("write_failed", f"Cannot write the file: {exc}", str(target)) from exc
        finally:
            temporary.unlink(missing_ok=True)

    def select_dataset(self, dataset_id: Optional[str]) -> Dict[str, Any]:
        """Remember the active dataset (UI state: does not mark the project as changed)."""
        with self._lock:
            manifest = self._require()
            if dataset_id is not None:
                ds.find(manifest, dataset_id)
            manifest["ui"]["active_dataset"] = dataset_id
            self._limit_memory()
            self._remember_ui()
            return self.state()

    def select_module(self, module_id: str, view: Optional[str] = None) -> Dict[str, Any]:
        """Remember the module last used with the project and, when given, its view (UI state: does not mark the
        project as changed).

        The ids belong to the frontend; an id the frontend does not know falls back to its default."""
        with self._lock:
            manifest = self._require()
            if not isinstance(module_id, str) or not MODULE_ID.fullmatch(module_id):
                raise ProjectError("invalid_module", "Invalid module id")
            if view is not None and not MODULE_ID.fullmatch(view):
                raise ProjectError("invalid_module", "Invalid view id")
            manifest["ui"]["active_module"] = module_id
            if view is not None:
                manifest["ui"]["active_view"] = view
            self._remember_ui()
            return self.state()

    def remove_dataset(self, dataset_id: str) -> Dict[str, Any]:
        """Remove a dataset from the project. Its file is not deleted, except that of one linked to a workflow, which
        goes when the project is closed and nothing saved names it."""
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            manifest["datasets"].remove(dataset)
            self._frames.pop(dataset_id, None)
            self._issues.pop(dataset_id, None)
            self._full_runs.pop(dataset_id, None)
            self._undo.pop(dataset_id, None)
            self._redo.pop(dataset_id, None)
            if self._view is not None and self._view[0] == dataset_id:
                self._view = None
            alias = dataset.get("source")
            if alias and not any(other.get("source") == alias for other in manifest["datasets"]):
                manifest["sources"].pop(alias, None)
            if manifest["ui"].get("active_dataset") == dataset_id:
                manifest["ui"]["active_dataset"] = manifest["datasets"][0]["id"] if manifest["datasets"] else None
            self._limit_memory()
            self.dirty = True
            return self.state()
