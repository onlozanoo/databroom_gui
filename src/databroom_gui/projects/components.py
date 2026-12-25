"""Workflow nodes made from what the project keeps to be used again: a saved pipeline, a function or a macro.

A node made from one says so in ``component`` (Core ``databroom.workflow.components``): its id in the project, how it
follows it and the version it has. By default it is *pinned*: the version is inside the node and nothing changes it. A
*live* one always runs the latest version, which is given to Core with each run. A node without ``component`` is an
independent copy.

The document of a workflow does not hold what a live node runs. For the interface it is put in the node, as if it were
pinned, and what comes back there is not read. ``graph.components`` says how the version of each node stands.

The version of a pipeline or an operation that is replaced, or taken out, is kept as a file like any other::

    pipelines/revisions/<pipeline id>/<when it was saved>-<digest>.json
    pipelines/revisions/data/<sha256>.parquet            # what they carry, each content once
    operations/revisions/<operation id>/<when it was saved>-<digest>.py | .json

They are only to compare with and to go back to: deleting them changes no workflow. A file changed outside the app
leaves no version behind.

:class:`ComponentsMixin` is the part of ``ProjectSession`` that does it."""

import copy
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from databroom_gui.projects import manifest as mf
from databroom_gui.projects import snapshots as sn
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.operations import LIBRARY, MACRO, PROJECT, describe, write_text
from databroom_gui.projects.workflow_snapshots import copy_checked
from databroom_gui.projects.workflows import _error, inspect
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

PIPELINES, OPERATIONS = "pipelines", "operations"  # sections of the manifest, and folders
REVISIONS = "revisions"
REVISION_NAME = re.compile(r"(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-[0-9a-f]{16}\.(json|py)")
PINNED, LIVE, EMBEDDED = "pinned", "live", "embedded"


def saved_steps(file: Path) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """The steps of a pipeline file and the datasets it carries, by name, each with its full path."""
    if not file.is_file():
        raise ProjectError("not_found", "The pipeline file was not found", str(file), 404)
    try:
        document = core_adapter.read_pipeline_document(str(file))
        carried = [alias for alias, source in document["datasets"].items()
                   if isinstance(source, dict) and source.get("sha256")]
        return document["steps"], core_adapter.pipeline_sources(document, str(file.parent), carried)
    except CoreOperationError as exc:
        raise _error(exc, file) from exc


def _dataset_files(content: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """The files a version carries, by the name of the dataset. Their ``path`` can be changed."""
    datasets = content["pipeline"].get("datasets") if "pipeline" in content else None
    return {alias: source for alias, source in (datasets or {}).items() if source.get("sha256")}


class ComponentsMixin:
    # ProjectSession provides _lock, _require, folder, manifest, state, _component_files (file -> what told its version
    # and the version), _pin, _usable, _operation, _write_operation

    # -- versions ---------------------------------------------------------------------------------------------
    def _component_entry(self, component_id: str) -> Optional[Tuple[str, Dict[str, Any]]]:
        """The section and the entry of a component in the project."""
        for section in (PIPELINES, OPERATIONS):
            for entry in (self.manifest or {}).get(section, []):
                if entry.get("id") == component_id:
                    return section, entry
        return None

    def _pipeline_content(self, steps: List[Dict[str, Any]], own: Dict[str, Any]) -> Dict[str, Any]:
        """The pipeline a node carries, with the datasets its steps read: those of the pipeline and the snapshots of
        the project. Any other one is connected on the canvas."""
        known = sn.by_alias(self.manifest)
        carried = {}
        for alias in core_adapter.referenced_aliases(steps):
            if alias in own:
                source = own[alias]
                carried[alias] = {key: source.get(key) for key in ("path", "file_type", "read_options", "sha256")}
            elif alias in known:
                carried[alias] = {"path": str(self.folder / known[alias]["path"]), "file_type": "parquet",
                                  "read_options": {}, "sha256": known[alias]["sha256"]}
        return {"pipeline": core_adapter.pipeline_document(steps, carried)}

    def _version_in(self, section: str, file: Path, saved_at: Optional[str]) -> Dict[str, Any]:
        """The version a file has: its ``content`` (the part of the ``config`` of a node that comes from it, with full
        paths), its ``digest`` and when it was saved."""
        try:
            stat = file.stat()
            snapshots = {alias: entry["sha256"] for alias, entry in sn.by_alias(self.manifest).items()}
            stamp = [stat.st_mtime_ns, stat.st_size, snapshots if section == PIPELINES else None]
        except OSError as exc:
            raise ProjectError("not_found", "The file was not found", str(file), 404) from exc
        known = self._component_files.get(str(file))
        if known is None or known[0] != stamp:
            if section == PIPELINES:
                content = self._pipeline_content(*saved_steps(file))
            else:
                item = describe(file, PROJECT, file.stem)
                if item["error"] is not None:
                    raise ProjectError(item["error"]["code"], item["error"]["message"], str(file), 422)
                content = self._operation_content(item)
            try:
                known = (stamp, {"content": content, "digest": core_adapter.component_digest(content)})
            except CoreOperationError as exc:
                raise _error(exc, file) from exc
            self._component_files[str(file)] = known
        return {**known[1], "saved_at": saved_at}

    @staticmethod
    def _operation_content(item: Dict[str, Any]) -> Dict[str, Any]:
        """What a node that runs an operation of the user carries of it."""
        if item["type"] == MACRO:
            return {"operation": core_adapter.MACRO, "kwargs": {"definition": item["definition"]}}
        return {"operation": core_adapter.OWN_FUNCTION, "kwargs": {"name": item["name"], "source": item["source"]}}

    def _latest(self, component_id: str) -> Optional[Dict[str, Any]]:
        """The version a component of the project has now (``None``: the project does not have it)."""
        found = self._component_entry(component_id)
        if found is None:
            return None
        section, entry = found
        # never a file from outside the folder
        return self._version_in(section, self.folder / section / Path(entry["path"]).name, entry.get("updated_at"))

    def _versions(self, component_id: str) -> List[Dict[str, Any]]:
        """The versions there are of a component, each once: the one it has now (``current``) and the ones kept, the
        newest first. The ones that cannot be read are left out."""
        found = []
        try:
            latest = self._latest(component_id)
            if latest is not None:
                found.append({**latest, "current": True})
        except ProjectError:
            pass
        if mf.WORKFLOW_ID_RE.fullmatch(component_id):  # it names a folder
            for section in (PIPELINES, OPERATIONS):
                for file in sorted((self.folder / section / REVISIONS / component_id).glob("*"), reverse=True):
                    name = REVISION_NAME.fullmatch(file.name)
                    if name is None:
                        continue
                    year, month, day, hour, minute, second, _ = name.groups()
                    try:
                        version = self._version_in(section, file, f"{year}-{month}-{day}T{hour}:{minute}:{second}Z")
                    except ProjectError:
                        continue
                    if all(version["digest"] != other["digest"] for other in found):
                        found.append({**version, "current": False})
        return found

    def component_versions(self, component_id: str) -> Dict[str, Any]:
        """``name`` and ``type`` of a component, and its ``versions`` (``digest``, ``saved_at`` and whether it is the
        ``current`` one), the current one first."""
        with self._lock:
            self._require()
            versions, found = self._versions(component_id), self._component_entry(component_id)
            if not versions and found is None:
                raise ProjectError("component_missing", "The project does not have it, nor any version of it",
                                   status_code=404)
            return {"id": component_id, "name": self._component_name(found[1]) if found else None,
                    "type": core_adapter.component_type(versions[0]["content"]) if versions else None,
                    "versions": [{key: version[key] for key in ("digest", "saved_at", "current")}
                                 for version in versions]}

    @staticmethod
    def _component_name(entry: Dict[str, Any]) -> str:
        return str(entry.get("name") or Path(entry["path"]).stem)

    def _name_of(self, component: Dict[str, Any]) -> Optional[str]:
        """What a node calls its component or, without that, the name it has in the project."""
        found = self._component_entry(component["id"])
        return component.get("name") or (self._component_name(found[1]) if found else None)

    def _keep_version(self, component_id: str, replaced_by: Optional[Dict[str, Any]] = None) -> None:
        """Keep the version a component has, before it is replaced or taken out. One that cannot be kept stops
        nothing. ``replaced_by``: the content it will have; the same one is not another version."""
        try:
            section, entry = self._component_entry(component_id) or (None, None)
            if section is None or not mf.WORKFLOW_ID_RE.fullmatch(component_id):
                return
            version = self._latest(component_id)
            if replaced_by is not None and core_adapter.component_digest(replaced_by) == version["digest"]:
                return
            folder, content = self.folder / section / REVISIONS, copy.deepcopy(version["content"])
            when = re.sub("[-:]", "", version["saved_at"] or mf.now_iso())
            mark = f"-{version['digest'][:16]}."
            for alias, source in _dataset_files(content).items():
                origin = Path(source["path"])
                copy_checked(alias, origin, source["sha256"], folder / "data" / f"{source['sha256']}{origin.suffix}")
                source["path"] = f"../data/{source['sha256']}{origin.suffix}"
            text = content.get("kwargs", {}).get("source")
            kept = folder / component_id / f"{when}{mark}{'json' if text is None else 'py'}"
            if REVISION_NAME.fullmatch(kept.name) is None:
                return
            if text is None:
                document = content["pipeline"] if "pipeline" in content else content["kwargs"]["definition"]
                text = json.dumps(document, ensure_ascii=False, indent=2) + "\n"
            write_text(kept, text)
            for other in kept.parent.glob(f"*{mark}*"):  # the same one, from before
                if other != kept and REVISION_NAME.fullmatch(other.name):
                    other.unlink(missing_ok=True)
        except (ProjectError, CoreOperationError, OSError):
            pass

    # -- what the nodes of a workflow follow ------------------------------------------------------------------
    def _checked(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """A document that comes from the interface, as Core reads it and without what its live nodes were shown
        with."""
        try:
            return core_adapter.without_live_content(core_adapter.check_workflow(document))
        except CoreOperationError as exc:
            raise _error(exc) from exc

    def _followed(self, document: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
        """Component id -> the latest content of those the live nodes follow. The ones that are not there, or are not of
        the kind of their node, are left out: Core does not run without them."""
        found: Dict[str, Dict[str, Any]] = {}
        refused = set()
        for _, node in core_adapter.every_node(document):
            component = node.get("component") or {}
            if component.get("mode") != LIVE:
                continue
            component_id = component["id"]
            if component_id not in found:
                try:
                    latest = self._latest(component_id)
                except ProjectError:
                    latest = None
                if latest is None:
                    continue
                found[component_id] = latest["content"]
            if ("pipeline" in found[component_id]) != (node["kind"] == "subpipeline"):
                refused.add(component_id)
        return {component_id: content for component_id, content in found.items() if component_id not in refused}

    def _resolved(self, document: Dict[str, Any], given: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """The workflow as it runs now: with the latest version in its live nodes and, as the values of its parameters,
        the ones it takes from the project or the computer. ``given``: those of one run."""
        followed = self._followed(document)
        if followed:
            document = core_adapter.resolve_components(document, followed)
        return core_adapter.with_parameter_values(document, self._outer_parameters(), given)

    def _component_states(self, document: Dict[str, Any],
                          loop: Optional[str] = None) -> Dict[str, Dict[str, Any]]:
        """Of each node made from a component: its ``name`` and its ``status``. ``current``: the node is at
        its latest version, or that is the last one that was reviewed; ``changed``: it is not; ``missing``: the project
        does not have it; ``unreadable``: its file cannot be read. ``digest`` and ``saved_at`` are of the latest one.
        ``loop``: of the nodes inside it."""
        found = {}
        for where, node in core_adapter.every_node(document):
            component = node.get("component")
            if component is None or where != loop:
                continue
            try:
                latest = self._latest(component["id"])
                status = "missing" if latest is None else \
                    "current" if latest["digest"] == component.get("digest") else "changed"
            except ProjectError:
                latest, status = None, "unreadable"
            found[node["id"]] = {"name": self._name_of(component), "status": status,
                                 "digest": latest and latest["digest"], "saved_at": latest and latest["saved_at"]}
        return found

    def _graph(self, document: Dict[str, Any]) -> Dict[str, Any]:
        graph = inspect(self._resolved(document))
        for loop, inside in graph["inside"].items():
            inside["components"] = self._component_states(document, loop)
        return {**graph, "components": self._component_states(document),
                "parameters": core_adapter.parameter_values(document, self._outer_parameters())}

    def _as_shown(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """The document as the interface gets it: its live nodes say what they run now."""
        followed = self._followed(document)
        return core_adapter.with_live_content(document, followed) if followed else document

    def check_document(self, document: Dict[str, Any]) -> Dict[str, Any]:
        """The graph (as in a workflow) of a document that is being edited, without saving it."""
        with self._lock:
            return self._graph(self._checked(document))

    def collapse_document(self, document: Dict[str, Any], nodes: List[str], label: Optional[str],
                          loop: Optional[str] = None) -> Dict[str, Any]:
        """``document`` with a chain of nodes as one subpipeline node (``node_id``). ``loop``: the one they are in."""
        with self._lock:
            try:
                made = core_adapter.collapse_workflow(self._checked(document), nodes, label, loop)
            except CoreOperationError as exc:
                raise _error(exc) from exc
            return {**made, "document": self._as_shown(made["document"])}

    @staticmethod
    def _node_in(document: Dict[str, Any], node_id: str, loop: Optional[str]) -> Dict[str, Any]:
        """A node of a workflow or, with ``loop``, one inside it."""
        found = next((node for where, node in core_adapter.every_node(document)
                      if (where, node["id"]) == (loop, node_id)), None)
        if found is None:
            raise ProjectError("not_found", f"There is no node '{node_id}'", status_code=404)
        return found

    # -- putting one in a node --------------------------------------------------------------------------------
    def workflow_operation(self, name: str, kind: str, scope: str) -> Dict[str, Any]:
        """What a node that runs an operation of the user has: ``label``, ``config`` and ``component``. One of the
        library is copied to the project, whose ``state`` is given; when the project has another file with that name
        the node gets a copy of its own (``component`` is ``None``)."""
        with self._lock:
            self._require()
            item, state = self._usable(name, scope, kind), None
            if scope == LIBRARY:
                try:
                    self._write_operation(item, PROJECT, None, False)
                    item, state = self._usable(name, PROJECT, kind), self.state()
                except ProjectError as exc:
                    if exc.code not in ("file_exists", "name_taken"):
                        raise
            content = self._operation_content(item)
            component = None
            if item.get("id"):
                component = self._reference(item["id"], core_adapter.component_digest(content), item["title"])
            return {"label": item["title"], "component": component, "state": state,
                    "config": {**content, "kwargs": {**content["kwargs"], "params": {}}}}

    @staticmethod
    def _reference(component_id: str, digest: str, name: str) -> Dict[str, Any]:
        return {"id": component_id, "mode": PINNED, "digest": digest, "name": name}

    def _own_content(self, content: Dict[str, Any]) -> Dict[str, Any]:
        """A version as a node carries it: the data it has is copied among the workflows' own."""
        if "pipeline" not in content:
            return content
        content = copy.deepcopy(content)
        datasets = content["pipeline"].get("datasets") or {}
        for alias, source in _dataset_files(content).items():
            datasets[alias] = self._pin(alias, source)
        return content

    def component_change(self, document: Dict[str, Any], node_id: str, mode: str, digest: Optional[str] = None,
                         loop: Optional[str] = None) -> Dict[str, Any]:
        """What a node of ``document`` would have at another version of its component, or following it another way
        (``pinned``, ``live`` or ``embedded``: an independent copy). Nothing is changed. ``loop``: the one it is in.

        ``digest``: the version (without it the latest one or, for a copy, the one the node has). The answer has the
        ``config``, the ``component`` and the ``bindings`` of the node; ``changes``: from the version it has, or that
        was reviewed, to that one (``None``: that one is not kept); ``dropped``: the fields that had a value, and the
        names that were given one, that are no longer there; ``issues``: the problems the node would have, with all its
        connections."""
        with self._lock:
            self._require()
            document = self._checked(document)
            node = self._node_in(document, node_id, loop)
            component = node.get("component")
            if component is None:
                raise ProjectError("not_component", "The node is an independent copy: it follows nothing",
                                   status_code=409)
            versions = self._versions(component["id"])
            if component["mode"] == PINNED:  # with the content it has, wherever that came from
                versions.append({"content": core_adapter.component_content(node), "digest": component["digest"],
                                 "saved_at": None, "current": False, "own": True})
            by_digest = {version["digest"]: version for version in reversed(versions)}
            now = by_digest.get(component.get("digest"))
            if digest is None and mode == EMBEDDED and component["mode"] == PINNED:
                digest = component["digest"]
            if mode == LIVE or digest is None:
                version = next((item for item in versions if item["current"]), None)
            else:
                version = by_digest.get(digest)
            if version is None:
                raise ProjectError("version_not_found", "The project does not have that version", status_code=404)
            try:
                content = version["content"] if version.get("own") or mode == LIVE else \
                    self._own_content(version["content"])
                made = core_adapter.use_component(
                    document, node_id, content, None if mode == EMBEDDED else component["id"],
                    LIVE if mode == LIVE else PINNED, self._name_of(component), loop)
                changes = None if now is None else core_adapter.compare_components(now["content"], version["content"])
            except CoreOperationError as exc:
                raise _error(exc) from exc
            shown, graph = self._node_in(self._as_shown(made), node_id, loop), self._graph(made)
            before = (node["config"].get("kwargs") or {}).get("params") or {}
            after = (shown["config"].get("kwargs") or {}).get("params") or {}
            bindings, kept = node.get("bindings") or {}, shown.get("bindings") or {}
            return {"config": shown["config"], "component": shown.get("component"), "bindings": kept,
                    "changes": changes, "dropped": [name for name in (*before, *bindings)
                                                    if name not in after and name not in kept],
                    "issues": [issue for issue in (graph if loop is None else graph["inside"][loop])["issues"]
                               if issue["node_id"] == node_id],
                    "digest": version["digest"], "saved_at": version["saved_at"]}
