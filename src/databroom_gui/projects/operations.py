"""The user's own operations: Python functions, one file each, in two places.

- The project's ``operations/`` folder, listed in the manifest. They travel with the project.
- The personal library, the ``operations/`` folder of the app on this computer. Using one copies it to the project.

A step carries the code it ran, so changing a file never changes a result: the steps that use another version are
reported and the user decides which ones to update. Reading a file never runs it (see ``core_adapter.read_function``);
running it needs this computer to trust its exact content (:mod:`databroom_gui.projects.trust`). What is written in
the app's editor is the user's; a function that arrives in a project, a pipeline or a file is confirmed first.

:class:`OperationsMixin` is the part of ``ProjectSession`` that works with them."""

import copy
import os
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
EXTENSION = ".py"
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
    """The text of a function's file (``not_found`` / ``read_failed``)."""
    try:
        if file.stat().st_size > MAX_FILE_BYTES:
            raise ProjectError("read_failed", "The file is too large to be a function", str(file), 422)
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


def describe(file: Path, scope: str, name: str) -> Dict[str, Any]:
    """An operation as the interface lists it: what its function says, where it is and whether it can run here.
    When its file cannot be used ``error`` says why and only the name is known."""
    item: Dict[str, Any] = {"type": "function", "scope": scope, "name": name, "title": name, "path": str(file),
                            "updated_at": None, "source": None, "sha256": None, "trusted": False, "error": None}
    try:
        text = read_text(file)
        item["updated_at"] = datetime.fromtimestamp(file.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")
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
            files = sorted(library_folder().glob(f"*{EXTENSION}"), key=lambda file: file.name.lower())
            return [describe(file, scope, file.stem) for file in files if file.is_file()]
        items = []
        for entry in self.manifest["operations"] if self.manifest is not None else []:
            if entry.get("kind", "function") != "function" or Path(entry["path"]).suffix.lower() != EXTENSION:
                continue  # of a newer version of the app
            file = self.folder / FOLDER / Path(entry["path"]).name  # never a file from outside the folder
            items.append(dict(describe(file, scope, str(entry.get("name") or file.stem)), id=entry.get("id")))
        return items

    def _operation(self, name: str, scope: str) -> Optional[Dict[str, Any]]:
        return next((item for item in self._operations(scope) if item["name"] == name), None)

    def _usable(self, name: str, scope: str) -> Dict[str, Any]:
        item = self._operation(name, scope)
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
            current = {item["name"]: item for item in project if item["error"] is None}
            saved = {item["name"]: item for item in library if item["error"] is None}
            for item in project:
                other = saved.get(item["name"])
                item["library"] = None if other is None or item["error"] is not None else \
                    "same" if other["sha256"] == item["sha256"] else "different"
            steps: Dict[str, Dict[str, Any]] = {}
            for dataset in (self.manifest or {}).get("datasets", []):
                for code in core_adapter.own_functions(dataset["steps"]):
                    try:
                        title = core_adapter.read_function(code["source"])["title"]
                    except CoreOperationError:
                        title = code["name"]
                    now = current.get(code["name"])
                    info = {"name": code["name"], "title": title, "sha256": code["sha256"],
                            "trusted": trust.is_function_trusted(code["sha256"]),
                            "outdated": now is not None and now["sha256"] != code["sha256"]}
                    steps.update({dataset["steps"][index]["id"]: info for index in code["steps"]})
            return {"project": project, "library": library, "steps": steps}

    # -- files -------------------------------------------------------------------------------------
    def _write_operation(self, item: Dict[str, Any], scope: str, base: Optional[str], overwrite: bool) -> str:
        """Write a function in the project or the library. A file that has other code is only replaced when it is
        the version that was being edited (``base``, its SHA-256) or with ``overwrite``."""
        if scope == PROJECT:
            self._require()
        folder = self.folder / FOLDER if scope == PROJECT else library_folder()
        file = folder / f"{check_name(item['name'])}{EXTENSION}"
        if file.exists() and not overwrite:
            there = describe(file, scope, item["name"])
            if there["sha256"] not in (item["sha256"], base) or there["name"] != item["name"]:
                raise ProjectError("file_exists", "There is another operation with that name", str(file), 409)
        write_text(file, item["source"])
        if scope == PROJECT:
            relative = f"{FOLDER}/{file.name}"
            entries = self.manifest["operations"]
            entry = next((entry for entry in entries if entry["path"].lower() == relative.lower()), None)
            if entry is None:
                entry = {"id": mf.new_id("op")}
                entries.append(entry)
            entry.update({"name": item["name"], "kind": "function", "path": relative, "updated_at": mf.now_iso()})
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
        """Copy a ``.py`` file with a function. It is not trusted: the user confirms its code before it runs."""
        with self._lock:
            file = Path(path or "").expanduser()
            if file.suffix.lower() != EXTENSION:
                raise ProjectError("unsupported_file", "Choose a .py file", str(file))
            item = self._read(read_text(file), str(file))
            written = self._write_operation(item, scope, None, overwrite)
            return {"name": item["name"], "written": written, **self.own_operations()}

    def copy_operation(self, name: str, to: str, overwrite: bool = False) -> Dict[str, Any]:
        """Copy an operation of the project to the library, or the other way round."""
        with self._lock:
            item = self._usable(name, LIBRARY if to == PROJECT else PROJECT)
            written = self._write_operation(item, to, None, overwrite)
            return {"name": name, "written": written, **self.own_operations()}

    def remove_operation(self, name: str, scope: str) -> Dict[str, Any]:
        """Take an operation out. The project's file stays in ``operations/`` (only the list changes) and its
        steps keep working; the library's file is deleted."""
        with self._lock:
            item = self._operation(name, scope)
            if item is None:
                raise ProjectError("operation_not_found", f"There is no operation '{name}'", status_code=404)
            if scope == LIBRARY:
                try:
                    Path(item["path"]).unlink(missing_ok=True)
                except OSError as exc:
                    raise ProjectError("write_failed", f"Cannot delete the file: {exc}", item["path"]) from exc
            else:
                self.manifest["operations"] = [entry for entry in self.manifest["operations"]
                                               if entry.get("id") != item["id"]]
                self.dirty = True
            return self.own_operations()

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
        """``(kwargs, from_library)``: a step that names a function without its code gets it from the project or
        from the library (``from_library`` is then the operation, to be copied to the project once it runs)."""
        if function != core_adapter.OWN_FUNCTION or isinstance(kwargs.get("source"), str):
            return kwargs, None
        name = str(kwargs.get("name") or "")
        scope = PROJECT if self._operation(name, PROJECT) is not None else LIBRARY
        item = self._usable(name, scope)
        return dict(kwargs, source=item["source"]), item if scope == LIBRARY else None

    def _adopt(self, item: Optional[Dict[str, Any]], state: Dict[str, Any]) -> Dict[str, Any]:
        """Copy to the project an operation of the library that was just used (``state``: of the project)."""
        if item is None:
            return state
        try:
            self._write_operation(item, PROJECT, None, False)
        except ProjectError:
            return state  # the step has the code it needs
        return {**state, **self.state()}

    def update_steps(self, name: str, targets: List[Dict[str, str]]) -> Dict[str, Any]:
        """Give steps (``[{"dataset_id", "step_id"}]``) the project's version of the function ``name``: one change
        per dataset, which can be undone. A dataset where an updated step fails does not change and is listed in
        ``failed`` (``{"dataset_id", "name", "code", "message", "details"}``)."""
        with self._lock:
            item = self._usable(name, PROJECT)
            if not trust.is_function_trusted(item["sha256"]):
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
        changed = [index for index, step in enumerate(steps) if step["id"] in step_ids
                   and step.get("function") == core_adapter.OWN_FUNCTION
                   and (step.get("kwargs") or {}).get("name") == item["name"]]
        if not changed:
            return []
        for index in changed:
            steps[index]["kwargs"] = core_adapter.updated_function(steps[index]["kwargs"], item["source"])
        self._change(dataset, steps, changed[0], required=changed)
        return [steps[index]["id"] for index in changed]
