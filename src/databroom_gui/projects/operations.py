"""The user's own operations: Python functions (``.py``) and macros (``.json``), one file each, in two places.

- The project's ``operations/`` folder, listed in the manifest. They travel with the project.
- The personal library, the ``operations/`` folder of the app on this computer. Using one copies it to the project.

A step carries the code or the macro it ran, so changing a file never changes a result: the steps that use another
version are reported and the user decides which ones to update. Reading a file never runs it (see
``core_adapter.read_function``); running a function needs this computer to trust its exact content
(:mod:`databroom_gui.projects.trust`). What is written in the app's editor is the user's; a function that arrives in a
project, a pipeline or a file is confirmed first. A macro only has operations of Core, so there is nothing to confirm.

In one place, a function and a macro cannot have the same name.

:class:`OperationsMixin` is the part of ``ProjectSession`` that works with them."""

import copy
import json
import os
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from databroom_gui.config import config_dir
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import trust
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.function_runner import functions

FOLDER = "operations"
FUNCTION, MACRO = "function", "macro"
EXTENSIONS = {FUNCTION: ".py", MACRO: ".json"}
PROJECT, LIBRARY = "project", "library"
TRY_ROWS = 1000  # leading rows a function is tried on
TRY_SHOWN = 100  # rows of the result sent to the interface
MAX_FILE_BYTES = 2_000_000


def library_folder() -> Path:
    return config_dir() / FOLDER


def project_error(exc: CoreOperationError, path: Optional[str] = None, status: int = 422) -> ProjectError:
    """Core's failure for the interface. Code to confirm and stopped runs are not invalid requests."""
    conflict = exc.code == core_adapter.UNTRUSTED or exc.code in core_adapter.STOPPED
    return ProjectError(exc.code, exc.message, path, 409 if conflict else status, exc.details)


def untrusted(found: List[Dict[str, Any]]) -> ProjectError:
    """Code this computer has not confirmed: the interface shows it and asks."""
    return ProjectError(core_adapter.UNTRUSTED, "Review the code before running it", status_code=409,
                        details={"functions": [{key: item[key] for key in ("name", "source", "sha256")}
                                               for item in found]})


def read_text(file: Path) -> str:
    """The text of an operation's file (``not_found`` / ``read_failed``)."""
    try:
        if file.stat().st_size > MAX_FILE_BYTES:
            raise ProjectError("read_failed", "The file is too large to be an operation", str(file), 422)
        return file.read_text(encoding="utf-8-sig")
    except FileNotFoundError as exc:
        raise ProjectError("not_found", "The file was not found", str(file), 404) from exc
    except (OSError, UnicodeDecodeError) as exc:
        raise ProjectError("read_failed", f"Cannot read the file: {exc}", str(file), 422) from exc


def write_text(file: Path, text: str) -> None:
    temporary = file.with_name(f".{file.stem}.{mf.new_id('tmp')}")
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        temporary.write_text(text, encoding="utf-8", newline="\n")
        os.replace(temporary, file)
    except OSError as exc:
        temporary.unlink(missing_ok=True)
        raise ProjectError("write_failed", f"Cannot write the file: {exc}", str(file)) from exc


def kind_of(file: Path) -> Optional[str]:
    """What an operation's file has, by its extension."""
    return next((kind for kind, extension in EXTENSIONS.items() if extension == file.suffix.lower()), None)


def read_macro_text(text: str) -> Dict[str, Any]:
    try:
        document = json.loads(text)
    except ValueError as exc:
        raise CoreOperationError("invalid_macro", f"it is not a JSON document: {exc}") from exc
    return core_adapter.read_macro(document)


def macro_name(title: str) -> str:
    """The name of a macro (letters, digits and ``_``) from its title."""
    plain = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii").lower()
    name = re.sub("[^a-z0-9]+", "_", plain)[:60].strip("_")
    try:
        check_name(name)
    except ProjectError:  # nothing left, or a name that Windows does not allow
        return f"macro_{name}".strip("_")
    return f"macro_{name}" if name[0].isdigit() else name


def describe(file: Path, scope: str, name: str) -> Dict[str, Any]:
    """An operation as the interface lists it: what its function or its macro says, where it is and whether it can run
    here. When its file cannot be used ``error`` says why and only the name is known."""
    kind = kind_of(file) or FUNCTION
    item: Dict[str, Any] = {"type": kind, "scope": scope, "name": name, "title": name, "path": str(file),
                            "updated_at": None, "source": None, "sha256": None, "trusted": kind == MACRO,
                            "error": None}
    try:
        text = read_text(file)
        item["updated_at"] = datetime.fromtimestamp(file.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")
        if kind == MACRO:
            item.update(read_macro_text(text))
        else:
            item["source"], item["sha256"] = text, core_adapter.function_digest(text)
            item.update(core_adapter.read_function(text))
            item["trusted"] = trust.is_function_trusted(item["sha256"])
    except (ProjectError, CoreOperationError) as exc:
        item["error"] = {"code": exc.code, "message": exc.message, "line": (exc.details or {}).get("line")}
    return item


class OperationsMixin:
    # -- the lists ---------------------------------------------------------------------------------
    def _operations(self, scope: str) -> List[Dict[str, Any]]:
        if scope == LIBRARY:
            files = [file for file in library_folder().glob("*") if kind_of(file) is not None and file.is_file()]
            return [describe(file, scope, file.stem) for file in sorted(files, key=lambda file: file.name.lower())]
        items = []
        for entry in self.manifest["operations"] if self.manifest is not None else []:
            if entry.get("kind", FUNCTION) != kind_of(Path(entry["path"])):
                continue  # of a newer version of the app
            file = self.folder / FOLDER / Path(entry["path"]).name  # never a file from outside the folder
            items.append(dict(describe(file, scope, str(entry.get("name") or file.stem)), id=entry.get("id")))
        return items

    def _operation(self, name: str, scope: str, kind: Optional[str] = None) -> Optional[Dict[str, Any]]:
        return next((item for item in self._operations(scope)
                     if item["name"] == name and kind in (None, item["type"])), None)

    def _usable(self, name: str, scope: str, kind: Optional[str] = None) -> Dict[str, Any]:
        item = self._operation(name, scope, kind)
        if item is None:
            raise ProjectError("operation_not_found", f"There is no operation '{name}'", status_code=404)
        if item["error"] is not None:
            raise ProjectError(item["error"]["code"], item["error"]["message"], item["path"], 422,
                               {"line": item["error"]["line"]})
        return item

    def own_operations(self) -> Dict[str, Any]:
        """The operations of the project and of the library, and the steps that use one: ``steps`` gives, per step
        id, the ``title`` of its version, whether it is ``trusted`` here and whether the project has another one
        (``outdated``)."""
        with self._lock:
            project, library = self._operations(PROJECT), self._operations(LIBRARY)
            current = {(item["type"], item["name"]): item for item in project if item["error"] is None}
            saved = {(item["type"], item["name"]): item for item in library if item["error"] is None}
            for item in project:
                other = saved.get((item["type"], item["name"]))
                item["library"] = None if other is None or item["error"] is not None else \
                    "same" if other["sha256"] == item["sha256"] else "different"
            steps: Dict[str, Dict[str, Any]] = {}
            for dataset in (self.manifest or {}).get("datasets", []):
                for kind, found in self._used(dataset["steps"]):
                    now = current.get((kind, found["name"]))
                    info = {"type": kind, "name": found["name"], "title": found["title"], "sha256": found["sha256"],
                            "trusted": kind == MACRO or trust.is_function_trusted(found["sha256"]),
                            "outdated": now is not None and now["sha256"] != found["sha256"]}
                    steps.update({dataset["steps"][index]["id"]: info for index in found["steps"]})
            return {"project": project, "library": library, "steps": steps}

    @staticmethod
    def _used(steps: List[Dict[str, Any]]) -> List[Tuple[str, Dict[str, Any]]]:
        """The versions of the user's operations that ``steps`` carry: ``(kind, {"name", "title", "sha256",
        "steps"})`` (positions)."""
        used = [(MACRO, macro) for macro in core_adapter.own_macros(steps)]
        for code in core_adapter.own_functions(steps):
            try:
                title = core_adapter.read_function(code["source"])["title"]
            except CoreOperationError:
                title = code["name"]
            used.append((FUNCTION, dict(code, title=title)))
        return used

    # -- files -------------------------------------------------------------------------------------
    def _write_operation(self, item: Dict[str, Any], scope: str, base: Optional[str], overwrite: bool) -> str:
        """Write an operation in the project or the library. A file that has another one is only replaced when it is
        the version that was being edited (``base``, its SHA-256) or with ``overwrite``."""
        if scope == PROJECT:
            self._require()
        kind = MACRO if "definition" in item else FUNCTION
        folder = self.folder / FOLDER if scope == PROJECT else library_folder()
        file = folder / f"{check_name(item['name'])}{EXTENSIONS[kind]}"
        other = self._operation(item["name"], scope)
        if other is not None and other["type"] != kind:
            raise ProjectError("name_taken", f"There is a {other['type']} with the name '{item['name']}'",
                               other["path"], 409, {"name": item["name"], "type": other["type"]})
        if file.exists() and not overwrite:
            there = describe(file, scope, item["name"])
            if there["sha256"] not in (item["sha256"], base) or there["name"] != item["name"]:
                raise ProjectError("file_exists", "There is another operation with that name", str(file), 409)
        if scope == PROJECT and other is not None and other.get("id"):
            self._keep_version(other["id"], self._operation_content(dict(item, type=kind)))
        write_text(file, item["source"] if kind == FUNCTION else
                   json.dumps(item["definition"], ensure_ascii=False, indent=2) + "\n")
        if scope == PROJECT:
            relative = f"{FOLDER}/{file.name}"
            entries = self.manifest["operations"]
            entry = next((entry for entry in entries if entry["path"].lower() == relative.lower()), None)
            if entry is None:
                entry = {"id": mf.new_id("op")}
                entries.append(entry)
            entry.update({"name": item["name"], "kind": kind, "path": relative, "updated_at": mf.now_iso()})
            self.dirty = True
        return str(file)

    @staticmethod
    def _read(source: str, path: Optional[str] = None) -> Dict[str, Any]:
        try:
            return core_adapter.read_function(source)
        except CoreOperationError as exc:
            raise project_error(exc, path) from exc

    def save_operation(self, source: str, scope: str = PROJECT, base: Optional[str] = None,
                       overwrite: bool = False) -> Dict[str, Any]:
        """Save what was written in the app's editor. ``base``: SHA-256 of the version it was opened from (``None``:
        a new function). It is trusted unless it comes from code that was not confirmed."""
        with self._lock:
            item = self._read(source)
            written = self._write_operation(item, scope, base, overwrite)
            if base is None or trust.is_function_trusted(base):
                trust.trust_functions([item["sha256"]])
            return {"name": item["name"], "written": written, **self.own_operations()}

    def import_operation(self, path: str, scope: str = PROJECT, overwrite: bool = False) -> Dict[str, Any]:
        """Copy a file with a function (``.py``) or a macro (``.json``). A function is not trusted: the user confirms
        its code before it runs."""
        with self._lock:
            file = Path(path or "").expanduser()
            kind = kind_of(file)
            if kind is None:
                raise ProjectError("unsupported_file", "Choose a .py or .json file", str(file))
            text = read_text(file)
            try:
                item = read_macro_text(text) if kind == MACRO else core_adapter.read_function(text)
            except CoreOperationError as exc:
                raise project_error(exc, str(file)) from exc
            written = self._write_operation(item, scope, None, overwrite)
            return {"name": item["name"], "written": written, **self.own_operations()}

    def copy_operation(self, name: str, to: str, overwrite: bool = False, kind: Optional[str] = None) -> Dict[str, Any]:
        """Copy an operation of the project to the library, or the other way round."""
        with self._lock:
            item = self._usable(name, LIBRARY if to == PROJECT else PROJECT, kind)
            written = self._write_operation(item, to, None, overwrite)
            return {"name": name, "written": written, **self.own_operations()}

    def remove_operation(self, name: str, scope: str, kind: Optional[str] = None) -> Dict[str, Any]:
        """Take an operation out. The project's file stays in ``operations/`` (only the list changes) and its
        steps keep working; the library's file is deleted."""
        with self._lock:
            item = self._operation(name, scope, kind)
            if item is None:
                raise ProjectError("operation_not_found", f"There is no operation '{name}'", status_code=404)
            if scope == LIBRARY:
                try:
                    Path(item["path"]).unlink(missing_ok=True)
                except OSError as exc:
                    raise ProjectError("write_failed", f"Cannot delete the file: {exc}", item["path"]) from exc
            else:
                if item.get("id"):
                    self._keep_version(item["id"])  # the workflows that follow it can be left at it
                self.manifest["operations"] = [entry for entry in self.manifest["operations"]
                                               if entry.get("id") != item["id"]]
                self.dirty = True
            return self.own_operations()

    # -- macros --------------------------------------------------------------------------------------
    def draft_macro(self, dataset_id: str, step_ids: Optional[List[str]] = None) -> Dict[str, Any]:
        """What a macro made of some steps of a dataset can ask for (``None``: all the enabled ones that can be part
        of one): ``core_adapter.macro_draft`` plus the ``step_ids``, the ``columns`` there are before the first one
        (``None``: not known) and why the other steps of the dataset cannot be in a macro (``problems``)."""
        with self._lock:
            dataset = ds.find(self._require(), dataset_id)
            steps = dataset["steps"]
            problems = {step["id"]: problem for step, problem in zip(steps, core_adapter.macro_problems(steps))
                        if problem is not None}
            chosen = [index for index, step in enumerate(steps) if step["id"] not in problems
                      and (step["id"] in step_ids if step_ids is not None else step.get("enabled", True) is not False)]
            columns = None
            if chosen:
                try:
                    columns = core_adapter.column_names(self._frame_at(dataset, chosen[0]))
                except (ProjectError, CoreOperationError):
                    pass  # its source is missing: the steps are still known
            draft = core_adapter.macro_draft([steps[index] for index in chosen], None, columns)
            return {**draft, "step_ids": [steps[index]["id"] for index in chosen], "problems": problems,
                    "columns": columns}

    def save_macro(self, title: str, description: str, steps: List[Dict[str, Any]], fields: List[Dict[str, Any]],
                   scope: str = PROJECT, name: Optional[str] = None, base: Optional[str] = None,
                   overwrite: bool = False) -> Dict[str, Any]:
        """Save a macro made from a draft (see ``core_adapter.build_macro``). ``name``: the one being edited, opened
        from the version ``base`` (its SHA-256); ``None``: a new one, whose name comes from its title."""
        with self._lock:
            if not title.strip():
                raise ProjectError("invalid_name", "The macro needs a name", status_code=422)
            try:
                item = core_adapter.build_macro(name or macro_name(title), title, description, steps, fields)
            except CoreOperationError as exc:
                raise project_error(exc) from exc
            written = self._write_operation(item, scope, base, overwrite)
            return {"name": item["name"], "written": written, **self.own_operations()}

    # -- confirming and running ----------------------------------------------------------------------
    def trust_functions(self, codes: List[str]) -> Optional[Dict[str, Any]]:
        """The user reviewed this code (by its SHA-256): it can run on this computer. The datasets that were
        waiting for it run again."""
        with self._lock:
            trust.trust_functions(codes)
            for dataset_id, issue in list(self._issues.items()):
                if issue is not None and issue.get("code") == core_adapter.UNTRUSTED:
                    self._forget_state(dataset_id)
            self._pipeline_view = None
            return self.state()

    def retry(self, dataset_id: str) -> Dict[str, Any]:
        """Run again the steps of a dataset that were stopped (a function cancelled or out of time)."""
        with self._lock:
            ds.find(self._require(), dataset_id)
            if self._issues.get(dataset_id) is not None:
                self._forget_state(dataset_id)
            return self.state()

    def _forget_state(self, dataset_id: str) -> None:
        """Its current state is built again when it is needed."""
        self._frames.pop(dataset_id, None)
        self._issues.pop(dataset_id, None)
        if self._view is not None and self._view[0] == dataset_id:
            self._view = None

    def try_function(self, source: str, params: Dict[str, Any], dataset_id: str,
                     base: Optional[str] = None) -> Dict[str, Any]:
        """Run the function being written on the first rows of a dataset; nothing changes. The project does not
        wait for it. ``base`` as in :meth:`save_operation`."""
        item = self._read(source)
        if not trust.is_function_trusted(item["sha256"]):
            if base is not None and not trust.is_function_trusted(base):
                raise untrusted([item])
            trust.trust_functions([item["sha256"]])
        functions.warm()
        with self._lock:
            table, total = core_adapter.first_rows(self._frame(ds.find(self._require(), dataset_id)), TRY_ROWS)
        data = core_adapter.try_function(table, total, item["source"], params, TRY_SHOWN)
        data["dataset_id"] = dataset_id
        return data

    def _with_code(self, function: Optional[str],
                   kwargs: Dict[str, Any]) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
        """``(kwargs, from_library)``: a step that only names a function or a macro gets its code or its document from
        the project or from the library (``from_library`` is then the operation, to be copied to the project once it
        runs)."""
        if function == core_adapter.OWN_FUNCTION and not isinstance(kwargs.get("source"), str):
            kind = FUNCTION
        elif function == core_adapter.MACRO and "definition" not in kwargs:
            kind = MACRO
        else:
            return kwargs, None
        name = str(kwargs.get("name") or "")
        scope = PROJECT if self._operation(name, PROJECT, kind) is not None else LIBRARY
        item = self._usable(name, scope, kind)
        filled = dict(kwargs, source=item["source"]) if kind == FUNCTION else \
            {"definition": item["definition"], "params": kwargs.get("params") or {}}
        return filled, item if scope == LIBRARY else None

    def _adopt(self, item: Optional[Dict[str, Any]], state: Dict[str, Any]) -> Dict[str, Any]:
        """Copy to the project an operation of the library that was just used (``state``: of the project)."""
        if item is None:
            return state
        try:
            self._write_operation(item, PROJECT, None, False)
        except ProjectError:
            return state  # the step has what it needs
        return {**state, **self.state()}

    def update_steps(self, name: str, targets: List[Dict[str, str]]) -> Dict[str, Any]:
        """Give steps (``[{"dataset_id", "step_id"}]``) the project's version of the operation ``name``: one change
        per dataset, which can be undone. A dataset where an updated step fails does not change and is listed in
        ``failed`` (``{"dataset_id", "name", "code", "message", "details"}``)."""
        with self._lock:
            item = self._usable(name, PROJECT)
            if not item["trusted"]:
                raise untrusted([item])
            wanted: Dict[str, set] = {}
            for target in targets:
                wanted.setdefault(target["dataset_id"], set()).add(target["step_id"])
            updated: List[str] = []
            failed = []
            for dataset_id, step_ids in wanted.items():
                dataset = ds.find(self._require(), dataset_id)
                try:
                    updated.extend(self._update_dataset(dataset, item, step_ids))
                except (ProjectError, CoreOperationError) as exc:
                    failed.append({"dataset_id": dataset_id, "name": dataset["name"], "code": exc.code,
                                   "message": exc.message, "details": exc.details})
                    if exc.code == "function_cancelled":
                        break
            return dict(self.state(), updated=updated, failed=failed)

    def _update_dataset(self, dataset: Dict[str, Any], item: Dict[str, Any], step_ids: set) -> List[str]:
        steps = copy.deepcopy(dataset["steps"])
        macro = item["type"] == MACRO
        changed = sorted(index for found in (core_adapter.own_macros if macro else core_adapter.own_functions)(steps)
                         if found["name"] == item["name"] for index in found["steps"] if steps[index]["id"] in step_ids)
        if not changed:
            return []
        for index in changed:
            kwargs = steps[index]["kwargs"]
            steps[index]["kwargs"] = core_adapter.updated_macro(kwargs, item["definition"]) if macro else \
                core_adapter.updated_function(kwargs, item["source"])
        self._change(dataset, steps, changed[0], required=changed)
        return [steps[index]["id"] for index in changed]
