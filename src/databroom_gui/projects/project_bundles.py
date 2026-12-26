"""A whole project in one file, to send it or to keep it (``.broomflow``, see :mod:`databroom_gui.projects.bundles`).

Inside, it is a project folder that names nothing out of it::

    project.broom.json
    datasets/                    # the files with data, only when they are asked for
    snapshots/                   # those of the snapshots, too
    pipelines/  operations/  scripts/  workflows/
    runs/<workflow id>.json      # the record of the runs, when it is asked for

It has what the project lists, as it is now, also what was not saved. Any other file of the folder stays out, and so do
the values of the computer's parameters, the results kept for speed, the copies to recover changes and the permissions
to run code. What the bundle needs and does not have is noted in it.

What is received is looked at before anything is written: every file of the bundle has to be one that the project names,
in its folder, and nothing in it can name a file out of it. It is imported as a new project, in a new folder.

:class:`ProjectBundlesMixin` is the part of ``ProjectSession`` that does it."""

import copy
import importlib.util
import json
import os
import platform
import posixpath
import re
import shutil
import sys
import uuid
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Collection, Dict, List, Optional, Sequence, Tuple

from databroom_gui.projects import bundles
from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects import published, run_history, trust
from databroom_gui.projects.components import REVISION_NAME, REVISIONS
from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.projects.workflows import FOLDER as WORKFLOWS
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError
from databroom_gui.services.paths import real_path

DATA, SNAPSHOT = core_adapter.DATA_FILE, core_adapter.SNAPSHOT_FILE
RUNS, SCRIPT, VERSION = "runs", "script", "version"
OPTIONAL = (DATA, SNAPSHOT, RUNS, SCRIPT, VERSION)  # what goes only when it is asked for
KEPT = ("format", "version", "id", "name", "created_at", "updated_at", "written_by", "settings", "sources", "datasets",
        "pipelines", "scripts", "snapshots", "operations", "workflows", "ui")  # of the manifest

# Where each thing can be in a bundle
_SOURCES = re.compile(r"datasets/(published/)?[^/]+")
_SNAPSHOTS = re.compile(r"snapshots/[^/]+\.parquet")
_LISTED = {"pipelines": re.compile(r"pipelines/[^/]+\.json"), "operations": re.compile(r"operations/[^/]+\.(py|json)"),
           "scripts": re.compile(r"scripts/[^/]+\.(py|r|sql)", re.IGNORECASE)}
_PIPELINE_DATA = re.compile(rf"pipelines/(?!{REVISIONS}/)[^/]+/[^/]+")
_WORKFLOW_DATA = re.compile(r"workflows/(snapshots|data)/[^/]+")
_VERSION = re.compile(rf"(pipelines|operations)/{REVISIONS}/{mf.WORKFLOW_ID_RE.pattern}/([^/]+)")
_VERSION_DATA = re.compile(rf"pipelines/{REVISIONS}/data/[^/]+")


def _is_pickle(entry: Dict[str, Any]) -> bool:
    return core_adapter.PICKLE in (entry.get("file_type"), core_adapter.file_type_of(str(entry.get("path") or "")))


def _entries(holder: Dict[str, Any], key: str) -> List[Tuple[str, Dict[str, Any]]]:
    """``(name, entry)`` of the files with data that a pipeline names; the ``path`` of each one can be changed."""
    found = []
    for name, entry in (holder.get(key) or {}).items() if isinstance(holder.get(key), dict) else ():
        if isinstance(entry, str):
            entry = holder[key][name] = {"path": entry}
        if isinstance(entry, dict) and isinstance(entry.get("path"), str):
            found.append((name, entry))
    return found


def _json_bytes(document: Any) -> bytes:
    return (json.dumps(document, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


@dataclass
class _Packing:
    """What goes in the bundle of a project. ``want``: what was asked for, of ``OPTIONAL``."""

    want: Collection[str]
    items: List[Tuple[str, str, Any, Optional[str]]] = field(default_factory=list)  # as core_adapter.write_bundle
    files: Dict[Tuple[str, str], Dict[str, Any]] = field(default_factory=dict)  # with data, whether they go or not
    taken: List[str] = field(default_factory=list)
    parameters: List[Dict[str, Any]] = field(default_factory=list)  # that its workflows take from the computer
    left_out: List[Dict[str, str]] = field(default_factory=list)  # what could not be read
    steps: List[Dict[str, Any]] = field(default_factory=list)  # every one the project could run
    code: List[str] = field(default_factory=list)  # that of its operations and scripts

    def name(self, folder: str, name: str) -> str:
        """A place in the bundle for a file."""
        path = core_adapter.bundle_path(folder, name, self.taken)
        self.taken.append(path)
        return path

    def add(self, path: str, role: str, content: Any, sha256: Optional[str] = None) -> None:
        self.items.append((path, role, content, sha256))

    def skip(self, kind: str, name: str, reason: str) -> None:
        self.left_out.append({"kind": kind, "name": name, "reason": reason})

    def data(self, role: str, folder: str, origin: Path, entry: Dict[str, Any], name: str, needed: bool = True) -> str:
        """The place of a file with data in the bundle, where it goes if it was asked for and it can. ``entry``: what
        the project says of it. ``needed``: something of the project does not work without it."""
        where = str(real_path(origin))
        file = self.files.get((folder, os.path.normcase(where)))
        if file is None:
            there = os.path.isfile(where)
            file = {"role": role, "name": name, "file": origin.name, "path": where,
                    "bytes": os.path.getsize(where) if there else None,
                    "refused": "pickle" if _is_pickle(entry) else None if there else "missing", "needed": False,
                    "inside": self.name(folder, origin.name)}
            self.files[(folder, os.path.normcase(where))] = file
            if role in self.want and file["refused"] is None:
                self.add(file["inside"], role, where, entry.get("sha256"))
        file["needed"] = file["needed"] or needed
        return file["inside"]

    def requires(self) -> List[Dict[str, Any]]:
        """What the project needs and does not go with it."""
        inside = {item[0] for item in self.items}
        return [*({"kind": file["role"], "name": file["name"], "file": file["inside"]} for file in self.files.values()
                  if file["needed"] and file["inside"] not in inside), *self.parameters]

    # as a bundle that is read, to check it with the same eyes before it is written
    main = mf.MANIFEST_NAME

    def read(self, path: str) -> bytes:
        return next(content for name, _, content, _ in self.items if name == path)


@dataclass
class _Received:
    """The project of a bundle, once it was checked. ``data``: the files with data it names, by their place inside:
    ``kind``, ``names`` (what it is for) and ``needed``."""

    manifest: Dict[str, Any]
    workflows: Dict[str, Dict[str, Any]] = field(default_factory=dict)  # place -> document
    data: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    functions: Dict[str, Dict[str, Any]] = field(default_factory=dict)  # sha256 -> the code of users it has
    named: List[str] = field(default_factory=list)  # every file it can have

    def file(self, kind: str, path: str, name: str, needed: bool = True) -> None:
        item = self.data.setdefault(path, {"kind": kind, "names": [], "needed": False})
        item["needed"] = item["needed"] or needed
        if name not in item["names"]:
            item["names"].append(name)

    def add_functions(self, items: List[Dict[str, Any]]) -> None:
        for item in items:
            self.functions.setdefault(item["sha256"], {key: item[key] for key in ("name", "sha256", "trusted")})


def _refused(message: str, unsafe: bool = False) -> ProjectError:
    return ProjectError("workflow_unsafe_bundle" if unsafe else "workflow_invalid_bundle", message, status_code=422)


def _checked(path: Any, allowed: "re.Pattern[str]", base: str = "") -> str:
    """The place inside the bundle of a file that the project names from ``base``: one of those ``allowed``."""
    where = posixpath.normpath(posixpath.join(base, path)) if base and isinstance(path, str) and path else path
    problem = core_adapter.bundle_name_problem(where)
    if problem is None and not allowed.fullmatch(where):
        problem = "it is not where the files of a project are"
    if problem is not None:
        raise _refused(f"The bundle is refused: its project names the file {str(path)[:200]!r}: {problem}", unsafe=True)
    return where


def _document(bundle: Any, path: str) -> Any:
    try:
        return json.loads(bundle.read(path).decode("utf-8-sig"))
    except (ValueError, RecursionError) as exc:  # UnicodeDecodeError and JSONDecodeError too
        raise _refused(f"'{path}' of the bundle cannot be read: {exc}") from exc


def _checked_manifest(document: Any) -> Dict[str, Any]:
    """The manifest of a project that is received, with only what the app knows, and each thing of its kind."""
    manifest = mf.validate(document, None, core_adapter.validate_steps)
    wrong = mf.misfit(manifest)
    if wrong is not None:
        raise _refused(f"Its project is not well written: '{wrong[:200].strip('/')}'")
    for section in ("datasets", *_LISTED, "snapshots", "workflows"):
        for entry in manifest[section]:
            wrong = [key for key in ("id", "name", "kind", "language", "engine", "updated_at", "created_at", "alias")
                     if not isinstance(entry.get(key, ""), (str, type(None)))]
            if wrong or not isinstance(entry.get("id"), str):
                raise _refused(f"In '{section}' of its project something has a wrong '{(wrong or ['id'])[0]}'")
            entry.setdefault("name", entry["id"])
    settings = manifest["settings"]
    known = {"parameters": core_adapter.usable_parameters(settings.get("parameters"))}
    if settings.get("engine") in ("auto", "pandas", "polars"):
        known["engine"] = settings["engine"]
    return {**{key: manifest[key] for key in KEPT if key in manifest},
            "settings": {key: value for key, value in known.items() if value}}


def _received(bundle: Any, inside: Collection[str]) -> _Received:
    """The project of a bundle that has the files ``inside``, checked without taking anything out: it names nothing out
    of it, and there is no file that it does not name."""
    if bundle.main != mf.MANIFEST_NAME:
        raise _refused("The bundle has no project")
    manifest = _checked_manifest(_document(bundle, bundle.main))
    found = _Received(manifest, named=[bundle.main])
    readers: Dict[str, List[str]] = {alias: [] for alias in manifest["sources"]}
    for dataset in manifest["datasets"]:
        found.add_functions(core_adapter.described_functions(dataset["steps"]))
        if dataset.get("source") is not None:
            readers[dataset["source"]].append(str(dataset.get("name") or dataset["id"]))
    for alias, source in manifest["sources"].items():
        if source.get("storage") != "copied":
            raise _refused(f"The bundle is refused: the source '{alias}' is a file out of it", unsafe=True)
        place = _checked(source["path"], _SOURCES)
        for name in readers[alias] or [alias]:
            found.file(DATA, place, name)
    for entry in manifest["snapshots"]:
        found.file(SNAPSHOT, _checked(entry["path"], _SNAPSHOTS), str(entry.get("name") or entry["alias"]))
    for section, allowed in _LISTED.items():
        for entry in manifest[section]:
            place = _checked(entry["path"], allowed)
            if place not in inside:
                raise _refused(f"The bundle has no '{place}'")
            found.named.append(place)
            _read_listed(bundle, section, place, str(entry.get("name") or place), found)
    for entry in manifest["workflows"]:
        place = _checked(entry["path"], mf.WORKFLOW_PATH_RE)
        if not mf.WORKFLOW_ID_RE.fullmatch(entry["id"]) or place not in inside:
            raise _refused(f"The bundle has no '{place}', or its workflow has a wrong id")
        document = found.workflows[place] = core_adapter.check_workflow(_document(bundle, place))
        found.named.extend((place, f"{RUNS}/{entry['id']}.json"))
        found.add_functions(core_adapter.functions_in(document))
        for file in core_adapter.named_files(document):
            found.file(file.role, _checked(file.entry["path"], _WORKFLOW_DATA, WORKFLOWS), document["name"],
                       file.needed)
    for place in sorted(inside):
        version = _VERSION.fullmatch(place)
        if version is None or _VERSION_DATA.fullmatch(place) or not REVISION_NAME.fullmatch(version.group(2)):
            continue
        found.named.append(place)
        if place.endswith(".json") and version.group(1) == "pipelines":
            for name, entry in _entries(_document(bundle, place), "datasets"):
                found.file(SNAPSHOT, _checked(entry["path"], _VERSION_DATA, posixpath.dirname(place)), name, False)
    others = set(inside) - set(found.named) - set(found.data)
    if others:
        raise _refused(f"The bundle is refused: its project does not name '{sorted(others)[0]}'", unsafe=True)
    return found


def _read_listed(bundle: Any, section: str, place: str, name: str, found: _Received) -> None:
    """Check a pipeline, and note the code of an operation."""
    if section == "pipelines":
        document = core_adapter.check_pipeline(_document(bundle, place))
        found.add_functions(core_adapter.described_functions(document["steps"]))
        for alias, entry in _entries(document, "datasets"):
            found.file(SNAPSHOT if entry.get("sha256") else DATA, _checked(entry["path"], _PIPELINE_DATA, "pipelines"),
                       name, bool(entry.get("sha256")))
    elif section == "operations" and place.lower().endswith(".py"):
        sha256 = core_adapter.function_digest(bundle.read(place).decode("utf-8-sig", errors="replace"))
        found.add_functions([{"name": name, "sha256": sha256, "trusted": trust.is_function_trusted(sha256)}])


def _hides_a_module(place: str) -> bool:
    """Whether a Python script would be imported in the place of a module that others use: Python looks first in the
    folder of the script it runs."""
    name = PurePosixPath(place).stem
    if not place.lower().endswith(".py") or not name.isidentifier():
        return False
    try:
        return name in sys.stdlib_module_names or importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return True


class ProjectBundlesMixin:
    # ProjectSession provides _lock, _require, folder, manifest, open, _guard_unsaved, _workflow_document,
    # _outer_parameters, _importable, _check_cancelled and _protected_files

    # -- exporting --------------------------------------------------------------------------------------------
    def _packed(self, want: Collection[str], parameters: Optional[Collection[str]]) -> Tuple[_Packing, Dict[str, Any]]:
        """What goes in the bundle of the project, and its manifest there."""
        packing = _Packing(want, taken=[mf.MANIFEST_NAME])
        manifest = {key: copy.deepcopy(self._require()[key]) for key in KEPT if key in self.manifest}
        manifest.update(updated_at=mf.now_iso(), written_by=core_adapter.written_by())
        declared = [item if parameters is None or item["id"] in parameters else
                    {key: value for key, value in item.items() if key != "default"}
                    for item in self._outer_parameters()["project_parameters"]]
        manifest["settings"] = {key: value for key, value in (
            ("engine", manifest["settings"].get("engine")), ("parameters", declared)) if value}
        self._pack_sources(packing, manifest)
        for entry in manifest["snapshots"]:
            entry["path"] = packing.data(SNAPSHOT, "snapshots", self.folder / entry["path"], entry,
                                         str(entry.get("name") or entry["alias"]))
        for section in _LISTED:
            manifest[section] = [entry for entry in manifest[section] if self._pack_listed(packing, section, entry)]
        manifest["workflows"] = [entry for entry in manifest["workflows"]
                                 if self._pack_workflow(packing, entry, declared)]
        if VERSION in want:
            self._pack_versions(packing)
        packing.items.insert(0, (mf.MANIFEST_NAME, bundles.PROJECT, _json_bytes(manifest), None))
        return packing, manifest

    def _pack_sources(self, packing: _Packing, manifest: Dict[str, Any]) -> None:
        readers = {dataset["source"]: str(dataset.get("name") or dataset["id"])
                   for dataset in reversed(manifest["datasets"]) if dataset.get("source") is not None}
        manifest["sources"] = {alias: source for alias, source in manifest["sources"].items() if alias in readers}
        for alias, source in manifest["sources"].items():
            folder = published.FOLDER if published.is_managed(source) else "datasets"
            source["path"] = packing.data(DATA, folder, ds.source_path(self.folder, source), source, readers[alias])
            source["storage"] = "copied"
            if source.get("converted_from"):  # only what it was called
                source["converted_from"] = re.split(r"[\\/]", str(source["converted_from"]))[-1]
        for dataset in manifest["datasets"]:
            packing.steps.extend(dataset["steps"])

    def _pack_listed(self, packing: _Packing, section: str, entry: Dict[str, Any]) -> bool:
        """Put a pipeline, an operation or a script in; ``False``: it does not go."""
        kind = section[:-1]
        if kind == SCRIPT and SCRIPT not in packing.want:
            return False
        file, name = self.folder / section / Path(entry["path"]).name, str(entry.get("name") or entry["path"])
        try:
            content = file.read_bytes()
            text = content.decode("utf-8-sig")
            document = json.loads(text) if section == "pipelines" else None
            steps = core_adapter.check_pipeline(document)["steps"] if document is not None else []
        except (OSError, ValueError, RecursionError, CoreOperationError) as exc:
            packing.skip(kind, name, "missing" if isinstance(exc, FileNotFoundError) else "unreadable")
            return False
        place = packing.name(section, file.name)
        if not _LISTED[section].fullmatch(place):
            packing.skip(kind, name, "unreadable")
            return False
        if isinstance(document, dict):
            packing.steps.extend(steps)
            folder = f"{place[:-len('.json')]}_snapshots"
            for alias, source in _entries(document, "datasets"):
                kept = bool(source.get("sha256"))
                origin = file.parent / source["path"]
                source["path"] = posixpath.relpath(
                    packing.data(SNAPSHOT if kept else DATA, folder, origin, source, name, kept), "pipelines")
            content = _json_bytes(document)
        elif place.lower().endswith(".py"):
            packing.code.append(text)
        packing.add(place, kind, content)
        entry["path"] = place
        return True

    def _pack_workflow(self, packing: _Packing, entry: Dict[str, Any], parameters: List[Dict[str, Any]]) -> bool:
        try:
            if not mf.WORKFLOW_ID_RE.fullmatch(entry["id"]):  # it could not name a file
                raise ProjectError("invalid_name", "The workflow has a wrong id")
            document = copy.deepcopy(self._workflow_document(entry))
        except ProjectError as exc:
            packing.skip("workflow", str(entry.get("name") or entry["id"]),
                         "missing" if exc.code == "not_found" else "unreadable")
            return False
        for file in core_adapter.named_files(document):
            origin = self.folder / WORKFLOWS / file.entry["path"]
            own = real_path(origin).parent == real_path(self.folder / WORKFLOWS / "snapshots")
            inside = packing.data(file.role, f"{WORKFLOWS}/{'snapshots' if own else 'data'}", origin, file.entry,
                                  document["name"], file.needed)
            file.entry["path"] = posixpath.relpath(inside, WORKFLOWS)
        packing.code.extend(item["source"] for item in core_adapter.functions_in(document))
        for item in core_adapter.parameter_values(document, {"project_parameters": parameters,
                                                             "global_parameters": []}):
            need = {"kind": "parameter", "name": item["id"], "type": item["type"]}
            if item["code"] == "workflow_missing_parameter" and need not in packing.parameters:
                packing.parameters.append(need)
        entry["path"] = f"{WORKFLOWS}/{entry['id']}.json"
        packing.taken.append(entry["path"])
        packing.add(entry["path"], "workflow", _json_bytes(document))
        if RUNS in packing.want:
            runs = run_history.read(self.folder, entry["id"])
            if runs:
                packing.add(f"{RUNS}/{entry['id']}.json", RUNS, _json_bytes(run_history.document_of(runs)))
        return True

    def _pack_versions(self, packing: _Packing) -> None:
        """Put in the versions kept of the pipelines and the operations (see :mod:`~databroom_gui.projects.components`).
        One that cannot be read, or that names something else, stays out: they are only to go back to."""
        for section in ("pipelines", "operations"):
            for file in sorted((self.folder / section / REVISIONS).glob("*/*")):
                place = f"{section}/{REVISIONS}/{file.parent.name}/{file.name}"
                version = _VERSION.fullmatch(place)
                if version is None or not REVISION_NAME.fullmatch(file.name):
                    continue
                try:
                    content = file.read_bytes()
                    if section == "pipelines":
                        document = json.loads(content.decode("utf-8"))
                        for _, source in _entries(document, "datasets"):
                            _checked(source["path"], _VERSION_DATA, posixpath.dirname(place))
                            origin = file.parent / source["path"]
                            inside = packing.data(SNAPSHOT, f"pipelines/{REVISIONS}/data", origin, source,
                                                  file.parent.name, False)
                            source["path"] = posixpath.relpath(inside, posixpath.dirname(place))
                        content = _json_bytes(document)
                except (OSError, ValueError, RecursionError, ProjectError):
                    continue
                packing.taken.append(place)
                packing.add(place, VERSION, content)

    def project_bundle(self) -> Dict[str, Any]:
        """What can go in a bundle of the project, to choose it before it is written: how many things of each kind
        (``counts``) and their ``bytes``, the ``files`` with data (``refused`` says why one cannot go: ``missing`` or
        ``pickle``), the ``parameters`` of the project with a value, what it takes from this computer and does not go
        (``requires``) and what cannot be read (``left_out``)."""
        with self._lock:
            packing, manifest = self._packed(OPTIONAL, None)
            counts, sizes = Counter(), Counter()
            for _, role, content, _ in packing.items:
                counts[role] += 1
                sizes[role] += len(content) if isinstance(content, bytes) else os.path.getsize(content)
            return {"name": manifest["name"], "counts": {"dataset": len(manifest["datasets"]), **counts},
                    "bytes": dict(sizes), "left_out": packing.left_out,
                    "files": [{key: value for key, value in file.items() if key != "inside"}
                              for file in packing.files.values()],
                    "parameters": [{"id": item["id"], "type": item["type"], "value": item["default"]}
                                   for item in manifest["settings"].get("parameters", []) if "default" in item],
                    "requires": packing.parameters}

    def export_project(self, folder: str, name: Optional[str] = None, overwrite: bool = False,
                       include: Sequence[str] = (), parameters: Optional[Sequence[str]] = None) -> Dict[str, Any]:
        """Write the project as it is now to a bundle. ``include``: what goes besides what the project is, of
        ``OPTIONAL``. ``parameters``: which of those of the project go with their value (``None``: all). The answer has
        what was ``written`` and its ``bytes``, what the bundle ``requires`` and does not have, and what could not be
        read (``left_out``)."""
        with self._lock:
            suffix, wanted = core_adapter.BUNDLE_SUFFIX, name or self._require()["name"]
            target_dir = Path(folder or "").expanduser()
            if not folder or not target_dir.is_dir():
                raise ProjectError("not_found", "The folder does not exist", str(target_dir), 404)
            stem = check_name(wanted[:-len(suffix)] if wanted.lower().endswith(suffix) else wanted)
            target = target_dir / f"{stem}{suffix}"
            if target.exists() and not overwrite:
                raise ProjectError("file_exists", "A file with that name already exists", str(target), 409)
            packing, manifest = self._packed(set(include), parameters)
            requires = packing.requires()
        _received(packing, {item[0] for item in packing.items})  # what could not be imported is not written
        functions = core_adapter.described_functions(packing.steps)
        try:  # it takes a while: nothing of the project is used now
            core_adapter.write_bundle(
                str(target), packing.items, kind=bundles.PROJECT, name=manifest["name"], main=mf.MANIFEST_NAME,
                requires=requires, functions=[{key: item[key] for key in ("name", "sha256")}
                                                      for item in functions],
                python=platform.python_version(), overwrite=overwrite,
                packages=core_adapter.used_packages([*(item["source"] for item in functions), *packing.code]))
        except (CoreOperationError, OSError) as exc:
            raise bundles.error(exc, target) from exc
        return {"written": str(target), "bytes": target.stat().st_size, "requires": requires,
                "left_out": packing.left_out}

    # -- receiving one ----------------------------------------------------------------------------------------
    @staticmethod
    def _open_bundle(path: str) -> Tuple[Path, Any, _Received]:
        file = Path(path or "").expanduser()
        bundle = bundles.read(file, bundles.PROJECT)
        try:
            return file, bundle, _received(bundle, {item.path for item in bundle.files})
        except (CoreOperationError, OSError) as exc:
            raise bundles.error(exc, file) from exc
        except (TypeError, ValueError, KeyError, AttributeError) as exc:  # something is of another kind than it says
            raise ProjectError("workflow_invalid_bundle", f"The project of the bundle cannot be read: {exc!r}",
                               str(file), 422) from exc
        except ProjectError as exc:
            raise ProjectError(exc.code, exc.message, str(file), 422, exc.details) from exc

    def inspect_project_bundle(self, path: str) -> Dict[str, Any]:
        """What the project of a bundle has. Nothing is written or run. ``missing``: the files with data it needs and
        does not have, by their ``place`` in :meth:`import_project` (only another one with ``data`` can be chosen: a
        snapshot is what it was). ``skipped``: its scripts that would hide a module of Python, which are not imported.
        ``functions``: the code of users in its steps and operations, and whether this computer trusts it."""
        _, bundle, found = self._open_bundle(path)
        inside = {item.path for item in bundle.files}
        manifest = found.manifest
        return {**bundles.about(bundle),
                **{key: [str(entry.get("name") or entry.get("id")) for entry in manifest[key]]
                   for key in ("datasets", "pipelines", "operations", "workflows", "scripts")},
                "runs": any(place.startswith(f"{RUNS}/") for place in inside),
                "skipped": [PurePosixPath(entry["path"]).name for entry in manifest["scripts"]
                            if _hides_a_module(entry["path"])],
                "missing": [{"place": place, "kind": item["kind"], "names": item["names"],
                             "file": PurePosixPath(place).name}
                            for place, item in found.data.items() if item["needed"] and place not in inside],
                "parameters": [{key: item.get(key) for key in ("name", "type")} for item in bundle.requires
                               if item.get("kind") == "parameter"],
                "functions": list(found.functions.values())}

    def import_project(self, path: str, parent: str, name: str, discard: bool = False,
                       files: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
        """Make a new project of what a bundle has, in ``parent/name``, and open it. Nothing is run. ``files``: the
        ones to read in the place of those that are missing, by their ``place``. When something fails nothing is
        left."""
        file, bundle, found = self._open_bundle(path)
        inside = {item.path for item in bundle.files}
        chosen = {}
        for place, other in (files or {}).items():
            if place in inside or found.data.get(place, {}).get("kind") != DATA:
                raise ProjectError("invalid_request", f"'{place}' is not a missing file of the project",
                                   status_code=422)
            chosen[place] = self._importable(other)
            if chosen[place][1] == core_adapter.PICKLE:
                raise ProjectError("unsupported_file", "Import a pickle file as a dataset first", other)
        with self._lock:
            self._guard_unsaved(discard)
            target = mf.new_folder(parent, name)
        try:
            core_adapter.extract_bundle(str(file), str(target))  # it leaves nothing when it fails
        except (CoreOperationError, OSError) as exc:
            raise bundles.error(exc, file) from exc
        try:
            self._settle(target, found, chosen)
            self._check_cancelled()
            return self.open(str(target), discard)
        except BaseException as exc:
            shutil.rmtree(target, ignore_errors=True)  # it was new or empty: all there is of the bundle
            if isinstance(exc, OSError):
                raise ProjectError("write_failed", f"Cannot create the project: {exc}", str(target)) from exc
            raise

    @staticmethod
    def _settle(target: Path, found: _Received, chosen: Dict[str, Tuple[Path, str]]) -> None:
        """Turn what was taken out of a bundle into a project of this computer."""
        manifest = found.manifest
        for entry in manifest["workflows"]:
            taken = target / RUNS / f"{entry['id']}.json"
            try:
                runs = run_history.from_outside(json.loads(taken.read_text(encoding="utf-8")))
            except (OSError, ValueError, RecursionError):  # there is none, or it is not one
                runs = []
            if runs:
                run_history.write(target, entry["id"], runs)
        shutil.rmtree(target / RUNS, ignore_errors=True)
        for entry in [entry for entry in manifest["scripts"] if _hides_a_module(entry["path"])]:
            (target / entry["path"]).unlink(missing_ok=True)
            manifest["scripts"].remove(entry)

        def read_instead(entry: Dict[str, Any], place: str) -> bool:
            """Make what names a missing file name the one that was chosen, wherever it is."""
            if place not in chosen:
                return False
            file, file_type = chosen[place]
            if entry.get("file_type") != file_type:
                entry["read_options"] = {}
            entry.pop("sha256", None)
            entry.update(path=str(file), file_type=file_type)
            return True

        for source in manifest["sources"].values():
            if read_instead(source, source["path"]):
                source["storage"] = "linked"
                source.pop("published", None)
        for place, document in found.workflows.items():
            changed = [read_instead(item.entry, posixpath.normpath(posixpath.join(WORKFLOWS, item.entry["path"])))
                       for item in core_adapter.named_files(document)]
            if any(changed):
                core_adapter.write_workflow(document, str(target / place))
        manifest.update(id=str(uuid.uuid4()), name=target.name)
        mf.create_layout(target)
        mf.write_json(target / mf.MANIFEST_NAME, manifest)
