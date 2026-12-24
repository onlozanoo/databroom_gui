"""Results of the project's workflows published as datasets of the project.

An *independent* one is a dataset like any other, on a Parquet file of ``datasets/`` that nobody deletes. A *linked*
one also says where it comes from, in its source in the manifest::

    "sources": {"totals": {"path": "datasets/published/totals_3f….parquet", "storage": "copied",
                           "file_type": "parquet", "read_options": {}, "sha256": "3f…",
                           "published": {"workflow": "wf_…", "node": "out", "fingerprint": "9a…", "run_id": "run_…",
                                         "revision": "…", "published_at": "…Z",
                                         "parameters": {…}}}}   # only with values that were not the workflow's

It is outdated when the node would give something else now (Core ``node_fingerprint``), and is made again only when that
is asked: another file is written and the dataset's own steps run on it, a change of how it reads its source that is
undone like the others. What a dataset is made from are the datasets that the live sources before its node read, in the
same workflow or, through other linked ones, in several. One made from itself is a cycle: its node is not run, and
freezing the source or unlinking the dataset breaks it.

The files of the linked ones are in ``datasets/published/``, named by their content and never changed. When the project
is closed, those that neither the saved project, nor the version before it, nor a file of its scripts, pipelines or
workflows name are deleted.

:class:`PublishedMixin` is the part of ``ProjectSession`` that does it."""

import json
import os
import re
import shutil
import uuid
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from databroom_gui.projects import datasets as ds
from databroom_gui.projects import manifest as mf
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.recovery import FOLDER as OWN_FOLDER
from databroom_gui.projects.workflows import BACKUPS, FOLDER as WORKFLOWS, _error, revision
from databroom_gui.services import core_adapter, function_runner
from databroom_gui.services.core_adapter import CoreOperationError

FOLDER = "datasets/published"
OWN_NAME = re.compile(r".+_[0-9a-f]{12}\.parquet")
NOT_LINKABLE = "not_linkable"
# Where the project can name one of those files, besides its manifest and the version before it
MAY_NAME = ("scripts", "pipelines", WORKFLOWS, BACKUPS)


def managed_files(folder: Path) -> List[Path]:
    """The files of the linked datasets of the project in ``folder``. Any other one there is not of the app."""
    return [path for path in (folder / FOLDER).glob("*") if OWN_NAME.fullmatch(path.name) and path.is_file()]


def is_managed(source: Dict[str, Any]) -> bool:
    """Whether the app deletes the file of ``source`` once nobody names it."""
    path = Path(source.get("path") or "")
    return source.get("storage") == "copied" and path.parent.as_posix() == FOLDER and bool(
        OWN_NAME.fullmatch(path.name))


def delete_unused(folder: Path) -> None:
    """Delete the files that nothing saved in the project names. When something cannot be read nothing is deleted: it
    may need them."""
    files = {path.name.encode(): path for path in managed_files(folder)}
    try:
        if files:
            texts = [folder / mf.MANIFEST_NAME, *(path for path in [folder / mf.BACKUP_NAME] if path.is_file()),
                     *(path for name in MAY_NAME for path in (folder / name).rglob("*")
                       if path.suffix != ".parquet" and path.is_file())]
            for text in texts:
                content = text.read_bytes()
                files = {name: path for name, path in files.items() if name not in content}
            for path in files.values():
                path.unlink(missing_ok=True)
    except OSError:
        pass


def named(datasets: Iterable[Dict[str, Any]], name: Any) -> Optional[Dict[str, Any]]:
    """The dataset a source node names, by its id or else by its name."""
    found = list(datasets)
    return (next((item for item in found if item["id"] == name), None)
            or next((item for item in found if item.get("name") == name), None))


def _without_link(entry: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    return {key: value for key, value in (entry or {}).items() if key != "published"}


def reads_the_same(one: Dict[str, Any], other: Dict[str, Any]) -> bool:
    """Whether two ways of reading a source (``ProjectSession._read_setup``) give the same data."""
    return all(_without_link(one[key]) == _without_link(other[key]) if key == "entry" else one[key] == other[key]
               for key in ("entry", "sample", "engine"))


def _gives_snapshot(document: Dict[str, Any], node_id: str) -> Optional[str]:
    """The hash of the snapshot a node gives as it is: its own or, of an output, that of the node before it."""
    nodes = {node["id"]: node for node in document["definition"]["nodes"]}
    node = nodes[node_id]
    if node["kind"] == "output":
        before = [edge["from"]["node"] for edge in document["definition"]["edges"] if edge["to"]["node"] == node_id]
        node = nodes.get(before[0], node) if len(before) == 1 else node
    return (node.get("snapshot") or {}).get("sha256")


class PublishedMixin:
    # ProjectSession provides _lock, _require, folder, manifest, dirty, state, _session_id, _count, _read_setup,
    # _resolved, _apply_read, _remember_read, _run, _current_run, _stale_nodes, _from_result, _record_run,
    # _source_read, _hashed, _workflow_entry and _workflow_document

    # -- what each linked dataset is made from ----------------------------------------------------------------
    def _links(self) -> Dict[str, Dict[str, Any]]:
        """Dataset id -> where it comes from, of the linked ones."""
        manifest = self._require()
        found = {item["id"]: manifest["sources"].get(item.get("source"), {}).get("published")
                 for item in manifest["datasets"]}
        return {dataset_id: link for dataset_id, link in found.items() if link is not None}

    def _linked_document(self, link: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """The workflow a dataset comes from, and what is ``missing`` of it: ``workflow``, ``node`` or nothing. One
        that is there but cannot be read is ``(None, None)``."""
        try:
            entry = self._workflow_entry(link["workflow"])
        except ProjectError:
            return None, "workflow"
        try:
            document = self._workflow_document(entry)
        except ProjectError:
            return None, None
        if any(node["id"] == link["node"] for node in document["definition"]["nodes"]):
            return document, None
        return document, "node"

    @staticmethod
    def _sources_before(document: Dict[str, Any], node_id: str) -> List[Dict[str, Any]]:
        """The live sources a node takes its data from."""
        try:
            planned = set(core_adapter.plan_workflow(document, "until", [node_id]))
        except CoreOperationError:  # the graph has a problem, and it says it
            return []
        return [node for node in document["definition"]["nodes"]
                if node["id"] in planned and node["kind"] == "source" and "snapshot" not in node]

    def _made_from(self, links: Dict[str, Dict[str, Any]], new: Sequence[Dict[str, Any]] = ()) -> Dict[str, List[str]]:
        """Dataset id -> the ids of the datasets it is made from, of the linked ones. ``new``: datasets that would be
        added to those of the project."""
        datasets = [*self._require()["datasets"], *new]
        found: Dict[str, List[str]] = {}
        known: Dict[Tuple[str, str], List[str]] = {}
        for dataset_id, link in links.items():
            key = (link["workflow"], link["node"])
            if key not in known:
                document, missing = self._linked_document(link)
                read = [named(datasets, node["config"].get("source"))
                        for node in (self._sources_before(document, link["node"]) if document and not missing else [])]
                known[key] = list(dict.fromkeys(item["id"] for item in read if item is not None))
            found[dataset_id] = known[key]
        return found

    @staticmethod
    def _reached(start: str, made_from: Dict[str, List[str]]) -> List[str]:
        """Every dataset that ``start`` is made from, directly or through others."""
        found: List[str] = []
        waiting = list(made_from.get(start, ()))
        while waiting:
            dataset_id = waiting.pop(0)
            if dataset_id not in found:
                found.append(dataset_id)
                waiting.extend(made_from.get(dataset_id, ()))
        return found

    def _cycles(self, workflow_id: Optional[str] = None, new: Sequence[Dict[str, Any]] = (),
                links: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Dict[str, Any]]:
        """Dataset id -> ``{node_id, dataset, source}`` of each linked dataset made from itself: the node that makes it,
        its name and that of the dataset its workflow reads. ``workflow_id``: only those that workflow makes. ``new``
        and ``links``: datasets that would be added, and where they would come from."""
        links = {**self._links(), **(links or {})}
        wanted = {key: link for key, link in links.items() if workflow_id is None or link["workflow"] == workflow_id}
        return self._made_from_themselves(wanted, self._made_from(links, new), new) if wanted else {}

    def _made_from_themselves(self, wanted: Dict[str, Dict[str, Any]], made_from: Dict[str, List[str]],
                              new: Sequence[Dict[str, Any]] = ()) -> Dict[str, Dict[str, Any]]:
        names = {item["id"]: item.get("name") for item in (*self.manifest["datasets"], *new)}
        found = {}
        for dataset_id, link in wanted.items():
            through = next((read for read in made_from[dataset_id]
                            if read == dataset_id or dataset_id in self._reached(read, made_from)), None)
            if through is not None:
                found[dataset_id] = {"node_id": link["node"], "dataset": names[dataset_id], "source": names[through]}
        return found

    @staticmethod
    def _cycle_error(cycle: Dict[str, Any]) -> ProjectError:
        return ProjectError("project_cycle", f"The dataset '{cycle['dataset']}' would be made from itself, through the "
                            f"source '{cycle['source']}'", status_code=409, details=dict(cycle))

    def _cycle_issues(self, workflow_id: str) -> List[Dict[str, Any]]:
        """The problems of a workflow's graph that only its project can tell: one per node, as those of Core."""
        by_node = {cycle["node_id"]: cycle for cycle in self._cycles(workflow_id).values()}
        return [{"code": "project_cycle", "message": str(self._cycle_error(cycle)), "node_id": node_id, "edge_id": None,
                 "details": cycle} for node_id, cycle in by_node.items()]

    def _refuse_cycles(self, workflow_id: str, planned: Iterable[str]) -> None:
        """Nothing is run to make a dataset from itself."""
        nodes = set(planned)
        for cycle in self._cycles(workflow_id).values():
            if cycle["node_id"] in nodes:
                raise self._cycle_error(cycle)

    # -- how they stand ---------------------------------------------------------------------------------------
    def dataset_links(self) -> Dict[str, Dict[str, Any]]:
        """Of each linked dataset, by id: the ``workflow`` and ``node`` it comes from and the ``label`` of that node;
        ``outdated``: it would be other data now (``None``: that cannot be told); ``missing``: ``workflow`` or ``node``
        when it is not there; ``before``: the datasets it is made from that are outdated; ``cycle``: it is made from
        itself. The files are read outside the lock."""
        with self._lock:
            links = self._links()
            if not links:
                return {}
            made_from, base_dir = self._made_from(links), str(self.folder / WORKFLOWS)
            cycles = self._made_from_themselves(links, made_from)
            sources = {item["id"]: self.manifest["sources"][item["source"]] for item in self.manifest["datasets"]
                       if item["id"] in links}
            found: Dict[str, Dict[str, Any]] = {}
            to_tell = {}
            for dataset_id, link in links.items():
                document, missing = self._linked_document(link)
                node = next((item for item in (document or {"definition": {"nodes": []}})["definition"]["nodes"]
                             if item["id"] == link["node"]), {})
                label = node["config"].get("name") if node.get("kind") == "output" else node.get("label")
                found[dataset_id] = {"workflow": link["workflow"], "node": link["node"], "label": label or None,
                                     "outdated": None, "missing": missing, "before": [], "cycle": dataset_id in cycles}
                if not node:
                    continue
                if sources[dataset_id].get("sha256") == _gives_snapshot(document, link["node"]) is not None:
                    found[dataset_id]["outdated"] = False
                    continue
                try:
                    read = {item["id"]: self._source_read(item, missing=True)
                            for item in self._sources_before(document, link["node"])}
                    resolved = self._resolved(document, link.get("parameters"))
                except (ProjectError, CoreOperationError):  # the step where a source stays is gone, or a parameter is
                    continue
                to_tell[dataset_id] = (resolved, {key: item[0] for key, item in read.items() if item is not None})
        now: Dict[Tuple[str, str, str], Optional[str]] = {}
        for dataset_id, (document, inputs) in to_tell.items():
            link = links[dataset_id]
            key = (link["workflow"], link["node"], json.dumps(link.get("parameters"), sort_keys=True))
            if key not in now:
                now[key] = core_adapter.node_fingerprint(
                    document, link["node"], {name: self._hashed(item) for name, item in inputs.items()}, base_dir)
            if now[key] is not None and link.get("fingerprint"):
                found[dataset_id]["outdated"] = now[key] != link["fingerprint"]
        for dataset_id, about in found.items():
            about["before"] = [item for item in self._reached(dataset_id, made_from)
                               if item != dataset_id and found.get(item, {}).get("outdated")]
        return found

    # -- publishing -------------------------------------------------------------------------------------------
    def _new_datasets(self, workflow_id: str, items: Sequence[Dict[str, Any]]):
        """The datasets ``items`` would add, each with a free name and ``source`` still to be set, once it is known
        that none would be made from itself."""
        taken = {"datasets": list(self._require()["datasets"])}
        new = []
        for item in items:
            if not (item["name"] or "").strip():
                raise ProjectError("invalid_name", "Give the dataset a name")
            new.append(ds.new_dataset(ds.unique_name(taken, item["name"]), ""))
            taken["datasets"].append(new[-1])
        links = {dataset["id"]: {"workflow": workflow_id, "node": item["node"]}
                 for dataset, item in zip(new, items) if item["linked"]}
        if links:
            cycles = self._cycles(workflow_id, new, links)
            for dataset_id in links:
                if dataset_id in cycles:
                    raise self._cycle_error(cycles[dataset_id])
        return new

    def _publish_table(self, result: Any, node_id: str, folder: Path, linked: bool,
                       allow_partial: bool) -> Dict[str, Any]:
        """Core ``publish_table``. One to be ``linked`` has to be told later from another."""
        made = core_adapter.publish_table(result, node_id, str(folder), allow_partial)
        if linked and made["origin"]["fingerprint"] is None:
            raise CoreOperationError(NOT_LINKABLE, "Something else was used in the place of a step that failed, or a "
                                     "file changed after the run: it could not be told when the dataset is outdated",
                                     {"node_id": node_id})
        return made

    def _keep_managed(self, made: Dict[str, Any], relative: str, move: bool = True) -> bool:
        """Put a table where the linked datasets are, unless the same one is there. Whether it was written."""
        target = self.folder / relative
        if core_adapter.verify_snapshot(str(target), made["sha256"]) is None:
            return False
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            if move:  # at once, however large it is
                os.replace(made["path"], target)
            else:
                mf.copy_file(Path(made["path"]), target)
        except OSError as exc:
            raise ProjectError("write_failed", f"Cannot keep the data of the dataset: {exc}", str(target)) from exc
        return True

    @staticmethod
    def _managed_path(name: str, made: Dict[str, Any]) -> str:
        return f"{FOLDER}/{ds.slug(name)}_{made['sha256'][:12]}.parquet"

    @staticmethod
    def _linked_entry(relative: str, made: Dict[str, Any], workflow_id: str, node_id: str, base: str,
                      given: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        """The source of a linked dataset. ``base``: the revision of the workflow its data was made with. ``given``: the
        values of its parameters that were only for that run, and are to be used again."""
        values = {"parameters": dict(given)} if given else {}
        return {"path": relative, "storage": "copied", "file_type": "parquet", "read_options": {},
                "sha256": made["sha256"],
                "published": {"workflow": workflow_id, "node": node_id, **made["origin"], **values, "revision": base,
                              "published_at": mf.now_iso()}}

    def publish_datasets(self, workflow_id: str, run_id: str, items: Sequence[Dict[str, Any]],
                         allow_partial: bool = False) -> Dict[str, Any]:
        """Make datasets of the project from results of a complete, current run: ``items`` is ``{node, name, linked}``
        of each. All of them or none. The answer is the project's state with their ids (``published``); the dataset on
        screen stays. ``allow_partial`` as in :meth:`publish_workflow_run`."""
        with self._lock:
            run, session = self._run(workflow_id, run_id), self._session_id
            self._check_publishable(workflow_id, run, [item["node"] for item in items], allow_partial)
            self._new_datasets(workflow_id, items)
            part = self.folder / OWN_FOLDER / f"publish-{uuid.uuid4().hex}"
        try:
            made = []
            for item in items:
                made.append(self._publish_table(run["result"], item["node"], part, item["linked"], allow_partial))
                if function_runner.cancelled():
                    raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
            with self._lock:
                if self.manifest is None or self._session_id != session:
                    raise ProjectError("no_project", "The project was closed", status_code=409)
                new = self._new_datasets(workflow_id, items)
                entries = self._write_published(workflow_id, run, items, made, new)
                for dataset, item, entry in zip(new, items, entries):
                    dataset["source"] = ds.unique_alias(self.manifest, dataset["name"])
                    self.manifest["sources"][dataset["source"]] = entry
                    file = self.folder / entry["path"]
                    sample = self._count(file, "parquet", {})["sample_rows"]
                    if sample:
                        dataset["sample"] = ds.new_sample(sample, "first")
                    self.manifest["datasets"].append(dataset)
                    core_adapter.note_artifact(run["result"], {
                        "node_id": item["node"], "name": dataset["name"], "path": str(file), "written_at": mf.now_iso(),
                        "dataset": {"id": dataset["id"], "linked": item["linked"]}})
                self._record_run(workflow_id, core_adapter.run_data(run["result"]), **run["about"])
                self.dirty = True
                return {**self.state(), "published": [dataset["id"] for dataset in new]}
        except CoreOperationError as exc:
            raise _error(exc) from exc
        finally:
            shutil.rmtree(part, ignore_errors=True)

    def _write_published(self, workflow_id: str, run: Dict[str, Any], items: Sequence[Dict[str, Any]],
                         made: Sequence[Dict[str, Any]], new: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """The sources of new datasets, with their files in place. When one cannot be written the others go."""
        entries, written = [], []
        try:
            for index, (item, table, dataset) in enumerate(zip(items, made, new)):
                last = all(other["path"] != table["path"] for other in made[index + 1:])  # nobody else needs the file
                if item["linked"]:
                    relative = self._managed_path(dataset["name"], table)
                    if self._keep_managed(table, relative, last):
                        written.append(relative)
                    entries.append(self._linked_entry(relative, table, workflow_id, item["node"],
                                                      run["revision"], run["given"]))
                else:
                    relative = ds.copy_into_project(self.folder, Path(table["path"]), move=last,
                                                    name=f"{ds.slug(dataset['name'])}.parquet")
                    written.append(relative)
                    entries.append({"path": relative, "storage": "copied", "file_type": "parquet", "read_options": {}})
        except ProjectError:
            for relative in written:
                (self.folder / relative).unlink(missing_ok=True)
            raise
        return entries

    # -- one that is linked -----------------------------------------------------------------------------------
    def _linked_dataset(self, dataset_id: str) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """A dataset and how it reads its source, which says where it comes from."""
        dataset = ds.find(self._require(), dataset_id)
        setup = self._read_setup(dataset)
        if (setup["entry"] or {}).get("published") is None:
            raise ProjectError("not_linked", "The dataset is not linked to a workflow", status_code=409)
        return dataset, setup

    def refresh_dataset(self, dataset_id: str, engine: Optional[str] = None) -> Dict[str, Any]:
        """Give a linked dataset what its node gives now and run its own steps on it: one that fails is kept and
        marked. The last full run is used while it is current; otherwise the node and what it needs are run, in the
        place of no other run. It can be undone. ``refreshed`` in the answer: ``changed`` is false when it is the same
        data, and then only the link is renewed. The datasets that share its source keep the data they have."""
        with self._lock:
            _, before = self._linked_dataset(dataset_id)
            link = before["entry"]["published"]
            workflow_id, node_id = link["workflow"], link["node"]
            document, missing = self._linked_document(link)
            if missing is not None:
                raise ProjectError("publication_missing", f"The project does not have the {missing} this dataset comes "
                                   "from", status_code=409, details={"missing": missing})
            if document is None:
                document = self._workflow_document(self._workflow_entry(workflow_id))  # it says why it cannot be read
            self._refuse_cycles(workflow_id, [node_id])
            given, session, folder = link.get("parameters"), self._session_id, self.folder
            run = self._current_run(workflow_id, node_id, given)
            base = run["revision"] if run is not None else revision(document)
            part = folder / OWN_FOLDER / f"publish-{uuid.uuid4().hex}"
        try:
            made = self._from_result(workflow_id, node_id, document, run, session, engine,
                                     lambda result: self._publish_table(result, node_id, part, True, True), given)
            with self._lock:
                if function_runner.cancelled():
                    raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
                if self.manifest is None or self._session_id != session:
                    raise ProjectError("no_project", "The project was closed", status_code=409)
                dataset = ds.find(self.manifest, dataset_id)
                if self._read_setup(dataset) != before:
                    raise ProjectError("source_changed", "How the dataset reads its source changed meanwhile",
                                       status_code=409)
                same = made["sha256"] == before["entry"].get("sha256")
                relative = before["entry"]["path"] if same else self._managed_path(dataset["name"], made)
                written = self._keep_managed(made, relative)
                entry = {**before["entry"], **self._linked_entry(relative, made, workflow_id, node_id, base, given),
                         "read_options": before["entry"].get("read_options") or {}}
                if same:
                    self.manifest["sources"][dataset["source"]] = entry
                    self.dirty = True
                else:
                    try:
                        self._apply_read(dataset, dict(before, entry=entry))
                    except BaseException:
                        if written:
                            (folder / relative).unlink(missing_ok=True)
                        raise
                    self._remember_read(dataset_id, before)
                return {**self.state(), "refreshed": {"changed": not same}}
        finally:
            shutil.rmtree(part, ignore_errors=True)

    def unlink_dataset(self, dataset_id: str) -> Dict[str, Any]:
        """Make a linked dataset independent: it keeps its data and its history. It can be undone."""
        with self._lock:
            dataset, before = self._linked_dataset(dataset_id)
            self._apply_read(dataset, dict(before, entry=_without_link(before["entry"])))
            self._remember_read(dataset_id, before)
            return self.state()
