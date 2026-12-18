"""The project open in this app instance (one at a time) and its unsaved state."""

import copy
import json
import re
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from databroom_gui import __version__
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import recent
from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

TEMP_PREFIX = "databroom-session-"
MAX_UNDO = 200  # history changes kept per dataset to be undone (this app session only)
PREVIEW_SAMPLE_ROWS = 1000  # rows a disabled step is validated on when its parameters change
MAX_COPY_CELLS = 1_000_000  # cells one copy to the clipboard may hold
MAX_EDIT_CELLS = 10_000  # cells one edit, paste or clear may change (each one is stored in the project)
GRID_EDIT = "grid"  # ``source`` of edit_cells steps made in the table: consecutive ones are merged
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
        # dataset id -> Core frame of the current state (built on first use). When a step fails it holds the
        # last valid state (the state before that step) and the failing step is in _issues.
        self._frames: Dict[str, Any] = {}
        # dataset id -> the first failing step ({"index", "function", "message"}) or None; known once built
        self._issues: Dict[str, Optional[Dict[str, Any]]] = {}
        # Earlier step lists per dataset id, to undo / redo any history change (this app session only)
        self._undo: Dict[str, List[List[Dict[str, Any]]]] = {}
        self._redo: Dict[str, List[List[Dict[str, Any]]]] = {}
        # The one earlier state being viewed: (dataset id, steps it was built from) -> frame
        self._view: Optional[Tuple[str, str, Any]] = None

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
                "undo": {dataset_id: len(lists) for dataset_id, lists in self._undo.items() if lists},
                "redo": {dataset_id: len(lists) for dataset_id, lists in self._redo.items() if lists},
                "issues": dict(self._issues),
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
        self._issues = {}
        self._undo = {}
        self._redo = {}
        self._view = None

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

    def preview_import(self, path: str, sep: Optional[str] = None, sheet: Optional[str] = None,
                       encoding: Optional[str] = None, limit: int = 50) -> Dict[str, Any]:
        """The first ``limit`` rows of a file read with the given options; nothing is added or kept."""
        file, file_type = self._importable(path)
        options = ds.read_options(file_type, sep, sheet, encoding)
        try:
            data = core_adapter.preview_file(str(file), file_type, options, limit)
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(file), 422) from exc
        data["path"] = str(file)
        return data

    def import_dataset(self, path: str, copy: bool = False, name: Optional[str] = None,
                       sep: Optional[str] = None, sheet: Optional[str] = None,
                       encoding: Optional[str] = None) -> Dict[str, Any]:
        """Add a file as a new dataset (linked by default) and make it the active one."""
        with self._lock:
            manifest = self._require()
            file, file_type = self._importable(path)
            options = ds.read_options(file_type, sep, sheet, encoding)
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
        """The current state (the last valid one when a step fails), built from the source on first use."""
        frame = self._frames.get(dataset["id"])
        if frame is None:
            frame, issue = self._build(dataset, None)
            self._frames[dataset["id"]] = frame
            self._issues[dataset["id"]] = issue
        return frame

    @staticmethod
    def _signature(steps: List[Dict[str, Any]], at: int) -> str:
        """Identity of the state after ``steps[:at]``: what each step runs, not its id."""
        return json.dumps([[step.get("function"), step.get("args") or [], step.get("kwargs") or {},
                            step.get("enabled", True) is not False] for step in steps[:at]],
                          sort_keys=True, default=str)

    def _frame_at(self, dataset: Dict[str, Any], at: Optional[int]):
        """The state after the first ``at`` steps (``None`` or ``at`` >= the step count: the current state).

        Only one earlier state is kept in memory: viewing another one rebuilds it from the source.
        When a step before ``at`` fails, it is the state before that step."""
        if at is None or at >= len(dataset["steps"]):
            return self._frame(dataset)
        signature = self._signature(dataset["steps"], at)
        if self._view is not None and self._view[0] == dataset["id"] and self._view[1] == signature:
            return self._view[2]
        self._view = None  # release the previous one before building the next
        frame, issue = self._build(dataset, at)
        if issue is not None:  # the same steps fail in the full history: report it
            self._issues[dataset["id"]] = issue
        self._view = (dataset["id"], signature, frame)
        return frame

    def _build(self, dataset: Dict[str, Any], until: Optional[int], steps: Optional[List[Dict[str, Any]]] = None):
        """``(frame, issue)``: the state after ``steps[:until]`` (the dataset's steps by default) read from the
        source; when a step fails, the state before it and that step as the issue."""
        source = self.manifest["sources"].get(dataset.get("source"))
        if source is None:
            raise ProjectError("source_missing", "The dataset has no source file", status_code=409)
        path = ds.source_path(self.folder, source)
        if not path.is_file():
            raise ProjectError("source_missing", "The source file was not found", str(path), 409)
        file_type = source.get("file_type") or core_adapter.file_type_of(str(path))
        try:
            return core_adapter.replay(str(path), file_type, source.get("read_options") or {},
                                       dataset["steps"] if steps is None else steps, self._engine(), until)
        except CoreOperationError as exc:
            raise ProjectError(exc.code, exc.message, str(path), 422) from exc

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

    def _state_before(self, dataset: Dict[str, Any], steps: List[Dict[str, Any]], index: int):
        """Take the dataset's frame out of the cache and bring it to the state after ``steps[:index]``
        (``steps`` = what it was built from) with Core's history; rebuild from the source if it cannot.

        Returns ``(frame, issue)``: ``issue`` is set when a step before ``index`` fails (``frame`` then holds
        the state before that step)."""
        dataset_id = dataset["id"]
        frame = self._frames.pop(dataset_id, None)
        issue = self._issues.pop(dataset_id, None)
        if frame is not None and issue is not None and issue["index"] < index:
            return frame, issue  # nothing before the failing step changes
        if frame is not None and core_adapter.rewind(frame, steps, index):
            return frame, None
        if self._view is not None and self._view[0] == dataset_id and self._view[1] == self._signature(steps, index):
            frame, self._view = self._view[2], None
            return frame, None
        return self._build(dataset, index, steps)

    def _commit(self, dataset: Dict[str, Any], new_steps: List[Dict[str, Any]], frame, issue,
                remember: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        """Make ``new_steps`` the dataset's history with ``frame`` / ``issue`` as its current state.
        ``remember`` (the previous steps) is pushed to be undone, and a new change drops what was undone."""
        dataset_id = dataset["id"]
        if remember is not None:
            stack = self._undo.setdefault(dataset_id, [])
            stack.append(remember)
            del stack[:-MAX_UNDO]
            self._redo.pop(dataset_id, None)
        dataset["steps"] = new_steps
        self._frames[dataset_id] = frame
        self._issues[dataset_id] = issue
        self.dirty = True
        return self.state()

    def _change(self, dataset: Dict[str, Any], new_steps: List[Dict[str, Any]], first: int,
                remember: bool = True) -> Dict[str, Any]:
        """Replace the history by ``new_steps`` (same as the current one before ``first``) and run them from
        the state after ``steps[:first]``. A step that fails is kept and reported as the dataset's issue."""
        old = dataset["steps"]
        self._frame(dataset)  # the current state exists, to be brought back to ``first``
        frame, issue = self._state_before(dataset, old, first)
        if issue is None:
            issue = core_adapter.resume(frame, new_steps, first)
        return self._commit(dataset, new_steps, frame, issue, copy.deepcopy(old) if remember else None)

    def _run_new_step(self, dataset: Dict[str, Any], index: int, function: str, args: List[Any],
                      kwargs: Dict[str, Any], enabled: bool = True):
        """Run a new or edited step on the state before position ``index`` and return ``(frame, step)``:
        ``frame`` holds the state after it and ``step`` is the step as Core recorded it.

        The step is validated on the full data (on a sample when it is disabled). When it fails nothing
        changes: the current state is put back and the error is raised."""
        old = dataset["steps"]
        self._frame(dataset)
        frame, issue = self._state_before(dataset, old, index)
        try:
            if issue is not None:  # cannot happen after _guard_issue; kept as a safety net
                raise ProjectError("step_failing", issue["message"], status_code=409)
            if enabled:
                step = core_adapter.apply_step(frame, function, args, kwargs)
            else:
                step = core_adapter.preview_step(frame, function, args, kwargs, PREVIEW_SAMPLE_ROWS, 0)["step"]
        except (CoreOperationError, ProjectError) as exc:
            # put the current state back: the frame is at ``index`` (or after a partly run step)
            self._frames.pop(dataset["id"], None)
            if issue is None and core_adapter.rewind(frame, old, index):
                self._frames[dataset["id"]] = frame
                self._issues[dataset["id"]] = core_adapter.resume(frame, old, index)
            if isinstance(exc, ProjectError):
                raise
            raise ProjectError(exc.code, exc.message, status_code=422) from exc
        return frame, step

    def preview(self, dataset_id: str, limit: int, at: Optional[int] = None) -> Dict[str, Any]:
        """First rows, shape and columns of the current state, or of the state after ``at`` steps."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            data = core_adapter.preview(self._frame_at(dataset, at), limit)
            data.update(self._shown(dataset, at))
            data["issue"] = self._issues.get(dataset_id)  # a failing step: the data is the state before it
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
        replaced = {**ds.new_step(step), "id": last["id"], "source": GRID_EDIT}
        return self._commit(dataset, copy.deepcopy(steps[:index]) + [replaced], frame, None, copy.deepcopy(steps))

    def preview_step(self, dataset_id: str, function: str, args: List[Any], kwargs: Dict[str, Any],
                     sample_rows: int, shown_rows: int, at: Optional[int] = None,
                     mode: str = "append") -> Dict[str, Any]:
        """Effect of one operation on the first rows of a state of the dataset (nothing changes).

        ``mode`` ``append`` (default): a new last step, on the current state. ``edit``: new parameters for
        the step at index ``at``, on the state before it. ``insert``: a new step at index ``at``, on the
        state after ``steps[:at]``. For ``edit`` and ``insert`` the answer also has ``later``: how the steps
        from ``at`` on behave with the change, on the same sample (Core ``check_steps``)."""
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
            try:
                data = core_adapter.preview_step(frame, function, args, kwargs, sample_rows, shown_rows)
                if mode != "append":
                    step = dict(data["step"])
                    if mode == "edit":
                        step["enabled"] = steps[at].get("enabled", True)
                        changed, _ = core_adapter.edit_history("replace_step", steps, at, step)
                    else:
                        changed, _ = core_adapter.edit_history("insert_step", steps, at, step)
                    data["later"] = core_adapter.check_steps(frame, changed, at, sample_rows)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, status_code=422) from exc
            data["dataset_id"] = dataset_id
            data["at"] = None if mode == "append" else at
            data["mode"] = mode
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
            if index is None or index == len(steps):
                self._guard_issue(dataset)
                try:
                    step = core_adapter.apply_step(frame, function, args, kwargs)
                except CoreOperationError as exc:
                    raise ProjectError(exc.code, exc.message, status_code=422) from exc
                new_steps = copy.deepcopy(steps) + [ds.new_step(step)]
                return self._commit(dataset, new_steps, frame, None, copy.deepcopy(steps))
            if not 0 <= index < len(steps):
                raise ProjectError("invalid_request", "Give a valid step position", status_code=422)
            self._guard_issue(dataset, index)
            frame, step = self._run_new_step(dataset, index, function, args, kwargs)
            if replace:
                kept, _ = core_adapter.edit_history("truncate", steps, index)
                return self._commit(dataset, kept + [ds.new_step(step)], frame, None, copy.deepcopy(steps))
            new_steps, _ = core_adapter.edit_history("insert_step", steps, index, ds.new_step(step))
            issue = core_adapter.resume(frame, new_steps, index + 1)
            return self._commit(dataset, new_steps, frame, issue, copy.deepcopy(steps))

    def branch_dataset(self, dataset_id: str, at: int, name: Optional[str] = None, function: Optional[str] = None,
                       args: Optional[List[Any]] = None, kwargs: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """A new, independent dataset from the state after ``at`` steps (decision D3): the same source and a
        copy of ``steps[:at]`` (new step ids), plus one new step when ``function`` is given. It is built from
        the source and placed after the original, which does not change; it becomes the active dataset. When
        the new step fails nothing is added. Creating it is not undone with undo (remove the dataset)."""
        with self._lock:
            manifest = self._require()
            dataset = ds.find(manifest, dataset_id)
            steps = dataset["steps"]
            if not 0 <= at <= len(steps):
                raise ProjectError("invalid_request", "Give a valid step position", status_code=422)
            self._frame(dataset)
            self._guard_issue(dataset, at)
            new_steps = [dict(copy.deepcopy(step), id=mf.new_id("st")) for step in steps[:at]]
            frame, issue = self._build(dataset, None, new_steps)
            if issue is not None:  # the same steps run in the original: only if the source changed meanwhile
                raise ProjectError("step_failing", issue["message"], status_code=409)
            if function is not None:
                try:
                    step = core_adapter.apply_step(frame, function, args or [], kwargs or {})
                except CoreOperationError as exc:
                    raise ProjectError(exc.code, exc.message, status_code=422) from exc
                new_steps.append(ds.new_step(step))
            branch = ds.new_dataset(ds.unique_name(manifest, name or f"{dataset['name']} - step {at}"),
                                    dataset["source"])
            branch["steps"] = new_steps
            manifest["datasets"].insert(manifest["datasets"].index(dataset) + 1, branch)
            manifest["ui"]["active_dataset"] = branch["id"]
            self._frames[branch["id"]] = frame
            self._issues[branch["id"]] = None
            self.dirty = True
            state = self.state()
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
            frame, step = self._run_new_step(dataset, index, function, args, kwargs, enabled)
            new_steps, first = core_adapter.edit_history("replace_step", steps, index, step)
            issue = core_adapter.resume(frame, new_steps, index + 1)
            if first == len(new_steps):  # same parameters: nothing to undo
                return self._commit(dataset, new_steps, frame, issue)
            return self._commit(dataset, new_steps, frame, issue, copy.deepcopy(steps))

    def set_step_enabled(self, dataset_id: str, step_id: str, enabled: bool) -> Dict[str, Any]:
        """Enable or disable a step: a disabled step is kept in the history but not run."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            index = self._index(dataset, step_id)
            new_steps, first = core_adapter.edit_history("set_enabled", dataset["steps"], index, enabled)
            if first == len(new_steps):
                return self.state()
            return self._change(dataset, new_steps, first)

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
            document = core_adapter.pipeline_document(dataset["steps"])
            try:
                target.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot write the pipeline: {exc}", str(target)) from exc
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
                steps = core_adapter.read_pipeline(str(file))
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
            if not steps:
                raise ProjectError("no_steps", "The pipeline has no steps", str(file), 409)
            frame = self._frame(dataset)
            self._guard_issue(dataset)
            try:
                recorded = core_adapter.run_pipeline(frame, steps)
            except CoreOperationError as exc:
                self._frames.pop(dataset_id, None)  # partly changed: rebuilt from the recorded steps
                raise ProjectError(exc.code, exc.message, str(file), 422) from exc
            previous = copy.deepcopy(dataset["steps"])
            new_steps = previous + [ds.new_step(step) for step in recorded]
            return self._commit(dataset, new_steps, frame, None, copy.deepcopy(previous))

    # -- exporting data ---------------------------------------------------------------
    def _protected_files(self) -> List[Path]:
        """Files an export must never replace: the manifest and every source file of the project."""
        manifest = self._require()
        files = [self.folder / mf.MANIFEST_NAME]
        files.extend(ds.source_path(self.folder, source) for source in manifest["sources"].values())
        return [file.resolve() for file in files]

    def export_dataset(self, dataset_id: str, folder: str, name: str, fmt: str, at: Optional[int] = None,
                       overwrite: bool = False) -> Dict[str, Any]:
        """Write the dataset's current state (or the state after ``at`` steps) to ``folder/name.<fmt>``.

        The file is not added to the project and the project is not marked as changed. An existing file is
        replaced only with ``overwrite``, and never when it is the manifest or a source file of the project.
        The data is written to a temporary file first, so a failed export leaves no partial file behind.
        """
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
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
            if target.resolve() in self._protected_files():
                raise ProjectError("protected_file", "A project's source file or manifest cannot be replaced",
                                   str(target), 409)
            if target.exists() and not overwrite:
                raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
            frame = self._frame_at(dataset, at)
            temporary = target_dir / f".{target.stem}.{mf.new_id('tmp')}{extension}"
            try:
                written = core_adapter.export(frame, str(temporary))
                temporary.replace(target)
            except CoreOperationError as exc:
                raise ProjectError(exc.code, exc.message, str(target), 422) from exc
            except OSError as exc:
                raise ProjectError("write_failed", f"Cannot write the file: {exc}", str(target)) from exc
            finally:
                temporary.unlink(missing_ok=True)
            data = self._shown(dataset, at)
            data.update(written)
            data.update({"format": fmt, "written": str(target)})
            return data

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
            self._issues.pop(dataset_id, None)
            self._undo.pop(dataset_id, None)
            self._redo.pop(dataset_id, None)
            if self._view is not None and self._view[0] == dataset_id:
                self._view = None
            alias = dataset.get("source")
            if alias and not any(other.get("source") == alias for other in manifest["datasets"]):
                manifest["sources"].pop(alias, None)
            if manifest["ui"].get("active_dataset") == dataset_id:
                manifest["ui"]["active_dataset"] = manifest["datasets"][0]["id"] if manifest["datasets"] else None
            self.dirty = True
            return self.state()
