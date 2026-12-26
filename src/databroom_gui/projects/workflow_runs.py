"""Running a project's workflows.

A source node names a dataset of the project (by id or name) and gets its source file with its current history, with
part of it (``config.state: {"step": id}``: up to that step) or without it (``"original"``). A node with a ``snapshot``
gives that file instead (:mod:`databroom_gui.projects.workflow_snapshots`).

Core runs the graph, outside the project's lock. The last full run and the last preview of each workflow are kept while
the project is open: how each node went and the tables of its results. Those of the other nodes are there while the
cache has them, in memory or in ``.databroom/cache/workflows/``, within the limits of
:mod:`databroom_gui.services.resources` or the workflow's own. A node of a run is *stale* once what made its result
changed (itself, something before it, a dataset or a file), and only current, complete results are written to files.

What is inside a loop is seen by running one of its rounds: the last one looked at is kept too, as a run of its own
whose nodes are those of the loop, and nothing of it is written.

:class:`WorkflowRunsMixin` is the part of ``ProjectSession`` that does it."""

import copy
from functools import partial
from pathlib import Path
from typing import Any, Collection, Dict, List, Optional, Sequence, Tuple

from databroom_gui.projects.errors import ProjectError, check_name
from databroom_gui.projects.manifest import now_iso
from databroom_gui.projects.published import is_managed, named
from databroom_gui.projects.workflows import _error
from databroom_gui.projects.recovery import FOLDER
from databroom_gui.services import core_adapter, function_runner, parameters, resources
from databroom_gui.services.core_adapter import CoreOperationError


CACHE = f"{FOLDER}/cache/workflows"  # results that took long: only for speed, and only of this computer
STEP_KEYS = ("function", "args", "kwargs", "enabled", "comment")  # what Core reads of a step
INPUT_SAMPLE_ROWS = 1000  # enough to tell the columns that reach a node
INSIDE = "inside"  # of a loop: a run of one of its rounds, to see what each node in there gives
RUN_KEYS = ("full", "preview", f"{INSIDE} full", f"{INSIDE} preview")  # the runs kept of a workflow, one of each
# What is not run without being asked for: a complete run of larger files, and a preview of larger ones of the types
# that are read whole to give their first rows
AUTOMATIC_FULL_BYTES = 200_000_000
AUTOMATIC_PREVIEW_BYTES = 50_000_000


def _problem(code: str, message: str, node_id: Optional[str] = None) -> Dict[str, Optional[str]]:
    return {"code": code, "message": message, "node_id": node_id}


def _run_error(exc: CoreOperationError) -> ProjectError:
    """An error about the rows of a run: that they are not kept is no fault of who asks."""
    error = _error(exc)
    if exc.code == "workflow_not_kept":
        error.status_code = 409
    return error


def _missing(exc: CoreOperationError, inputs: Dict[str, Any]) -> Optional[ProjectError]:
    """The error of a dataset whose file is not there, as the rest of the app says it."""
    source = inputs.get((exc.details or {}).get("node_id"))
    if exc.code != "workflow_unresolved_source" or source is None or Path(source["path"]).is_file():
        return None
    return ProjectError("source_missing", "The source file was not found", source["path"], 409)


def _stamp(path: str) -> Optional[List[int]]:
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return [stat.st_mtime_ns, stat.st_size]


class WorkflowRunsMixin:
    # ProjectSession provides _lock, _require, folder, _session_id, _full_inputs, _full_key, _protected_files,
    # _workflow_entry, _workflow_document, _refuse_cycles, _followed, _resolved, _runs (workflow id -> {what: run}),
    # _workflow_cache and _progress ((workflow id, what) -> {"nodes": {node id: status}, "rounds": {loop: {"done",
    # "total"}}}). ``what`` is the mode of the run and, of a round of a loop to see its inside, INSIDE and the mode

    def forget_runs(self) -> None:
        """Drop the results of every run."""
        self._runs = {}
        self._workflow_cache = None
        self._progress = {}

    def _cache(self) -> Any:
        """The results kept between the runs of this project."""
        if self._workflow_cache is None:
            self._workflow_cache = core_adapter.workflow_cache(str(self.folder / CACHE), resources.read(),
                                                               resources.cache_key())
        return self._workflow_cache

    def apply_limits(self) -> None:
        """The general limits changed."""
        with self._lock:
            if self.manifest is not None:
                core_adapter.limit_cache(self._cache(), resources.read())

    def workflow_cache_usage(self) -> Dict[str, Any]:
        """``memory_bytes`` and ``disk`` (``results``, ``bytes``) of the results kept."""
        with self._lock:
            self._require()
            return core_adapter.cache_usage(self._cache())

    def empty_workflow_cache(self) -> Dict[str, Any]:
        """Delete the results kept. What the last runs gave stays, and so do the snapshots."""
        with self._lock:
            self._require()
            core_adapter.empty_cache(self._cache())
            return core_adapter.cache_usage(self._cache())

    def _dataset_of(self, name: str) -> Optional[Dict[str, Any]]:
        return named(self._require()["datasets"], name)

    def _source_read(self, node: Dict[str, Any], missing: bool = False) -> Optional[Tuple[Dict[str, Any], Any]]:
        """``(definition, state)`` of a source node that is a dataset of the project, or ``None``. ``definition``: the
        source as Core reads it, from :meth:`_full_inputs`: the file, its history as far as the node takes it, what
        that reads and the dataset's own engine (without one, the workflow's or the project's applies). ``state``: what
        tells later whether it changed."""
        name = node["config"].get("source")
        dataset = self._dataset_of(name) if node["kind"] == "source" and isinstance(name, str) else None
        if dataset is None:
            return None
        steps, wanted, keys = dataset["steps"], node["config"].get("state"), STEP_KEYS
        if wanted == "original":
            steps = []
        elif isinstance(wanted, dict):
            last = next((index for index, step in enumerate(steps) if step["id"] == wanted.get("step")), None)
            if last is None:  # never the data of another moment in its place
                raise ProjectError("state_missing", f"The history of '{dataset['name']}' no longer has the step where "
                                   "the source stays", status_code=409, details={"node_id": node["id"]})
            steps, keys = steps[:last + 1], ("id", *STEP_KEYS)
        full = self._full_inputs(dataset, steps, missing=missing)
        own = {"engine": dataset["engine"]} if dataset.get("engine") else {}
        definition = {**own, "path": full["path"], "file_type": full["file_type"],
                      "read_options": full["read_options"], "datasets": full["sources"],
                      "steps": [{key: step[key] for key in keys if key in step} for step in full["steps"]]}
        return definition, self._full_key(dict(full, engine=dataset.get("engine")))

    def _portable(self, document: Dict[str, Any], missing: bool = False, follow: bool = False,
                  inherited: Optional[Collection[str]] = None) -> Dict[str, Any]:
        """``document`` as it is exported: each source that is a dataset of the project says which file it reads and
        with which history, so Core runs it without the project and gives the same data. A source that gives its
        snapshot says it when it can. The file of a linked dataset says its content, to go with the workflow. A node
        that follows the latest version of something has the one there is now, unless it has to ``follow`` it still.
        ``missing``: a file that is not there does not stop it. ``inherited``: which of the parameters that take their
        value from the project or the computer have it written (``None``: all)."""
        followed = {} if follow else self._followed(document)
        exported = core_adapter.resolve_components(document, followed) if followed else document
        exported = copy.deepcopy(core_adapter.with_parameter_values(exported, self._outer_parameters(),
                                                                    inherited=inherited))
        for loop, node in core_adapter.every_node(exported):
            component = node.get("component") or {}
            if component.get("mode") == "live" and "snapshot" not in node and not follow:
                name = component.get("name") or component["id"]
                raise ProjectError("component_missing", f"The latest version of '{name}' cannot be read",
                                   status_code=409, details={"node_id": loop or node["id"], "name": name})
        for node in exported["definition"]["nodes"]:
            frozen = "snapshot" in node
            try:
                read = self._source_read(node, missing=frozen or missing)
            except ProjectError:
                if not frozen:
                    raise
                read = None
            if read is not None:
                dataset = self._dataset_of(node["config"]["source"])
                node["config"].update(definition=read[0], source=dataset["name"])  # its id says nothing elsewhere
                source = self._require()["sources"][dataset["source"]]
                if is_managed(source) and source.get("sha256") and Path(read[0]["path"]).is_file():
                    read[0]["sha256"] = source["sha256"]
        return exported

    def _workflow_inputs(self, document: Dict[str, Any], planned: Sequence[str]):
        """``(inputs, states)`` of the sources in ``planned`` that are datasets of the project: what Core reads, and
        what tells later whether it changed. A file that is not there is left to Core, which knows whether the workflow
        says what to do then. The others are left to the definition in their node, if any, and the ones with a
        snapshot to it."""
        inputs: Dict[str, Any] = {}
        states: Dict[str, str] = {}
        for node in document["definition"]["nodes"]:
            read = self._source_read(node, missing=True) if node["id"] in planned and "snapshot" not in node else None
            if read is not None:
                inputs[node["id"]], states[node["id"]] = read
        return inputs, states

    def _project_engine(self) -> Optional[str]:
        """The engine the project sets, if it does."""
        return self._require().get("settings", {}).get("engine")

    def _outer_parameters(self) -> Dict[str, Any]:
        """The parameters of the project and of this computer, as Core takes them."""
        own = (self.manifest or {}).get("settings", {}).get("parameters")
        return {"project_parameters": core_adapter.usable_parameters(own), "global_parameters": parameters.read()}

    def workflow_engines(self, document: Dict[str, Any]) -> Dict[str, Dict[str, Optional[str]]]:
        """The engine set for each node and its ``level``: ``node``, ``dataset``, ``workflow``, ``project`` or
        ``general`` (the project sets none: the one of the interface's settings)."""
        own = {}
        for node in document["definition"]["nodes"]:
            source = node["config"].get("source")
            dataset = self._dataset_of(source) if node["kind"] == "source" and isinstance(source, str) else None
            if dataset is not None and "snapshot" not in node:
                own[node["id"]] = dataset.get("engine")
        try:
            found = core_adapter.workflow_engines(self._resolved(document), self._project_engine(), own)
        except CoreOperationError:  # a wrong one is a problem of its node
            return {}
        levels = {"default": "project", None: "general"}
        return {node_id: {"engine": item["engine"], "level": levels.get(item["level"], item["level"])}
                for node_id, item in found.items()}

    def loop_engines(self, document: Dict[str, Any], loop: str,
                     engines: Dict[str, Dict[str, Optional[str]]]) -> Dict[str, Dict[str, Optional[str]]]:
        """:meth:`workflow_engines` of the nodes inside a loop. ``engines``: those of the workflow."""
        try:
            return core_adapter.loop_engines(self._resolved(document), loop, engines[loop]) if loop in engines else {}
        except CoreOperationError:
            return {}

    def _engines_of(self, document: Dict[str, Any], loop: Optional[str]) -> Dict[str, Dict[str, Optional[str]]]:
        engines = self.workflow_engines(document)
        return engines if loop is None else self.loop_engines(document, loop, engines)

    def run_workflow(self, workflow_id: str, base: str, scope: str = "all", targets: Sequence[str] = (),
                     mode: str = "full", sample_rows: int = 1000, engine: Optional[str] = None,
                     automatic: bool = False, given: Optional[Dict[str, Any]] = None,
                     rounds: Optional[Dict[str, Any]] = None, loop: Optional[str] = None) -> Dict[str, Any]:
        """Run a workflow as it is (``base``: the revision the interface shows). ``engine``: the general one, used
        when neither the workflow nor the project sets one. ``automatic``: nobody asked for it, so it is refused when
        it would read too much (``automatic_limit``). ``given``: values of its parameters only for this run.
        ``rounds``: the value of the round of each loop that is run when it is only one, by loop. ``loop``: run only
        one round of that one, to see its inside; ``targets`` are then nodes in there (none: all)."""
        with self._lock:
            document = self._workflow_at(workflow_id, base)[1]
            ready = self._ready(workflow_id, document, scope, targets, engine, given, loop)
            if automatic:
                self._check_automatic(ready, mode)
            engines, session = self._engines_of(document, loop), self._session_id
        inputs, states = ready["inputs"], ready["states"]
        what = mode if loop is None else f"{INSIDE} {mode}"
        nodes: Dict[str, str] = {node_id: "queued" for node_id in (ready["planned"] if loop is None else targets or [
            node["id"] for where, node in core_adapter.every_node(document) if where == loop])}
        done: Dict[str, Dict[str, int]] = {}
        progress = {"nodes": nodes, "rounds": done}
        self._progress[(workflow_id, what)] = progress
        told = {} if loop is not None else {
            "on_round": lambda node_id, count, total: done.__setitem__(node_id, {"done": count, "total": total})}
        started = now_iso()
        try:
            result = self._run_ready(ready, mode=mode, sample_rows=sample_rows, progress=nodes.__setitem__, **told,
                                     loop_rounds=self._chosen_rounds(document, rounds) if what != "full" else None)
        finally:
            if self._progress.get((workflow_id, what)) is progress:  # not that of a newer run
                self._progress.pop((workflow_id, what), None)
        about = {"revision": base, "started_at": started, "automatic": automatic}
        # a cancelled run changes nothing (a function killed by the cancellation shows as a failed node)
        if core_adapter.run_status(result) == "cancelled" or function_runner.cancelled():
            with self._lock:
                if what == "full" and self.manifest is not None and self._session_id == session:
                    self._record_run(workflow_id, core_adapter.run_data(result), **about, status="cancelled")
            raise ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
        known = {path for source in inputs.values()  # their changes are in ``states``
                 for path in (source["path"], *(item["path"] for item in source["datasets"].values()))}
        run = {"result": result, "revision": base, "started_at": started, "document": document, "states": states,
               "asked": {"sample_rows": sample_rows, "engine": engine}, "given": given or {}, "about": about,
               "engines": engines, "digests": core_adapter.workflow_node_digests(ready["resolved"], loop),
               "files": {path: _stamp(path) for path in core_adapter.run_files(result) if path not in known}}
        with self._lock:
            if self.manifest is None or self._session_id != session:
                raise ProjectError("no_project", "The project was closed", status_code=409)
            self._read_again(run)
            self._runs.setdefault(workflow_id, {})[what] = run
            if what == "full":
                self._record_run(workflow_id, core_adapter.run_data(result), **about)
            return self._described_run(workflow_id, run)

    @staticmethod
    def _chosen_rounds(document: Dict[str, Any], rounds: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        """The ones of the loops there are: one can be gone since its round was chosen."""
        loops = {node["id"] for node in document["definition"]["nodes"] if node["kind"] == core_adapter.FOR_EACH}
        return {loop: value for loop, value in (rounds or {}).items() if loop in loops}

    def _ready(self, workflow_id: str, document: Dict[str, Any], scope: str, targets: Sequence[str],
               engine: Optional[str], given: Optional[Dict[str, Any]] = None,
               loop: Optional[str] = None) -> Dict[str, Any]:
        """What a run of ``document``, or of a round of ``loop``, takes from the project, so that it needs nothing else
        of it (nor the lock)."""
        try:
            planned = core_adapter.plan_workflow(document, scope, targets) if loop is None else \
                core_adapter.plan_workflow(document, "until", [loop])
            resolved = self._resolved(document, given)
        except CoreOperationError as exc:
            raise _error(exc) from exc
        self._refuse_cycles(workflow_id, planned)
        inputs, states = self._workflow_inputs(document, planned)
        followed = self._followed(document)
        return {"document": document, "planned": planned, "inputs": inputs, "states": states,
                "resolved": resolved, "loop": loop,
                "options": {**({"scope": scope} if loop is None else {}), "targets": list(targets),
                            "cache": self._cache(), "components": followed,
                            "default_engine": self._project_engine() or engine,
                            "parameters": given or {}, **self._outer_parameters(),
                            "base_dir": str(self.folder / "workflows")}}

    @staticmethod
    def _run_ready(ready: Dict[str, Any], **options: Any) -> Any:
        # a failure stops the functions of the user that other branches are running, without giving the run up
        asked = function_runner.current()
        own = function_runner.Cancellation(asked)
        run = core_adapter.run_workflow if ready["loop"] is None else \
            partial(core_adapter.run_round, loop=ready["loop"])
        try:
            with function_runner.time_limit(None, own):
                return run(
                    ready["document"], inputs=ready["inputs"], default_limits=resources.read(),
                    cancel=lambda: asked is not None and asked.given_up,
                    interrupt=lambda: function_runner.functions.give_up(own), **ready["options"], **options)
        except CoreOperationError as exc:
            raise _missing(exc, ready["inputs"]) or _error(exc) from exc

    def workflow_node_inputs(self, workflow_id: str, node_id: str, engine: Optional[str] = None,
                             loop: Optional[str] = None, rounds: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """The columns and the engine that reach a node, for its forms: what is before it is run on the first rows and
        nothing of it is kept as a run. A connection that cannot be told has ``None``, and ``problem`` says why.
        What a decision leaves out is told as if its branch had been chosen. ``engine``: the one the node works in, so
        an input in the other one is converted (``None``: not known). ``loop``: the one the node is in; what reaches it
        is that of one round, as in ``rounds`` (see :meth:`run_workflow`) or the first one."""
        with self._lock:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            self._node_in(document, node_id, loop)
            # its alternative is not something it works on, and nobody waits here for a file to be free
            document = core_adapter.without_retries(document)
            graph = document if loop is None else core_adapter.loop_document(document, loop)
            edges = sorted((edge for edge in graph["definition"]["edges"]
                            if edge["to"]["node"] == node_id and edge["to"]["port"] != "fallback"),
                           key=lambda edge: (edge["to"]["port"], edge.get("order", 0), edge["id"]))
            if not edges:
                return {"inputs": [], "problem": None, "engine": None}
            cache, folder, followed = self._cache(), self.folder, self._followed(document)
            default, outer = self._project_engine() or engine, self._outer_parameters()
            chosen = self._engines_of(document, loop).get(node_id)
        origins = list(dict.fromkeys(edge["from"]["node"] for edge in edges))
        columns: Dict[Tuple[str, str], Any] = {}
        engines: Dict[str, Any] = {}
        problem = None

        def look(targets: List[str], rounds: Dict[str, Any] = self._chosen_rounds(document, rounds)) -> Any:
            run = partial(core_adapter.run_workflow, scope="until") if loop is None else \
                partial(core_adapter.run_round, loop=loop)
            try:
                return run(document, inputs=sources, targets=targets, mode="preview", loop_rounds=rounds,
                           sample_rows=INPUT_SAMPLE_ROWS, default_engine=default, cache=cache,
                           default_limits=resources.read(), base_dir=str(folder / "workflows"), components=followed,
                           **outer)
            except CoreOperationError as exc:
                if exc.code != "workflow_unknown_round" or not rounds:
                    raise
                return look(targets, {})  # it is not in the first rows: the first one tells the columns too

        try:
            with self._lock:
                planned = core_adapter.plan_workflow(document, "until", origins if loop is None else [loop])
                sources, _ = self._workflow_inputs(document, planned)
            result = look(origins)
            # one that is asked for alone runs although its branch is not chosen, and the cache has what is shared
            seen = {origin: look([origin]) if core_adapter.run_left_out(result, origin) else result
                    for origin in origins}
        except CoreOperationError as exc:
            gone = _missing(exc, sources)
            problem = _problem(gone.code if gone else exc.code, gone.message if gone else exc.message,
                               (exc.details or {}).get("node_id"))
        except ProjectError as exc:
            problem = _problem(exc.code, exc.message, (exc.details or {}).get("node_id"))
        else:
            for edge in edges:
                origin, port = edge["from"]["node"], edge["from"]["port"]
                columns[(origin, port)] = core_adapter.run_columns(seen[origin], origin, port)
            for origin, result in seen.items():
                for node in core_adapter.run_data(result)["nodes"]:
                    if node["node_id"] == origin:
                        engines[origin] = node["engine"]
                    if node["code"] is not None and problem is None:
                        problem = _problem(node["code"], node["message"], node["node_id"])
        reached = [engines.get(edge["from"]["node"]) for edge in edges]
        works = None
        if chosen is not None and all(reached):
            own = default or "auto" if chosen["level"] == "general" else chosen["engine"]
            works = core_adapter.working_engine(own, reached)
        return {"inputs": [{"port": edge["to"]["port"], "node": edge["from"]["node"],
                            "columns": columns.get((edge["from"]["node"], edge["from"]["port"])), "engine": came}
                           for edge, came in zip(edges, reached)],
                "problem": problem, "engine": works}

    @staticmethod
    def _check_automatic(ready: Dict[str, Any], mode: str) -> None:
        limit = AUTOMATIC_FULL_BYTES if mode == "full" else AUTOMATIC_PREVIEW_BYTES
        read = [Path(source["path"]) for source in ready["inputs"].values()
                if mode == "full" or core_adapter.read_whole(source["file_type"])]
        if mode == "full":
            read.extend(Path(ready["options"]["base_dir"]) / node["snapshot"]["path"]
                        for node in ready["document"]["definition"]["nodes"]
                        if "snapshot" in node and node["id"] in ready["planned"])
        size = sum(path.stat().st_size for path in read if path.is_file())
        if size > limit:
            raise ProjectError("automatic_limit", "The files are too large to be run without being asked for",
                               status_code=409, details={"bytes": size, "limit": limit})

    def workflow_progress(self, workflow_id: str) -> Dict[str, Optional[Dict[str, Any]]]:
        """What the runs under way are doing, by mode: node id -> ``queued``, ``running`` or how it ended. ``inside``:
        that of the nodes of the loop whose round is run to see its inside. ``rounds``: of each loop of the complete
        run, how many are ``done`` and how many there are."""
        self._workflow_entry(workflow_id)
        found = {what: self._progress.get((workflow_id, what)) for what in RUN_KEYS}
        nodes = {what: None if item is None else dict(item["nodes"]) for what, item in found.items()}
        looked = [nodes.pop(what) for what in RUN_KEYS if what.startswith(INSIDE)]
        return {**nodes, "inside": next((item for item in looked if item is not None), None),
                "rounds": None if found["full"] is None else dict(found["full"]["rounds"])}

    def _read_again(self, run: Dict[str, Any]) -> None:
        """A source that was tried again was read later than its ``states`` say: they are those of the file it did read,
        if that is still the one there."""
        if core_adapter.run_loop(run["result"]) is not None:  # it says nothing of the nodes before the loop
            return
        retried = [node_id for node_id in run["states"] if run["result"].nodes[node_id].failures]
        try:
            inputs, now = self._workflow_inputs(run["document"], retried)
        except (ProjectError, CoreOperationError):
            return
        for node_id in retried:
            if core_adapter.read_as_it_is(run["result"], node_id):
                run["states"][node_id] = now[node_id]

    def _stale_nodes(self, workflow_id: str, run: Dict[str, Any],
                     given: Optional[Dict[str, Any]] = None) -> List[str]:
        """The nodes of a run whose results are old: they, or something they depend on, changed since. The values that
        were given to the run are not a change, unless it is compared with a run with others (``given``)."""
        ran, loop = list(run["result"].nodes), core_adapter.run_loop(run["result"])
        try:
            document = self._workflow_document(self._workflow_entry(workflow_id))
            resolved = self._resolved(document, run["given"] if given is None else given)
            digests = core_adapter.workflow_node_digests(resolved, loop)
            engines = self._engines_of(document, loop)
        except (ProjectError, CoreOperationError):
            return ran
        if any(_stamp(path) != stamp for path, stamp in run["files"].items()):
            return ran  # a file named in the workflow itself
        changed = [node_id for node_id in ran if digests.get(node_id) != run["digests"].get(node_id)
                   or engines.get(node_id) != run["engines"].get(node_id)]
        for node_id, state in run["states"].items():
            try:
                _, now = self._workflow_inputs(document, [node_id])
            except (ProjectError, CoreOperationError):  # the dataset or its file is gone
                now = {}
            if now.get(node_id) != state:
                if loop is not None:
                    return ran  # the data of the round comes from it
                changed.append(node_id)
        old = {*changed, *core_adapter.workflow_descendants(run["document"], changed, loop)} if changed else set()
        return [node_id for node_id in ran if node_id in old]

    def _described_run(self, workflow_id: str, run: Dict[str, Any]) -> Dict[str, Any]:
        data = core_adapter.run_data(run["result"])
        old = set(self._stale_nodes(workflow_id, run))
        for node in data["nodes"]:
            node["stale"] = node["node_id"] in old
            node["kept"] = core_adapter.run_kept(run["result"], node["node_id"])
        data.update({"revision": run["revision"], "started_at": run["started_at"], "stale": bool(old), **run["asked"]})
        return data

    def workflow_runs(self, workflow_id: str) -> List[Dict[str, Any]]:
        """The runs kept: the full one and the preview, and those of the last round that was looked inside (``loop``
        says which), without their tables."""
        with self._lock:
            self._workflow_entry(workflow_id)
            kept = self._runs.get(workflow_id, {})
            return [self._described_run(workflow_id, kept[what]) for what in RUN_KEYS if what in kept]

    def _run(self, workflow_id: str, run_id: str) -> Dict[str, Any]:
        self._workflow_entry(workflow_id)
        for run in self._runs.get(workflow_id, {}).values():
            if core_adapter.run_id(run["result"]) == run_id:
                return run
        raise ProjectError("run_not_found", "The results of that run are no longer kept", status_code=404)

    def _current_run(self, workflow_id: str, node_id: str,
                     given: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
        """The last full run, if what it says of a node is what the node gives now, with the values the workflow has or
        with those ``given``."""
        run = self._runs.get(workflow_id, {}).get("full")
        current = run is not None and node_id in run["result"].nodes and \
            node_id not in self._stale_nodes(workflow_id, run, given or {})
        return run if current else None

    def _check_publishable(self, workflow_id: str, run: Dict[str, Any], nodes: Sequence[str],
                           allow_partial: bool) -> None:
        if core_adapter.run_loop(run["result"]) is not None:
            raise ProjectError("workflow_invalid_request", "What a round gives inside a loop is only to look at it",
                               status_code=422)
        if core_adapter.run_status(run["result"]) == "partial" and not allow_partial:
            raise ProjectError("run_partial", "Some steps of the run failed", status_code=409)
        if set(nodes) & set(self._stale_nodes(workflow_id, run)):
            raise ProjectError("run_stale", "The results are old: run the workflow again", status_code=409)

    def workflow_run_rows(self, workflow_id: str, run_id: str, node_id: str, offset: int, limit: int,
                          port: Optional[str] = None, round_number: Optional[int] = None) -> Dict[str, Any]:
        """``port``: which of the tables of a loop (its first one without it). ``round_number``: only its rows."""
        with self._lock:
            result = self._run(workflow_id, run_id)["result"]
        try:
            return core_adapter.run_rows(result, node_id, offset, limit, port, round_number)
        except CoreOperationError as exc:
            raise _run_error(exc) from exc

    def workflow_failing_rows(self, workflow_id: str, run_id: str, node_id: str, check: int, columns: Optional[str],
                              offset: int, limit: int) -> Dict[str, Any]:
        """The rows that do not meet a rule of an ``assert``. Outside the lock: the rule is looked at again."""
        with self._lock:
            result = self._run(workflow_id, run_id)["result"]
        try:
            return core_adapter.run_failing_rows(result, node_id, check, columns, offset, limit)
        except CoreOperationError as exc:
            raise _run_error(exc) from exc

    def workflow_run_profile(self, workflow_id: str, run_id: str, node_id: str, top: int, port: Optional[str] = None,
                             round_number: Optional[int] = None) -> Dict[str, Any]:
        """Schema and statistics of what a node gave. Outside the lock: it can take seconds."""
        with self._lock:
            result = self._run(workflow_id, run_id)["result"]
        try:
            return core_adapter.run_profile(result, node_id, top, port, round_number)
        except CoreOperationError as exc:
            raise _run_error(exc) from exc

    def publish_workflow_run(self, workflow_id: str, run_id: str, targets: Dict[str, Dict[str, str]],
                             overwrite: bool = False, allow_partial: bool = False) -> Dict[str, Any]:
        """Write outputs of a run to files: ``targets`` is output -> ``{folder, name, format}``. ``allow_partial``:
        also when other branches of the run failed."""
        with self._lock:
            run, session = self._run(workflow_id, run_id), self._session_id
            self._check_publishable(workflow_id, run, list(targets), allow_partial)
            paths = {key: self._output_path(target) for key, target in targets.items()}
            protected = [str(path) for path in self._protected_files()]
        try:
            written = core_adapter.publish_run(run["result"], paths, overwrite, protected,
                                               function_runner.cancelled, allow_partial)
        except CoreOperationError as exc:
            raise _error(exc) from exc
        finally:  # what was written before a failure is there too
            with self._lock:
                if self.manifest is not None and self._session_id == session:
                    self._record_run(workflow_id, core_adapter.run_data(run["result"]), **run["about"])
        return {"written": written}

    @staticmethod
    def _output_path(target: Dict[str, str]) -> str:
        """The file of one output, with the checks an export has."""
        extension = core_adapter.EXPORT_FORMATS.get(target.get("format", ""))
        if extension is None:
            raise ProjectError("invalid_format", f"Unsupported export format: {target.get('format')}",
                               status_code=422)
        folder = target.get("folder") or ""
        directory = Path(folder).expanduser()
        if not folder or not directory.is_dir():
            raise ProjectError("not_found", "The folder does not exist", str(directory), 404)
        name = (target.get("name") or "").strip()
        if name.lower().endswith(extension):
            name = name[: -len(extension)]
        return str(directory / f"{check_name(name)}{extension}")
