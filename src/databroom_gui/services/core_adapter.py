"""The only module that imports Databroom Core.

Everything the GUI needs from the engine goes through these functions, so the
rest of the backend depends on plain, JSON-serializable data.
"""

import functools
import hashlib
import importlib
import json
import os
import tempfile
import time
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, Callable, Collection, Dict, Iterator, List, Optional, Tuple

from databroom import i18n
from databroom.core import registry

from databroom_gui import __version__
from databroom_gui.config import state_memory_mb
from databroom_gui.projects import trust
from databroom_gui.services import function_runner
from databroom_gui.services.function_runner import FunctionFailed, FunctionStopped, functions
from databroom_gui.services.paths import real_path


def core_version() -> str:
    try:
        return version("databroom")
    except PackageNotFoundError:  # pragma: no cover - Core always installed with the GUI
        return "unknown"


def written_by() -> Dict[str, str]:
    """What is noted in the files the app writes."""
    return {"databroom_gui": __version__, "databroom": core_version()}


# The libraries that Core and pandas import the first time a file of their kind is read
LAZY_READERS = ("openpyxl", "xlrd", "fastexcel")


def preload_readers() -> None:
    """Import the file readers before the first request. Requests run in several threads (the import dialog asks
    for the preview and the row count at once), and a library imported for the first time by two of them is seen
    half made by one: "partially initialized module 'openpyxl'"."""
    for name in LAZY_READERS:
        importlib.import_module(name)


def languages() -> Dict[str, str]:
    return dict(i18n.LANGUAGES)


def list_operations(lang: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every registered operation, described by the Core registry and translated by Core i18n.

    Besides ``OperationSpec.describe()``: ``title`` and ``description`` come from the operation's guide,
    each parameter gets its translated ``help``, and ``deprecated_by`` names the replacement of an
    obsolete operation (``None`` otherwise).
    """
    from databroom.core import guides

    lang = i18n.normalize(lang)
    operations = []
    for spec in registry.all_operations():
        item = spec.describe()
        guide = guides.get_guide(spec.name, lang)
        item["category_label"] = i18n.category_label(spec.category, lang)
        item["summary"] = i18n.t(spec.summary, lang) if spec.summary else ""
        item["title"] = guide.title if guide else spec.name
        item["description"] = guide.what if guide else item["summary"]
        item["deprecated_by"] = guide.replacement if guide else None
        for described, param in zip(item["params"], spec.params):
            described["help"] = guides.param_help(param, lang)
        operations.append(item)
    return operations


def validate_steps(steps: List[Dict[str, Any]]) -> None:
    """Check that history steps have the Core pipeline v2 step shape (raises ValueError).

    Unknown operations are not rejected here: an incompatible step is kept and reported later.
    """
    from databroom.core import pipeline_io

    document = {
        "format": pipeline_io.FORMAT_NAME,
        "version": pipeline_io.FORMAT_VERSION,
        "steps": [{key: step.get(key) for key in ("function", "args", "kwargs")} for step in steps],
    }
    pipeline_io.migrate(document)


# ---------------------------------------------------------------------------
# Datasets: loading, running steps and previews
# ---------------------------------------------------------------------------

class CoreOperationError(Exception):
    """Core could not load a file or run a step. ``message`` comes from Core (English)."""

    def __init__(self, code: str, message: str, details: Optional[Dict[str, Any]] = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


# ---------------------------------------------------------------------------
# Workflows (databroom.workflow): Core reads, checks and writes them
# ---------------------------------------------------------------------------

def _workflow(call: Callable[[Any], Any]) -> Any:
    try:
        from databroom import workflow
    except ImportError as exc:  # pip installs one that has them; the rest of the app works without
        raise CoreOperationError("workflows_unavailable", "Workflows need Databroom Core 1.0.2 or later") from exc
    try:
        return call(workflow)
    except workflow.WorkflowError as exc:
        about = (("node_id", exc.node_id), ("inside", exc.inside), ("published", exc.published))
        details = {key: value for key, value in about if value} or None
        raise CoreOperationError(f"workflow_{exc.code}", exc.message, details) from exc


def new_workflow(name: str) -> Dict[str, Any]:
    return _workflow(lambda core: core.new_workflow(name).document)


def check_workflow(document: Dict[str, Any]) -> Dict[str, Any]:
    """``document`` as Core reads it (CoreOperationError ``workflow_<code>``)."""
    return _workflow(lambda core: core.parse_workflow(document).document)


def read_workflow(path: str) -> Dict[str, Any]:
    """A workflow file. ``OSError`` when it cannot be read."""
    return _workflow(lambda core: core.load_workflow(path).document)


def write_workflow(document: Dict[str, Any], path: str) -> None:
    """Write a workflow file in one step. ``OSError`` when it cannot be written."""
    _workflow(lambda core: core.save_workflow(core.parse_workflow(document), path))


def workflow_catalog() -> Dict[str, Any]:
    """The port types and node kinds of a workflow. An operation's parameters and texts are in
    :func:`list_operations`; here are only its ports, engines and translations."""
    return _workflow(lambda core: {"port_types": core.port_types(), "nodes": core.describe_nodes()})


# -- loops: a node with a graph of its own inside ------------------------------------------------------------------

FOR_EACH = "for_each"


def every_node(document: Dict[str, Any]) -> Iterator[Tuple[Optional[str], Dict[str, Any]]]:
    """``(the loop it is in, the node)`` of each node, and of those inside loops."""
    for node in document["definition"]["nodes"]:
        yield None, node
        if node["kind"] == FOR_EACH:
            for inner in (node["config"].get("body") or {}).get("nodes", []):
                yield node["id"], inner


def _each_node(document: Dict[str, Any], change: Callable[[Dict[str, Any]], Dict[str, Any]]) -> Dict[str, Any]:
    """The workflow with ``change`` done to each node, and to those inside loops."""
    nodes = []
    for node in map(change, document["definition"]["nodes"]):
        body = node["config"].get("body") if node["kind"] == FOR_EACH else None
        if body:
            inside = {**body, "nodes": [change(inner) for inner in body.get("nodes", [])]}
            node = {**node, "config": {**node["config"], "body": inside}}
        nodes.append(node)
    return {**document, "definition": {**document["definition"], "nodes": nodes}}


def loop_document(document: Dict[str, Any], loop: str) -> Dict[str, Any]:
    """What is inside a loop, as a workflow of its own (Core ``loop_body``)."""
    return _workflow(lambda core: core.loop_body(core.parse_workflow(document), loop).document)


def with_loop_document(document: Dict[str, Any], loop: str, inside: Dict[str, Any]) -> Dict[str, Any]:
    """The workflow with what is inside a loop as in ``inside`` (see :func:`loop_document`)."""
    body = {key: inside["definition"][key] for key in ("nodes", "edges")}
    nodes = [{**node, "config": {**node["config"], "body": {**node["config"].get("body", {}), **body}}}
             if node["id"] == loop else node for node in document["definition"]["nodes"]]
    drawn = document.get("presentation", {})
    return {**document, "definition": {**document["definition"], "nodes": nodes},
            "presentation": {**drawn, "inside": {**drawn.get("inside", {}), loop: inside.get("presentation", {})}}}


def _graph_of(core: Any, document: Any, loop: Optional[str]) -> Any:
    """The workflow, or what is inside one of its loops."""
    parsed = core.parse_workflow(document)
    return parsed if loop is None else core.loop_body(parsed, loop)


# -- parameters: of the workflow, the project and the computer, and the values of one run --------------------------

def check_parameters(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Declarations of parameters as Core reads them (CoreOperationError ``workflow_<code>``)."""
    return _workflow(lambda core: core.parse_parameters(items))


OUTER_LEVELS = ("project", "global")  # where a workflow takes the value of a parameter that has none of its own


def usable_parameters(items: Any) -> List[Dict[str, Any]]:
    """The declarations of a list that nobody checked that are right, the first one of each name."""
    found: List[Dict[str, Any]] = []
    for item in items if isinstance(items, list) else []:
        try:
            found = check_parameters([*found, item])
        except CoreOperationError:
            continue
    return found


def parameter_values(document: Dict[str, Any], outside: Dict[str, Any],
                     given: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """What each parameter of a workflow is worth: ``id``, ``type``, ``value``, the ``level`` it comes from and, when
    it cannot be used, ``code`` and ``message``. ``given``: the values of one run. ``outside``: ``project_parameters``
    and ``global_parameters``."""
    values = _workflow(lambda core: core.parameter_values(core.parse_workflow(document), parameters=given, **outside))
    return [{**item.to_dict(), "code": item.code and f"workflow_{item.code}", "message": item.message}
            for item in values]


def with_parameter_values(document: Dict[str, Any], outside: Dict[str, Any], given: Optional[Dict[str, Any]] = None,
                          inherited: Optional[Collection[str]] = None) -> Dict[str, Any]:
    """The workflow with those values as its own. A parameter without a value that can be used stays as it is, and so
    does one that takes it from ``outside`` and is not one of ``inherited`` (``None``: all are)."""
    if not document["definition"].get("parameters") and not given:
        return document
    values = {item["id"]: item["value"] for item in parameter_values(document, outside, given)
              if item["level"] is not None and item["code"] is None
              and (inherited is None or item["level"] not in OUTER_LEVELS or item["id"] in inherited)}
    declared = [{**item, "default": values[item["id"]]} if item["id"] in values else item
                for item in document["definition"].get("parameters", [])]
    return {**document, "definition": {**document["definition"], "parameters": declared}}


def _node_steps(node: Dict[str, Any]) -> List[Dict[str, Any]]:
    """The steps a node carries: what a custom node runs, a subpipeline's pipeline and a source's history."""
    config = node["config"]
    if node["kind"] == "custom":
        steps = [{"function": config.get("operation"), "kwargs": config.get("kwargs")}]
    else:
        holder = config.get("pipeline" if node["kind"] == "subpipeline" else "definition")
        steps = holder.get("steps") if isinstance(holder, dict) else None
    return [step for step in steps if isinstance(step, dict) and isinstance(step.get("kwargs") or {}, dict)] \
        if isinstance(steps, list) else []


def collapse_workflow(document: Dict[str, Any], nodes: List[str], label: Optional[str],
                      loop: Optional[str] = None) -> Dict[str, Any]:
    """The workflow with a chain of nodes, which can be inside a ``loop``, as one subpipeline node: ``document`` and
    ``node_id``."""
    def collapse(core):
        made, node_id = core.collapse_to_subpipeline(_graph_of(core, document, loop), nodes, label=label)
        whole = made.document if loop is None else with_loop_document(document, loop, made.document)
        return {"document": whole, "node_id": node_id}

    return _workflow(collapse)


# -- nodes made from a component: a pipeline, a function or a macro of the project ----------------------------

def component_digest(content: Dict[str, Any]) -> str:
    """The identity of a version of a component."""
    return _workflow(lambda core: core.component_digest(content))


def component_type(content: Dict[str, Any]) -> str:
    return "pipeline" if "pipeline" in content else "macro" if content["operation"] == MACRO else "function"


def compare_components(before: Dict[str, Any], after: Dict[str, Any]) -> Dict[str, Any]:
    """What changes from a version to another one (Core ``compare_components``)."""
    return _workflow(lambda core: core.compare_components(before, after))


def resolve_components(document: Dict[str, Any], components: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """The workflow with its live nodes at the versions given, by component id."""
    return _workflow(lambda core: core.resolve_components(core.parse_workflow(document), components).document)


def use_component(document: Dict[str, Any], node_id: str, content: Dict[str, Any], component_id: Optional[str],
                  mode: str, name: Optional[str], loop: Optional[str] = None) -> Dict[str, Any]:
    """The workflow with a node, which can be inside a ``loop``, at a version of a component; without
    ``component_id``, with a copy of it."""
    made = _workflow(lambda core: core.use_component(_graph_of(core, document, loop), node_id, content,
                                                     component_id=component_id, mode=mode, name=name).document)
    return made if loop is None else with_loop_document(document, loop, made)


def component_content(node: Dict[str, Any]) -> Dict[str, Any]:
    """The part of what a node carries that comes from its component."""
    config = node["config"]
    if node["kind"] == "subpipeline":
        return {"pipeline": config.get("pipeline")}
    kwargs = config.get("kwargs") if isinstance(config.get("kwargs"), dict) else {}
    return {"operation": config.get("operation"),
            "kwargs": {key: value for key, value in kwargs.items() if key != "params"}}


def without_live_content(document: Dict[str, Any]) -> Dict[str, Any]:
    """The workflow as it is kept: a node that follows the latest version of something has no content of it."""
    def kept(node: Dict[str, Any]) -> Dict[str, Any]:
        if (node.get("component") or {}).get("mode") != "live":
            return node
        config = {key: value for key, value in node["config"].items()
                  if key not in ("pipeline", "operation", "kwargs")}
        kwargs = node["config"].get("kwargs")
        if isinstance(kwargs, dict) and "params" in kwargs:
            config["kwargs"] = {"params": kwargs["params"]}
        return {**node, "config": config}

    return _each_node(document, kept)


def with_live_content(document: Dict[str, Any], components: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """The workflow as it is shown: its live nodes have the version they run now, and still say they are live."""
    shown = resolve_components(document, components)
    for (_, node), (_, kept) in zip(every_node(shown), every_node(document)):
        if "component" in kept:
            node["component"] = kept["component"]
    return shown


def carried_files(document: Dict[str, Any]) -> List[Tuple[str, Dict[str, Any]]]:
    """``(name, entry)`` of the files a workflow keeps data in: the snapshots of its nodes, the datasets that its
    subpipelines and the histories of its sources read, and the source files that say which content they have. The
    ``path`` of each entry can be changed."""
    found: List[Tuple[str, Any]] = []
    for _, node in every_node(document):
        found.append((node.get("label") or node["id"], node.get("snapshot")))
        holder = node["config"].get("pipeline" if node["kind"] == "subpipeline" else "definition")
        datasets = holder.get("datasets") if isinstance(holder, dict) else None
        if node["kind"] == "source" and isinstance(holder, dict) and holder.get("sha256"):
            found.append((str(node["config"].get("source")), holder))
        found.extend(datasets.items() if isinstance(datasets, dict) else ())
    return [(name, entry) for name, entry in found if isinstance(entry, dict) and isinstance(entry.get("path"), str)]


def locate_sources(document: Dict[str, Any], base_dir: str) -> None:
    """Name by their full path the files the sources of a workflow say they read, relative to ``base_dir``."""
    for node in document["definition"]["nodes"]:
        config = node["config"]
        definition = config.get("definition")
        if node["kind"] != "source":
            continue
        if isinstance(definition, str):
            config["definition"] = str(real_path(Path(base_dir) / definition))
        elif isinstance(definition, dict) and isinstance(definition.get("path"), str):
            definition["path"] = str(real_path(Path(base_dir) / definition["path"]))


def live_document(document: Dict[str, Any], node_id: str) -> Dict[str, Any]:
    """The workflow with a node computed again instead of giving its snapshot."""
    return _workflow(lambda core: core.set_snapshot(core.parse_workflow(document), node_id, None).document)


BRANCH_NOT_CHOSEN = "branch_not_chosen"


def _refuse_left_out(result, node_id: str) -> None:
    """A node in a branch that no decision chose gave nothing, and running it again would not change that."""
    node = result.nodes.get(node_id)
    if node is not None and node.status == "skipped":
        decision = node.omitted_by["node"]
        raise CoreOperationError(BRANCH_NOT_CHOSEN, f"'{decision}' chose another branch: this step gives nothing now",
                                 {"node_id": node_id, "decision": decision})


def take_snapshot(result, node_id: str, folder: str, base_dir: str) -> Dict[str, Any]:
    """Keep what a node gave in a full run in ``folder``: the ``snapshot`` of the node, with its path from
    ``base_dir``."""
    _refuse_left_out(result, node_id)
    return _workflow(lambda core: core.take_snapshot(result, node_id, folder, base_dir=base_dir))


def publish_table(result, node_id: str, folder: str, allow_partial: bool) -> Dict[str, Any]:
    """Keep what a node or an output gave in a full run as a file of ``folder`` (Core ``publish_table``)."""
    _refuse_left_out(result, node_id)
    return _workflow(lambda core: core.publish_table(result, node_id, folder, allow_partial=allow_partial))


def node_fingerprint(document: Dict[str, Any], node_id: str, inputs: Dict[str, Any], base_dir: str) -> Optional[str]:
    """What tells the table a node gives now, as it is, from another one (``None``: that cannot be told)."""
    try:
        return _workflow(lambda core: core.node_fingerprint(core.parse_workflow(document), node_id, inputs=inputs,
                                                            base_dir=base_dir, live=False))
    except CoreOperationError:  # the graph has a problem, and it says it
        return None


def note_artifact(result, artifact: Dict[str, Any]) -> None:
    """Note in a run something that was made from it."""
    result.artifacts.append(artifact)


def snapshot_states(document: Dict[str, Any], inputs: Dict[str, Any], base_dir: str) -> Dict[str, Dict[str, Any]]:
    """``outdated`` (``None``: it cannot be told) and ``missing`` of the snapshot of each frozen node."""
    return _workflow(lambda core: {
        node_id: {"outdated": state.outdated, "missing": state.missing} for node_id, state in
        core.snapshot_states(core.parse_workflow(document), inputs=inputs, base_dir=base_dir).items()})


def source_fingerprint(source: Dict[str, Any]) -> Optional[str]:
    """The fingerprint of what a source node with that input gives."""
    def fingerprint(core):
        document = core.new_workflow("source").document
        document["definition"]["nodes"] = [{"id": "s", "kind": "source", "config": {"source": "s"}}]
        return core.node_fingerprint(core.parse_workflow(document), "s", inputs={"s": source})

    return _workflow(fingerprint)


def file_sha256(path: str) -> str:
    """The hash of a file (``OSError`` when it cannot be read)."""
    from databroom.core.snapshots import file_sha256 as core_hash

    return core_hash(path)


def inspect_workflow(document: Dict[str, Any]) -> Dict[str, Any]:
    """What stops the graph from running (``issues``, coded like the errors), the ports of each node that can tell
    them (``ports``), what each one can take from somewhere else (``bindings``: ``params`` with their ``types``, and
    ``names`` of its expressions), the users' functions its nodes carry that this computer does not trust
    (``untrusted``) and what does not stop it but may not be what was meant (``notices``, as the issues). What is about
    a node inside a loop names the loop in ``node_id`` and that node in ``inside`` (or a connection in there, in
    ``inside_edge``); ``inside`` of the answer has the same of each loop by itself, where those are the ones of its own
    nodes."""
    def inspect(core):
        parsed = core.parse_workflow(document)
        problems, notices = core.check_graph(parsed), core.graph_notices(parsed)
        whole = {**_parts(core, parsed.nodes), "issues": [_told(item) for item in problems],
                 "notices": [_told(item, values=list(item.values)) for item in notices], "inside": {}}
        for loop in parsed.nodes:
            if loop["kind"] != FOR_EACH:
                continue
            parts = _parts(core, core.loop_body(parsed, loop["id"]).nodes)
            whole["inside"][loop["id"]] = {
                **parts, "issues": [_told(item, loop["id"]) for item in problems if _is_inside(item, loop["id"])],
                "notices": [_told(item, loop["id"], values=list(item.values)) for item in notices
                            if _is_inside(item, loop["id"])]}
            if "snapshot" not in loop:  # its inside is not run
                whole["untrusted"].extend({**code, "node_id": loop["id"], "inside": code["node_id"]}
                                          for code in parts["untrusted"])
        return whole

    return _workflow(inspect)


def _parts(core: Any, nodes: Any) -> Dict[str, Any]:
    """The ports, what can be taken from somewhere else and the code to confirm of the nodes of a graph."""
    ports, bindings = {}, {}
    for node in nodes:
        # each on its own: a condition being written has no valid configuration, but it has names to give a value to
        for found, tell in ((ports, core.node_ports), (bindings, core.node_bindings)):
            try:
                found[node["id"]] = tell(node)
            except core.WorkflowError:  # check_graph reports it
                pass
    return {"ports": ports,
            "bindings": {node_id: item for node_id, item in bindings.items() if item["params"] or item["names"]},
            "untrusted": [{"node_id": node["id"], **code} for node in nodes if "snapshot" not in node  # not run
                          for code in untrusted_functions(_node_steps(node))]}


def _is_inside(problem: Any, loop: str) -> bool:
    return problem.node_id == loop and (problem.inside is not None or problem.inside_edge is not None)


def _told(problem: Any, loop: Optional[str] = None, **details: Any) -> Dict[str, Any]:
    """A problem of a graph as the interface gets it; with ``loop``, as one of the graph inside it."""
    about = {"node_id": problem.node_id, "edge_id": problem.edge_id, "inside": problem.inside,
             "inside_edge": problem.inside_edge}
    message = problem.message
    if loop is not None:
        about = {"node_id": problem.inside, "edge_id": problem.inside_edge, "inside": None, "inside_edge": None}
        message = message.removeprefix(f"Inside '{loop}': ")
    found = {"code": f"workflow_{problem.code}", "message": message, **about}
    return {**found, "details": details} if details else found


# -- bundles: a workflow, or a whole project, in one file -----------------------------------------------------------

BUNDLE_SUFFIX = ".broomflow"
DATA_FILE, SNAPSHOT_FILE = "data", "snapshot"  # the roles of the files a workflow names (Core named_files)


def named_files(document: Dict[str, Any]) -> List[Any]:
    """Every place where a workflow names a file with data (Core ``NamedFile``: ``role``, ``name``, ``node``, ``entry``,
    whose ``path`` can be changed, and ``needed``)."""
    return _workflow(lambda core: core.named_files(document))


def workflow_files(document: Dict[str, Any], base_dir: str) -> List[Dict[str, Any]]:
    """The files a bundle of a workflow could have (Core ``workflow_files``)."""
    return _workflow(lambda core: core.workflow_files(core.parse_workflow(document), base_dir=base_dir))


def bundle_workflow(document: Dict[str, Any], path: str, base_dir: str, data: bool, snapshots: bool,
                    extra: Dict[str, Tuple[str, bytes]], overwrite: bool) -> Any:
    """Write the bundle of a workflow. ``extra``: other files, ``{path inside: (role, content)}``. ``OSError`` when it
    cannot be written."""
    return _workflow(lambda core: core.bundle_workflow(
        core.parse_workflow(document), path, base_dir=base_dir, data=data, snapshots=snapshots,
        extra=[core.BundleItem(inside, role, content) for inside, (role, content) in extra.items()],
        written_by=written_by(), overwrite=overwrite, cancel=function_runner.cancelled))


def read_bundle(path: str) -> Any:
    """What a bundle holds (Core ``Bundle``), without taking anything out. ``OSError`` when it cannot be read."""
    return _workflow(lambda core: core.read_bundle(path))


def bundled_workflow(bundle: Any) -> Dict[str, Any]:
    return _workflow(lambda core: core.bundled_workflow(bundle).document)


def extract_bundle(path: str, folder: str) -> Any:
    """Take what a bundle has out to a new or empty folder, checked. ``OSError`` when it cannot be written."""
    return _workflow(lambda core: core.extract_bundle(path, folder, cancel=function_runner.cancelled))


def write_bundle(path: str, items: List[Tuple[str, str, Any, Optional[str]]], **about: Any) -> Any:
    """Write a bundle that is not of a workflow. ``items``: ``(path inside, role, content, sha256)``, whose content is
    bytes or the path of a file. ``about``: ``kind``, ``name``, ``main``, ``requires``, ``functions``, ``python``,
    ``packages`` and ``overwrite`` of Core ``write_bundle``. ``OSError`` when it cannot be written."""
    return _workflow(lambda core: core.write_bundle(
        path, [core.BundleItem(*item) for item in items], written_by=written_by(), cancel=function_runner.cancelled,
        **about))


def bundle_path(folder: str, name: str, taken: List[str]) -> str:
    """A name inside a bundle that is right on every system and is not in ``taken``."""
    return _workflow(lambda core: core.bundle_path(folder, name, taken))


def bundle_name_problem(path: Any) -> Optional[str]:
    """Why a name cannot be one of a bundle (``None``: it can)."""
    return _workflow(lambda core: core.name_problem(path))


def functions_in(document: Dict[str, Any]) -> List[Dict[str, Any]]:
    """The users' functions a workflow carries anywhere, each code once: ``name``, ``source``, ``sha256`` and whether
    this computer trusts it (``trusted``)."""
    return described_functions([step for _, node in every_node(document) for step in _node_steps(node)])


def described_functions(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [{**{key: code[key] for key in ("name", "source", "sha256")},
             "trusted": trust.is_function_trusted(code["sha256"])} for code in own_functions(steps)]


def used_packages(sources: List[str]) -> List[Dict[str, Any]]:
    """The packages that Python code imports, and those of the app, with the versions there are here."""
    return _workflow(lambda core: core.used_packages(sources))


def installed_packages(packages: Any) -> List[Dict[str, Any]]:
    """The packages a bundle was used with: ``name``, ``version`` there and the one that is ``installed`` here."""
    found = []
    for item in packages:
        if isinstance(item, dict) and isinstance(item.get("name"), str):
            try:
                here: Optional[str] = version(item["name"])
            except (PackageNotFoundError, ValueError):
                here = None
            theirs = item.get("version")
            found.append({"name": item["name"], "version": theirs if isinstance(theirs, str) else None,
                          "installed": here})
    return found


# ---------------------------------------------------------------------------
# The user's own functions (Core custom): read without running them, run in another process
# ---------------------------------------------------------------------------

OWN_FUNCTION = "custom_function"  # Core's operation: the step carries the name, the code and the values
UNTRUSTED = "untrusted_code"
CANCELLED = "task_cancelled"  # the task that ran the steps was cancelled: it stopped between two of them
STOPPED = ("function_cancelled", "function_timed_out", CANCELLED)


def read_function(source: str) -> Dict[str, Any]:
    """What the text of a function says about it, like an operation of :func:`list_operations`, with its
    ``engine``, ``source`` (as it is kept) and ``sha256``. The text is never run. ``invalid_function`` says why it
    cannot be an operation and the ``line``."""
    from databroom.core import custom

    try:
        definition = custom.read_definition(source)
    except custom.DefinitionError as exc:
        raise CoreOperationError("invalid_function", exc.reason, {"line": exc.line}) from exc
    item = definition.describe()
    item.update({"source": definition.source, "category_label": "", "deprecated_by": None})
    return item


def function_digest(source: str) -> str:
    """SHA-256 of the text of a function, as :func:`read_function` gives it."""
    from databroom.core import custom

    return custom.digest(source)


def runs_functions(steps: List[Dict[str, Any]]) -> bool:
    """Whether one of the enabled ``steps`` runs a function of the user."""
    return any(step.get("function") == OWN_FUNCTION and step.get("enabled", True) for step in steps)


def own_functions(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The users' functions ``steps`` run, each code once: ``{"name", "source", "sha256", "steps"}`` (positions)."""
    from databroom.core import custom

    return custom.code_in_steps(steps)


def untrusted_functions(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The ones of the enabled ``steps`` this computer does not trust yet: ``{"name", "source", "sha256"}``."""
    enabled = [step for step in steps if step.get("enabled", True)]
    return [{key: code[key] for key in ("name", "source", "sha256")} for code in own_functions(enabled)
            if not trust.is_function_trusted(code["sha256"])]


def untrusted_in_nodes(document: Dict[str, Any], nodes: List[str],
                       inputs: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """:func:`untrusted_functions` of all that these nodes run, with what is inside the loops and the history of the
    datasets they read (``inputs``). A frozen one runs nothing."""
    steps = [step for source in inputs.values() for step in source["steps"]]
    frozen = {node["id"] for node in document["definition"]["nodes"] if "snapshot" in node}
    for loop, node in every_node(document):
        if (loop or node["id"]) in nodes and "snapshot" not in node and loop not in frozen:
            steps.extend(_node_steps(node))
    return untrusted_functions(steps)


def updated_function(kwargs: Dict[str, Any], source: str) -> Dict[str, Any]:
    """The parameters of a step that runs a function, with other code: the values of the fields that still exist
    are kept. ``missing_values`` when a new field needs one."""
    item = read_function(source)
    return {"name": item["name"], "source": item["source"], "params": _kept_params(kwargs, item)}


def _kept_params(kwargs: Dict[str, Any], item: Dict[str, Any]) -> Dict[str, Any]:
    old = kwargs.get("params") or {}
    params = {param["name"]: old[param["name"]] for param in item["params"] if param["name"] in old}
    missing = [(param.get("ui") or {}).get("label", param["name"]) for param in item["params"]
               if param["required"] and params.get(param["name"]) is None]
    if missing:
        raise CoreOperationError("missing_values", f"These fields need a value: {', '.join(missing)}",
                                 {"fields": missing})
    return params


# ---------------------------------------------------------------------------
# Macros (Core macros): several steps saved as one operation, without code
# ---------------------------------------------------------------------------

MACRO = "macro"  # Core's operation: the step carries the macro's document and the values of its fields


def read_macro(document: Any) -> Dict[str, Any]:
    """A macro as an operation of :func:`list_operations`, with its ``steps``, ``definition`` (the document, as it is
    kept) and ``sha256``. ``example`` has what the steps it was made from used in each field. ``invalid_macro`` says
    why it cannot be used."""
    from databroom.core import macros

    try:
        macro = macros.read_macro(document)
    except registry.OperationError as exc:
        raise CoreOperationError("invalid_macro", str(exc)) from exc
    definition = macro.document
    example = {}
    for param, entry in zip(macro.params, definition["fields"]):
        place = entry["targets"][0]
        value = definition["steps"][place["step"]]["kwargs"].get(place["param"])
        if param.kind in ("column", "new_column") and isinstance(value, list):
            value = value[0] if len(value) == 1 else None
        if value is not None:
            example[param.name] = value
    item = macro.describe()
    item.update({"definition": definition, "sha256": _macro_digest(definition), "example": example,
                 "category_label": "", "deprecated_by": None})
    return item


def _macro_digest(definition: Dict[str, Any]) -> str:
    """SHA-256 of a macro's document, whatever the order or the spaces of its file."""
    return hashlib.sha256(json.dumps(definition, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def macro_problems(steps: List[Dict[str, Any]]) -> List[Optional[str]]:
    """Per step, why it cannot be part of a macro (a key of Core ``macros.PROBLEMS``) or ``None``."""
    from databroom.core import macros

    return [macros.step_problem(step) for step in steps]


def macro_draft(steps: List[Dict[str, Any]], fields: Optional[List[Dict[str, Any]]] = None,
                columns: Optional[List[str]] = None) -> Dict[str, Any]:
    """What a macro made of ``steps`` can ask for: ``{"steps", "fields"}``, every parameter in one field with its
    ``value``, its schema (``param``), its ``targets`` and whether it is asked (``ask``).

    ``fields``: the ones an existing macro asks for; nothing else is asked then. For a new one (``None``) it is the
    advice: the columns, unless they are not among ``columns`` (where the first step runs), because the macro makes
    them."""
    from databroom.core import macros

    steps = [{"function": step["function"],
              "kwargs": registry.get(step["function"]).bind(list(step.get("args") or []),
                                                            dict(step.get("kwargs") or {}))}
             for step in steps]
    drafts: List[Dict[str, Any]] = []
    for entry in fields or []:
        place = entry["targets"][0]
        value = entry.get("default")
        if value is None:
            value = steps[place["step"]]["kwargs"].get(place["param"])
        drafts.append({"name": entry["name"], "label": entry["label"], "ask": True, "value": value,
                       "targets": entry["targets"]})
    taken = {(target["step"], target["param"]) for draft in drafts for target in draft["targets"]}
    names = {draft["name"] for draft in drafts}
    for proposal in macros.propose_fields(steps):
        targets = [target for target in proposal["targets"] if (target["step"], target["param"]) not in taken]
        if not targets:
            continue
        name, number = proposal["name"], 2
        while name in names:
            name, number = f"{proposal['name']}_{number}", number + 1
        names.add(name)
        value = proposal["value"]
        ask = fields is None and proposal["ask"]
        if ask and columns is not None:
            ask = set([value] if isinstance(value, str) else value) <= set(columns)
        drafts.append({"name": name, "label": None, "ask": ask, "value": value, "targets": targets})
    drafts.sort(key=lambda draft: _position_of(steps, draft["targets"][0]))
    for draft, param in zip(drafts, _macro_params(steps, drafts)):
        draft["param"] = param
    return {"steps": steps, "fields": drafts}


def _position_of(steps: List[Dict[str, Any]], target: Dict[str, Any]) -> Tuple[int, int]:
    """Where a parameter is, to show the fields in the order of the steps and of their forms."""
    names = registry.get(steps[target["step"]]["function"]).param_names
    return target["step"], names.index(target["param"])


def _macro_params(steps: List[Dict[str, Any]], fields: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The schema of each field as the steps see it: ``required`` when one of them needs a value, else with the
    ``default`` of its parameter."""
    from databroom.core import macros

    macro = macros.read_macro({"name": "draft", "steps": steps, "fields": [
        {"name": field["name"], "targets": field["targets"]} for field in fields]}) if steps else None
    schemas = []
    for param, field in zip(macro.params if macro else [], fields):
        sources = [registry.get(steps[target["step"]]["function"]).param(target["param"])
                   for target in field["targets"]]
        required = any(source.required for source in sources)
        schemas.append({**param.to_dict(), "ui": sources[0].ui, "required": required,
                        "default": None if required else sources[0].default})
    return schemas


def build_macro(name: str, title: str, description: str, steps: List[Dict[str, Any]],
                fields: List[Dict[str, Any]]) -> Dict[str, Any]:
    """The macro (as :func:`read_macro`) with the values the user gave to the fields of a draft: ``{"name", "label",
    "ask", "targets", "value"}``, where the ``value`` ``None`` is the one the operation has by default.

    A field that is asked starts with its value, and can be left empty when its operation allows it. Columns have no
    default value: another table may not have them."""
    from databroom.core import macros

    try:
        draft = macros.read_macro({"name": name, "steps": steps, "fields": [
            {"name": field["name"], "targets": field["targets"]} for field in fields]})
        params = _macro_params(steps, fields)
        filled = [{"function": function, "kwargs": kwargs}
                  for function, kwargs in draft.expand({field["name"]: field.get("value") for field in fields})]
    except registry.OperationError as exc:
        raise CoreOperationError("invalid_macro", str(exc)) from exc
    asked, missing = [], []
    for field, param in zip(fields, params):
        value, label = field.get("value"), field.get("label") or field["name"]
        for target in field["targets"]:
            had = steps[target["step"]]["kwargs"]
            if (value is None and had.get(target["param"], "") is not None) or \
                    (target["param"] not in had and json.dumps(value) == json.dumps(param["default"])):
                filled[target["step"]]["kwargs"].pop(target["param"], None)  # not given: the operation's default
        if value is None and param["required"] and not field.get("ask"):
            missing.append(label)
        if field.get("ask"):
            entry = {"name": field["name"], "label": label, "targets": field["targets"]}
            if value is not None and param["kind"] not in ("column", "columns"):
                entry["default"] = value
            elif param["nullable"] and not param["required"]:
                entry["default"] = None
            asked.append(entry)
    if missing:
        raise CoreOperationError("missing_values", f"These fields need a value: {', '.join(missing)}",
                                 {"fields": missing})
    return read_macro({"name": name, "title": title, "description": description, "steps": filled, "fields": asked})


def own_macros(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The macros ``steps`` run: ``{"name", "title", "sha256", "steps"}`` (positions)."""
    found: Dict[str, Dict[str, Any]] = {}
    for index, step in enumerate(steps):
        if step.get("function") != MACRO:
            continue
        try:
            item = read_macro((step.get("kwargs") or {}).get("definition"))
        except CoreOperationError:
            continue
        macro = found.setdefault(item["sha256"], {"name": item["name"], "title": item["title"],
                                                  "sha256": item["sha256"], "steps": []})
        macro["steps"].append(index)
    return list(found.values())


def updated_macro(kwargs: Dict[str, Any], definition: Dict[str, Any]) -> Dict[str, Any]:
    """The parameters of a step that runs a macro, with another version of it. As in :func:`updated_function`; what
    the macro had written in its steps and now asks for keeps the value it had."""
    from databroom.core import macros

    item = read_macro(definition)
    old = dict(kwargs.get("params") or {})
    try:
        before = macros.read_macro(kwargs.get("definition")).expand(old)
    except registry.OperationError:
        before = []
    if [function for function, _ in before] == [step["function"] for step in item["steps"]]:
        for param, entry in zip(item["params"], item["definition"]["fields"]):
            place = entry["targets"][0]
            value = before[place["step"]][1].get(place["param"])
            if param["kind"] in ("column", "new_column") and isinstance(value, list):
                value = value[0] if len(value) == 1 else None
            if param["required"] and param["name"] not in old and value is not None:
                old[param["name"]] = value
    return {"definition": definition, "params": _kept_params({"params": old}, item)}


def _run_function(df, source: str, params: Dict[str, Any], name: str):
    """How Core runs the users' functions here: only code trusted on this computer, always in another process."""
    from databroom.core import custom

    if not trust.is_function_trusted(custom.digest(source)):
        raise custom.CodeNotAllowedError(name, source)
    try:
        return functions.run(df, source, params, name).table
    except FunctionFailed as exc:
        raise custom.CustomFunctionError(exc.message, exc.line, exc.details) from exc


def _runs_steps(function):
    """For what runs steps: the ones of the user go through :func:`_run_function` (Core refuses them otherwise)."""
    @functools.wraps(function)
    def wrapper(*args, **kwargs):
        from databroom.core import custom

        with custom.use_runner(_run_function):
            return function(*args, **kwargs)
    return wrapper


def _failure(exc: BaseException) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
    """``(code, details)`` when a step failed because of a user's function (``(None, None)`` otherwise)."""
    from databroom.core import custom

    cause: Optional[BaseException] = exc
    while cause is not None:
        if isinstance(cause, custom.CodeNotAllowedError):
            return UNTRUSTED, {"functions": [{"name": cause.name, "source": custom.normalize_source(cause.source),
                                              "sha256": custom.digest(cause.source)}]}
        if isinstance(cause, FunctionStopped):
            return cause.code, {"name": cause.name, "seconds": cause.seconds}
        if isinstance(cause, custom.CustomFunctionError):
            return "function_failed", {"reason": cause.reason, "line": cause.line, "traceback": cause.details}
        cause = cause.__cause__
    return None, None


def _step_error(exc: Exception, code: str, message: Optional[str] = None) -> CoreOperationError:
    own, details = _failure(exc)
    return CoreOperationError(own or code, str(exc) if message is None else message, details)


def plan_workflow(document: Dict[str, Any], scope: str, targets) -> List[str]:
    """The nodes a run of that scope would go through."""
    return _workflow(lambda core: list(core.plan_nodes(core.parse_workflow(document), scope=scope, targets=targets)))


INHERIT = "inherit"  # an engine left to the next level


def workflow_engines(document: Dict[str, Any], default: Optional[str],
                     dataset_engines: Dict[str, Optional[str]]) -> Dict[str, Dict[str, Optional[str]]]:
    """The engine set for each node and where (``level``: node, dataset, workflow, default or ``None``)."""
    return _workflow(lambda core: {
        node_id: {"engine": choice.engine, "level": choice.level}
        for node_id, choice in core.resolve_engines(core.parse_workflow(document), default_engine=default,
                                                    dataset_engines=dataset_engines).items()})


def loop_engines(document: Dict[str, Any], loop: str,
                 around: Dict[str, Optional[str]]) -> Dict[str, Dict[str, Optional[str]]]:
    """:func:`workflow_engines` of the nodes inside a loop. ``around``: that of the loop, which is the one of those that
    set none (``level`` ``loop`` when the loop itself sets it)."""
    inherited = {**around, "level": "loop" if around["level"] == "node" else around["level"]}
    return _workflow(lambda core: {
        node_id: {"engine": choice.engine, "level": choice.level} if choice.level == "node" else inherited
        for node_id, choice in core.resolve_engines(_graph_of(core, document, loop)).items()})


def working_engine(engine: str, inputs: List[str]) -> str:
    """The engine a node works in, from the one set for it and those of its inputs, in order."""
    return _workflow(lambda core: core.working_engine(engine, inputs))


def workflow_digest(document: Dict[str, Any]) -> str:
    """Identity of what a workflow computes (positions, notes and names are not part of it)."""
    return _workflow(lambda core: core.semantic_digest(core.parse_workflow(document)))


def workflow_node_digests(document: Dict[str, Any], loop: Optional[str] = None) -> Dict[str, str]:
    """Identity of what each node computes, with all it depends on: another one after a change means an old result.
    ``loop``: of the nodes inside it, which depend on what it goes over too."""
    def digests(core):
        if loop is None:
            return core.node_digests(core.parse_workflow(document))
        empty = {"definition": {"nodes": [], "edges": []}}
        around = core.node_digests(core.parse_workflow(with_loop_document(document, loop, empty)))[loop]
        return {node_id: f"{around} {own}" for node_id, own in
                core.node_digests(_graph_of(core, document, loop)).items()}

    return _workflow(digests)


def workflow_descendants(document: Dict[str, Any], nodes, loop: Optional[str] = None) -> List[str]:
    return _workflow(lambda core: sorted(core.descendants(_graph_of(core, document, loop), nodes)))


def workflow_cache(folder: str, limits: Dict[str, Any], key: bytes):
    """Core's results kept between the runs of a project: in memory and, signed with ``key``, in ``folder``."""
    def make(core):
        return core.MemoryCache(disk=core.DiskCache(folder, secret=key))
    cache = _workflow(make)
    limit_cache(cache, limits)
    return cache


def limit_cache(cache, limits: Dict[str, Any]) -> None:
    """The general limits, also for what is already kept."""
    cache.max_bytes = int(limits["memory_mb"] * 1024 * 1024)
    cache.disk.max_bytes = int(limits["disk_mb"] * 1024 * 1024)
    cache.shrink()


def cache_usage(cache) -> Dict[str, Any]:
    return {"memory_bytes": cache.size_bytes, "disk": cache.disk.usage()}


def empty_cache(cache) -> None:
    cache.clear()
    cache.disk.clear()


@_runs_steps
def run_workflow(document: Dict[str, Any], **options):
    """Core ``run_workflow`` on a document; the users' functions run as in any step. Only the tables of its results
    are held: the others are there while the cache has them. Returns an opaque result."""
    return _workflow(lambda core: core.run_workflow(core.parse_workflow(document), keep="results", **options))


@_runs_steps
def run_round(document: Dict[str, Any], loop: str, **options):
    """Core ``run_round``: one round of a loop, to see what each node inside gives. Returns an opaque result."""
    return _workflow(lambda core: core.run_round(core.parse_workflow(document), loop, **options))


def run_kept(result, node_id: str) -> Optional[str]:
    """Where the rows a node gave are: ``result``, ``memory``, ``disk`` or ``None`` (they have to be computed)."""
    return result.kept(node_id)


def run_id(result) -> str:
    return result.run_id


def run_status(result) -> str:
    return result.status


def run_loop(result) -> Optional[str]:
    """The loop that a run of :func:`run_round` looked inside."""
    return result.loop["node"] if result.loop is not None else None


def run_files(result) -> List[str]:
    return list(result.source_files)


def run_data(result) -> Dict[str, Any]:
    """A run as the interface gets it. A node that failed says why like a failing step does."""
    from databroom.core.snapshots import SnapshotError

    data = result.to_dict()
    for node in data["nodes"]:
        if node["code"] is None:
            continue
        error = result.nodes[node["node_id"]].error
        code, details = _failure(error)
        if node["snapshot"] is not None and isinstance(error, (OSError, SnapshotError)):
            code = f"workflow_snapshot_{'missing' if isinstance(error, FileNotFoundError) else 'changed'}"
        elif result.loop is None and node["node_id"] in result.sources and isinstance(error, FileNotFoundError):
            code = "source_missing"
        node["code"] = code or f"workflow_{node['code']}"
        node["details"] = details
    return data


def read_as_it_is(result, node_id: str) -> bool:
    """Whether a source read its files as they are now."""
    node = result.nodes[node_id]
    return node.status == "success" and node.fallback is None and all(
        file["bytes"] is not None and _file_now(file["path"]) == (file["bytes"], file["modified"])
        for file in result.sources[node_id]["files"])


def _file_now(path: str) -> Optional[Tuple[int, str]]:
    try:
        stat = os.stat(path)
    except OSError:
        return None
    return stat.st_size, datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(timespec="milliseconds")


def run_rows(result, node_id: str, offset: int, limit: int, port: Optional[str] = None,
             round_number: Optional[int] = None) -> Dict[str, Any]:
    """A window of the rows a node gave, as JSON values. Of a loop, by which of its outputs (``port``; the first table
    without it), and only those of one of its rounds."""
    window = _workflow(lambda core: result.data(node_id, offset, limit, port=port, round_number=round_number))
    node = result.nodes[node_id]
    columns, total = node.columns, node.rows
    if node.outputs is not None:
        tables = [name for name, item in node.outputs.items() if item["type"] == "dataset"]
        port = next((name for name in tables if port in (None, name, node.outputs[name]["name"])), tables[0])
        columns, total = node.outputs[port]["columns"], node.outputs[port]["rows"]
    if round_number is not None:
        total = next(item["rows"][port] for item in node.rounds["ran"] if item["number"] == round_number)
    return {"columns": columns, "rows": _json_rows(window), "total": total, "offset": offset, "sample": node.sample}


def run_columns(result, node_id: str, port: str) -> Optional[List[Dict[str, Any]]]:
    """The columns of what a node gave by one of its outputs (``None``: it gave nothing). The tables of a loop, and the
    report of an ``assert``, are other ones than the one its rows are of."""
    node = result.nodes.get(node_id)
    if node is not None and node.outputs is not None:
        return node.outputs.get(port, {}).get("columns")
    if node is None or port != "report" or node.checks is None:
        return None if node is None else node.columns
    return _workflow(lambda core: [{"name": column["name"], "dtype": column["dtype"]}
                                   for column in _columns(result.data(node_id, port=port))])


def run_left_out(result, node_id: str) -> bool:
    """Whether a node did not run because a decision chose another branch."""
    return node_id in result.nodes and result.nodes[node_id].status == "skipped"


def run_failing_rows(result, node_id: str, check: int, columns: Optional[str], offset: int,
                     limit: int) -> Dict[str, Any]:
    """A window of the rows that do not meet a rule of an ``assert`` (Core ``failing_rows``), as :func:`run_rows`."""
    from databroom.core import engine as eng

    found = _workflow(lambda core: result.failing_rows(node_id, check, columns))
    window = found.slice(offset, limit) if eng.is_polars(found) else found.iloc[offset:offset + limit]
    return {"columns": _columns(found), "rows": _json_rows(window), "total": eng.shape(found)[0], "offset": offset,
            "sample": result.nodes[node_id].sample}


def run_profile(result, node_id: str, top: int, port: Optional[str] = None,
                round_number: Optional[int] = None) -> Dict[str, Any]:
    """Schema and statistics of the rows a node gave (see :func:`run_rows`)."""
    table = _workflow(lambda core: result.data(node_id, port=port, round_number=round_number))
    return dict(profile(table, top), sample=result.nodes[node_id].sample)


def read_whole(file_type: Optional[str]) -> bool:
    """Whether the first rows of a file of that type cost as much as all of them."""
    return file_type in ("excel", "json", "pickle")


def without_retries(document: Dict[str, Any]) -> Dict[str, Any]:
    """The workflow with nothing tried again, for what cannot wait."""
    return _each_node(document, lambda node: dict(node, on_error={**node["on_error"], "retries": 0})
                      if node.get("on_error") else node)


def publish_run(result, targets: Dict[str, str], overwrite: bool, protected: List[str], cancel,
                allow_partial: bool = False) -> Dict[str, str]:
    """Core ``publish_outputs``: only a complete run, never over ``protected`` files or the ones it read."""
    return _workflow(lambda core: core.publish_outputs(result, targets, overwrite=overwrite,
                                                       protected_paths=protected, cancel=cancel,
                                                       allow_partial=allow_partial))


def first_rows(frame, limit: int) -> Tuple[Any, int]:
    """``(table, total)``: a copy of the first ``limit`` rows of the frame's data and how many it has."""
    from databroom.core import engine as eng

    df = frame.get_df()
    return eng.copy_df(eng.head(df, limit)), eng.shape(df)[0]


def try_function(table, total: int, source: str, params: Dict[str, Any], shown_rows: int) -> Dict[str, Any]:
    """Run a function twice on ``table`` (some rows of a dataset of ``total``) and report how it went: the
    ``result`` (first ``shown_rows`` rows) or the ``error`` (``{"code", "message", "line", "traceback"}``), what it
    printed and whether both runs gave the same (``stable``; ``None``: the second one was not finished)."""
    from databroom.core import custom
    from databroom.core import engine as eng

    definition = custom.read_definition(source)
    data = {"sample_rows": eng.shape(table)[0], "total_rows": total, "engine": definition.engine,
            "data_engine": eng.detect_backend(table), "result": None, "error": None, "output": "", "stable": None}
    started = time.monotonic()
    try:
        values = custom.prepare_step(table, {"name": definition.name, "source": source, "params": params})["params"]
        with function_runner.time_limit(function_runner.PREVIEW_LIMIT):
            first = functions.run(table, definition.source, values, definition.name)
        df = first.table
    except FunctionFailed as exc:
        data["error"] = {"code": "function_failed", "message": exc.message, "line": exc.line, "traceback": exc.details}
        data["output"] = exc.output
        return data
    except FunctionStopped as exc:
        data["error"] = {"code": exc.code, "message": str(exc), "line": None, "traceback": "", "seconds": exc.seconds}
        data["output"] = exc.output
        return data
    except registry.OperationError as exc:
        data["error"] = {"code": "operation_failed", "message": str(exc), "line": None, "traceback": ""}
        return data
    finally:
        data["elapsed"] = round(time.monotonic() - started, 2)
    data["output"] = first.output
    rows, cols = eng.shape(df)
    data["result"] = {"total_rows": rows, "total_columns": cols, "columns": _columns(df),
                      "rows": _json_rows(eng.head(df, shown_rows))}
    left = int(function_runner.PREVIEW_LIMIT - data["elapsed"])
    if left > 0:
        try:
            with function_runner.time_limit(left):
                again = functions.run(table, definition.source, values, definition.name)
            data["stable"] = custom.same_table(first.table, again.table)
        except FunctionFailed:
            data["stable"] = False
        except FunctionStopped:
            pass
    return data


PROFILE_TEXT_CHARS = 200  # longest text of a profile value sent to the interface

# Pickle files can run code when they are loaded: never in this process, see convert_pickle
PICKLE = "pickle"
_EXCLUDED_TYPES = {PICKLE}


def importable_extensions() -> Dict[str, str]:
    """File extension -> Core file type, for the files the GUI can import."""
    from databroom.core import file_io

    return dict(file_io.EXTENSION_TO_TYPE)


def file_type_of(path: str) -> Optional[str]:
    from pathlib import Path

    return importable_extensions().get(Path(path).suffix.lower())


def scan_folder(path: str, recursive: bool, limit: int, stop: Callable[[], bool]) -> Dict[str, Any]:
    """The files of a folder the GUI can import (Core ``folders.scan_folder``), at most ``limit`` and until ``stop()``.
    No file is opened."""
    from databroom.core import folders

    scan = folders.scan_folder(path, recursive=recursive, limit=limit, stop=stop)
    return {
        "path": scan.folder,
        "files": [{"name": file.name, "path": file.path, "relative_path": file.relative_path,
                   "file_type": file.file_type, "size": file.size_bytes, "modified": file.modified}
                  for file in scan.files],
        "truncated": scan.truncated,
        "unreadable": scan.unreadable,
    }


def text_separators(path: str) -> Dict[str, Optional[str]]:
    """Of a delimited text file: the ``separator`` Core uses when none is chosen and the one ``detected`` in its first
    lines (``None`` when there is none, as in a file with one column, or they cannot be read)."""
    from databroom.core import file_io

    try:
        used = file_io.default_separator(path) or ","
        return {"separator": used, "detected": file_io.sniff_separator(path, default="") or None}
    except OSError:
        return {"separator": ",", "detected": None}


def convert_pickle(path: str, target: str) -> List[str]:
    """Write the table of a pickle file the user trusts as the Parquet file ``target``, in another process. Returns the
    columns that became text because Parquet cannot hold their values together."""
    from pathlib import Path

    try:
        return functions.convert_pickle(Path(path), Path(target))
    except FunctionStopped as exc:
        raise CoreOperationError(exc.code, str(exc), {"name": exc.name, "seconds": exc.seconds}) from exc
    except FunctionFailed as exc:
        raise CoreOperationError("load_failed", exc.message) from exc


def count_rows(path: str, file_type: str, read_options: Dict[str, Any]) -> Optional[int]:
    """Rows of a file without loading it (Core ``file_io.count_rows``); ``None`` when that is not possible."""
    from databroom.core import file_io

    return file_io.count_rows(path, file_type=file_type, **read_options)


def load(path: str, file_type: str, read_options: Dict[str, Any], engine: str = "auto",
         sample: Optional[Dict[str, Any]] = None):
    """Read a file with Core (engine chosen by Core from the file size). Returns an opaque frame, with the
    memory of its earlier states limited (``config.state_memory_mb``). ``sample``: only those rows
    (``{"rows", "take", "seed"}``)."""
    import warnings

    from databroom import Broom

    if file_type in _EXCLUDED_TYPES:
        raise CoreOperationError("unsupported_file", f"{file_type} files cannot be imported")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            chosen = {"nrows": sample["rows"], "take": sample["take"], "seed": sample.get("seed", 0)} if sample else {}
            frame = Broom.from_file(path, file_type=file_type, engine=engine, **read_options, **chosen)
    except Exception as exc:  # Core reports parser errors with many exception types
        raise CoreOperationError("load_failed", str(exc)) from exc
    limit_states(frame, state_memory_mb())
    return frame


def load_fallback(frame) -> Optional[str]:
    """Why polars could not read the frame's source directly, so Core read it with pandas and passed it to polars
    through a Parquet file (Core ``LoadReport``); ``None`` when the file was read directly."""
    report = getattr(frame, "load_report", None)
    if report is None or not report.fallback_used:
        return None
    return str(report.fallback_reason or "")


def load_temp_parquet(frame) -> Optional[str]:
    """The Parquet file Core made of the whole source when polars could not read it, while it still exists."""
    from pathlib import Path

    report = getattr(frame, "load_report", None)
    path = report.temp_parquet_path if report is not None and report.fallback_used else None
    return path if path and Path(path).is_file() else None


def convert_to_parquet(path: str, read_options: Dict[str, Any], target: str) -> None:
    """Write the file read with ``read_options`` as Parquet at ``target`` (Core ``convert_to_parquet``). It is read
    with pandas, as Core does when polars cannot read it, so the data is the same as through that bridge."""
    from databroom.core import convert_to_parquet as convert

    try:
        convert(path, target, engine="pandas", **read_options)
    except Exception as exc:  # Core reports parser errors with many exception types
        raise CoreOperationError("convert_failed", str(exc)) from exc


def source_rows(frame) -> int:
    """Rows the frame read from its source, before any step."""
    return int(frame.original_shape[0])


def schema(frame) -> Dict[str, str]:
    """Column name -> type of the frame's data."""
    from databroom.core import engine as eng

    return eng.schema(frame.get_df())


def positions_match(steps: List[Dict[str, Any]]) -> bool:
    """Whether row ``n`` after running ``steps`` on the first rows of a file is also row ``n`` after running them
    on the whole file: every step works row by row (Core ``row_local``), or edits cells or removes rows by position."""
    return all(step["function"] in ("edit_cells", "remove_rows")
               or registry.get(step["function"]).is_row_local(step.get("kwargs"))
               for step in steps if step.get("enabled", True))


def limit_states(frame, max_mb: float) -> None:
    """Limit the memory of the frame's earlier states (Core ``Broom.limit_states``)."""
    frame.limit_states(max_mb)


@_runs_steps
def apply_step(frame, function: str, args: List[Any], kwargs: Dict[str, Any]) -> Dict[str, Any]:
    """Run one registered operation on ``frame`` and return its reproducible step (pipeline v2 shape)."""
    from databroom.core import pipeline_io

    if not registry.exists(function):
        raise CoreOperationError("unknown_operation", f"Unknown operation: {function}")
    try:
        frame.apply(function, *args, **kwargs)
    except Exception as exc:  # validation (OperationError, TypeError) or engine errors
        raise _step_error(exc, "operation_failed") from exc
    return pipeline_io.normalize_record(pipeline_io.clean_step(frame.get_history()[-1]))


def _issue(exc) -> Dict[str, Any]:
    """A failing step as the GUI reports it (Core ``StepExecutionError``), with a ``code`` and ``details`` when it
    runs a function of the user."""
    issue = {"index": exc.index, "function": exc.function, "message": exc.message}
    code, details = _failure(exc)
    if code is not None:
        issue.update({"code": code, "details": details})
    return issue


def replay(path: str, file_type: str, read_options: Dict[str, Any], steps: List[Dict[str, Any]],
           engine: str = "auto", until: Optional[int] = None):
    """Rebuild a dataset from its source by running its enabled steps in order (Core ``run_steps``).

    ``until`` runs only the first ``until`` steps (``0`` = the source as read). Returns ``(frame, issue)``:
    when a step fails, ``frame`` holds the state before it (the last valid state) and ``issue`` names it
    (``{"index", "function", "message"}``); otherwise ``issue`` is ``None``. A file that cannot be read
    raises ``CoreOperationError``."""
    frame = load(path, file_type, read_options, engine)
    return frame, resume(frame, steps, 0, until)


@_runs_steps
def resume(frame, steps: List[Dict[str, Any]], start: int, until: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Run ``steps[start:until]`` on ``frame``, which holds the state after ``steps[:start]`` (Core
    ``run_steps(start=)``). Returns the failing step as an issue (``frame`` then holds the state before
    it), or ``None``.

    Work that can be given up (a task: :func:`function_runner.cancellable`) runs the steps one at a time and stops
    before the next one once it is given up: the issue of that step then has the code ``CANCELLED``."""
    from databroom.core.execution import StepExecutionError, run_steps

    try:
        if not function_runner.cancellable() or not isinstance(start, int) or start < 0:
            run_steps(frame, steps, until=until, start=start)
            return None
        selected = list(steps) if until is None else list(steps)[:until]
        for index in range(start, len(selected)):
            if function_runner.cancelled():
                step = selected[index]
                return {"index": index, "function": step.get("function") if isinstance(step, dict) else None,
                        "message": "The task was cancelled", "code": CANCELLED, "details": {}}
            run_steps(frame, selected, until=index + 1, start=index)
    except StepExecutionError as exc:
        return _issue(exc)
    return None


def _position(frame, steps: List[Dict[str, Any]], count: int) -> Optional[int]:
    """Steps of the frame's own history that give the state after ``steps[:count]`` (disabled steps are not in
    it), or ``None`` when it did not run those steps."""
    expected = [step["function"] for step in steps[:count] if step.get("enabled", True)]
    history = [record.get("function") for record in frame.get_history()]
    return len(expected) if history[: len(expected)] == expected else None


@_runs_steps
def rewind(frame, steps: List[Dict[str, Any]], count: int) -> bool:
    """Bring ``frame`` (the state after the enabled steps of ``steps`` it has run) back to the state after
    ``steps[:count]`` with Core's own history (``Broom.rewind``), without reading the source again.

    Returns False, without changing ``frame``, when its history does not match those steps or the state cannot
    be computed again (the caller then rebuilds from the source)."""
    position = _position(frame, steps, count)
    if position is None:
        return False
    try:
        frame.rewind(position)
    except Exception:  # a step that ran before fails now
        return False
    return True


@_runs_steps
def state_at(frame, steps: List[Dict[str, Any]], count: int):
    """Like ``rewind``, but ``frame`` does not change: an independent frame with that state, which shares its
    memory (Core ``Broom.at``), or ``None`` when it cannot be given."""
    position = _position(frame, steps, count)
    if position is None:
        return None
    try:
        return frame.at(position)
    except Exception:  # a step that ran before fails now
        return None


def edit_history(action: str, steps: List[Dict[str, Any]], *args) -> Tuple[List[Dict[str, Any]], int]:
    """Apply a Core ``history`` edit (``insert_step``, ``replace_step``, ``move_step``, ``set_enabled``,
    ``remove_step``) to a copy of ``steps``. Returns the new steps and the first affected index."""
    from databroom.core import history

    try:
        change = getattr(history, action)(steps, *args)
    except history.HistoryError as exc:
        raise CoreOperationError("invalid_step_edit", str(exc)) from exc
    return change.steps, change.first_affected


def first_difference(old: List[Dict[str, Any]], new: List[Dict[str, Any]]) -> int:
    """First index at which two step lists may give a different state (Core ``history.first_difference``)."""
    from databroom.core import history

    return history.first_difference(old, new)


@_runs_steps
def check_steps(frame, steps: List[Dict[str, Any]], start: int, sample_rows: int) -> Dict[str, Any]:
    """How ``steps[start:]`` behave on the first ``sample_rows`` rows of ``frame`` (the state after
    ``steps[:start]``), step by step (Core ``execution.check_steps``); nothing changes."""
    from databroom.core.execution import check_steps as core_check_steps

    return core_check_steps(frame, steps, start=start, sample_rows=sample_rows).to_dict()


def _json_rows(df) -> List[List[Any]]:
    """Rows of a (small) frame as JSON values: dates in ISO format, anything else as text."""
    import json

    from databroom.core import engine as eng

    if eng.shape(df)[0] == 0:
        return []
    sample = eng.to_pandas(df)
    return json.loads(sample.to_json(orient="values", date_format="iso", default_handler=str))


def _window(df, offset: int, limit: int):
    from databroom.core import engine as eng

    if eng.is_polars(df):
        return df.slice(offset, limit)
    return df.iloc[offset:offset + limit]


def preview(frame, limit: int) -> Dict[str, Any]:
    """Columns (name, dtype, missing), the first ``limit`` rows as JSON values, and the full shape."""
    from databroom.core import engine as eng

    df = frame.get_df()
    rows, cols = eng.shape(df)
    names = [str(name) for name in eng.columns(df)]
    missing = eng.missing_counts(df)
    dtypes = eng.column_dtypes(df)
    data = _json_rows(eng.head(df, limit))
    return {
        "engine": frame.engine,
        "total_rows": rows,
        "total_columns": cols,
        "shown_rows": len(data),
        "columns": [
            {"name": name, "dtype": dtype, "missing": int(missing.get(original, 0))}
            for name, dtype, original in zip(names, dtypes, eng.columns(df))
        ],
        "rows": data,
    }


def data_of(frame):
    """The DataFrame a frame holds now. Core never changes it in place (a step makes another one), so it can
    be read while the frame goes on changing."""
    return frame.get_df()


def _profile_value(value: Any) -> Any:
    """A value for the screen: long texts are cut, and whole numbers JavaScript would round go as text."""
    if isinstance(value, str) and len(value) > PROFILE_TEXT_CHARS:
        return value[:PROFILE_TEXT_CHARS] + "…"
    if isinstance(value, int) and not isinstance(value, bool) and abs(value) > 2**53 - 1:
        return str(value)
    return value


def profile(df, top: int) -> Dict[str, Any]:
    """Schema and basic statistics of every column, on all the rows (Core ``profile_data``)."""
    from databroom.core.profiling import profile_data

    try:
        data = profile_data(df, top=top).to_dict()
    except Exception as exc:  # engine errors on unusual column types
        raise CoreOperationError("profile_failed", str(exc)) from exc
    for column in data["columns"]:
        column["min"], column["max"] = _profile_value(column["min"]), _profile_value(column["max"])
        column["top"] = [dict(item, value=_profile_value(item["value"])) for item in column["top"]]
    return data


def rows(frame, offset: int, limit: int) -> Dict[str, Any]:
    """A window of ``limit`` rows starting at ``offset`` (0-based), as JSON values, and the row count."""
    from databroom.core import engine as eng

    df = frame.get_df()
    total = eng.shape(df)[0]
    start = min(max(offset, 0), total)
    data = _json_rows(_window(df, start, max(limit, 0)))
    return {"total_rows": total, "offset": start, "rows": data}


def _tsv_value(value: Any) -> str:
    """One cell as spreadsheets paste it: empty for null, quoted when it holds a tab, a newline or a quote."""
    if value is None:
        return ""
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, float) and value.is_integer() and abs(value) < 1e21:
        text = str(int(value))  # as the table shows it (JavaScript prints 7.0 as 7)
    else:
        text = str(value)
    if any(char in text for char in ('\t', '\n', '\r', '"')):
        return '"' + text.replace('"', '""') + '"'
    return text


def copy_text(frame, offset: int, limit: int, positions: List[int], header: bool) -> Dict[str, Any]:
    """Rows ``offset .. offset + limit`` of the columns at ``positions`` (0-based) as tab-separated text, the
    values as the table shows them (JSON values: dates in ISO format). ``header`` adds the column names."""
    from databroom.core import engine as eng

    df = frame.get_df()
    total, width = eng.shape(df)
    if any(position < 0 or position >= width for position in positions):
        raise CoreOperationError("invalid_request", "A selected column does not exist")
    start = min(max(offset, 0), total)
    window = _window(df, start, max(limit, 0))
    names = [eng.columns(df)[position] for position in positions]
    if eng.is_polars(window):
        window = window.select(names)
    else:
        window = window.iloc[:, positions]
    data = _json_rows(window)
    lines = ["\t".join(_tsv_value(str(name)) for name in names)] if header else []
    lines.extend("\t".join(_tsv_value(value) for value in row) for row in data)
    return {"text": "\n".join(lines), "rows": len(data), "columns": len(positions), "offset": start}


def parse_tsv(text: str) -> List[List[str]]:
    """Tab-separated text as spreadsheets put it on the clipboard: rows of cells. A cell that starts with a
    quote is quoted (it may hold tabs, newlines and doubled quotes); one final line break is ignored."""
    rows: List[List[str]] = []
    row: List[str] = []
    cell: List[str] = []
    i, n = 0, len(text)
    at_start = True  # at the start of a cell
    while i < n:
        char = text[i]
        if at_start and char == '"':
            i += 1
            while i < n:
                if text[i] == '"':
                    if i + 1 < n and text[i + 1] == '"':
                        cell.append('"')
                        i += 2
                        continue
                    i += 1
                    break
                cell.append(text[i])
                i += 1
            at_start = False
            continue
        if char == "\t":
            row.append("".join(cell))
            cell, at_start = [], True
        elif char in "\r\n":
            if char == "\r" and i + 1 < n and text[i + 1] == "\n":
                i += 1
            row.append("".join(cell))
            rows.append(row)
            row, cell, at_start = [], [], True
        else:
            cell.append(char)
            at_start = False
        i += 1
    if cell or row or not at_start:
        row.append("".join(cell))
        rows.append(row)
    return rows


def column_names(frame) -> List[str]:
    from databroom.core import engine as eng

    return [str(name) for name in eng.columns(frame.get_df())]


def shape(frame) -> Tuple[int, int]:
    from databroom.core import engine as eng

    return eng.shape(frame.get_df())


def parse_cells(frame, cells: List[Tuple[int, str, str]]) -> Tuple[List[Any], List[Dict[str, Any]]]:
    """Typed values of the column of each ``(row, column, text)`` (Core ``cell_parser``).

    Returns ``(values, errors)``: ``errors`` lists the cells whose text does not fit the column type, as
    ``{"row", "column", "value", "category", "message"}`` (``message`` from Core, English)."""
    from databroom.core.cells import cell_parser
    from databroom.core.registry import OperationError

    df = frame.get_df()
    parsers: Dict[str, Any] = {}
    values: List[Any] = []
    errors: List[Dict[str, Any]] = []
    for row, column, text in cells:
        parse = parsers.get(column)
        if parse is None:
            parse = parsers[column] = cell_parser(df, column)
        try:
            values.append(parse(text))
        except OperationError as exc:
            values.append(None)
            errors.append({"row": row, "column": column, "value": text, "category": parse.category,
                           "message": str(exc)})
    return values, errors


def cell_value(frame, row: int, column: str) -> Any:
    """Exact value of one cell as a JSON scalar (Core ``cell_value``)."""
    from databroom.core.cells import cell_value as core_cell_value

    return core_cell_value(frame.get_df(), row, column)


def _columns(df) -> List[Dict[str, Any]]:
    from databroom.core import engine as eng

    missing = eng.missing_counts(df)
    return [
        {"name": str(name), "dtype": dtype, "missing": int(missing.get(name, 0))}
        for name, dtype in zip(eng.columns(df), eng.column_dtypes(df))
    ]


@_runs_steps
def preview_step(frame, function: str, args: List[Any], kwargs: Dict[str, Any], sample_rows: int,
                 shown_rows: int) -> Dict[str, Any]:
    """Run one operation on the first ``sample_rows`` rows of ``frame`` without changing it (Core
    ``execution.preview_step``). Returns the result's shape and columns, its first ``shown_rows`` rows,
    and how representative the sample is (``sampled``, ``row_local``, ``approximate``)."""
    from databroom.core import engine as eng
    from databroom.core.execution import preview_step as core_preview_step

    if not registry.exists(function):
        raise CoreOperationError("unknown_operation", f"Unknown operation: {function}")
    try:
        result = core_preview_step(frame, function, args, kwargs, sample_rows=sample_rows)
    except Exception as exc:  # validation (OperationError, TypeError) or engine errors
        raise _step_error(exc, "preview_failed") from exc
    df = result.df
    rows, cols = eng.shape(df)
    return {
        "function": function,
        "step": result.step,
        "total_rows": result.total_rows,
        "sample_rows": result.sample_rows,
        "sampled": result.sampled,
        "row_local": result.row_local,
        "approximate": result.approximate,
        "output": result.output,
        "result_rows": rows,
        "result_columns": cols,
        "columns": _columns(df),
        "rows": _json_rows(eng.head(df, shown_rows)),
    }


# ---------------------------------------------------------------------------
# Named datasets and snapshots (join / concat inputs)
# ---------------------------------------------------------------------------

def dataset_params(function: str) -> Dict[str, str]:
    """Parameters of an operation that name other datasets: ``{name: "dataset" | "datasets"}``."""
    if not registry.exists(function):
        return {}
    return {param.name: param.kind for param in registry.get(function).dataset_params()}


def step_aliases(function: str, kwargs: Dict[str, Any]) -> List[str]:
    """Dataset aliases a step's keyword arguments reference, in order."""
    aliases: List[str] = []
    for name, kind in dataset_params(function).items():
        value = (kwargs or {}).get(name)
        values = value if isinstance(value, list) else [value]
        aliases.extend(item for item in values if isinstance(item, str) and item not in aliases)
    return aliases


def referenced_aliases(steps: List[Dict[str, Any]]) -> List[str]:
    """Dataset aliases referenced by any of ``steps`` (enabled or not)."""
    aliases: List[str] = []
    for step in steps:
        for alias in step_aliases(step.get("function"), step.get("kwargs") or {}):
            if alias not in aliases:
                aliases.append(alias)
    return aliases


def registered_aliases(frame) -> List[str]:
    return list(frame.datasets)


def register_datasets(frame, sources: Dict[str, Any]) -> Dict[str, str]:
    """Register named datasets on ``frame`` (Core ``execution.register_datasets``), one by one: a source
    ``{"path", "sha256", ...}`` is checked before it is read, a DataFrame is used as it is. Returns the
    aliases that could not be registered with Core's message (``{}`` when all were)."""
    from databroom.core.execution import register_datasets as core_register

    errors: Dict[str, str] = {}
    for alias, source in sources.items():
        try:
            core_register(frame, {alias: source})
        except Exception as exc:  # OperationError (missing / changed file) or read errors
            errors[alias] = str(exc)
    return errors


def unregister_dataset(frame, alias: str) -> None:
    frame.remove_dataset(alias)


def frame_data(frame):
    """The frame's DataFrame, to register it as another dataset's input (never modified)."""
    return frame.get_df()


def write_snapshot(frame, path: str) -> Dict[str, Any]:
    """Freeze the frame's current data in the Parquet file ``path`` (Core ``snapshots.write_snapshot``).
    Returns ``{"sha256", "rows", "columns", "schema"}``."""
    from databroom.core.snapshots import SnapshotError
    from databroom.core.snapshots import write_snapshot as core_write

    try:
        info = core_write(frame.get_df(), path)
    except SnapshotError as exc:
        raise CoreOperationError("snapshot_failed", str(exc)) from exc
    return {"sha256": info.sha256, "rows": info.rows, "columns": info.columns, "schema": info.schema}


def _pipeline_file(source: Dict[str, Any], base_dir: str) -> Tuple[str, Optional[str], Dict[str, Any]]:
    """The path, the type and the read options of a dataset that a pipeline names. Pickle files are never read."""
    import os

    from databroom.core import file_io

    file, file_type, options = source.get("path"), source.get("file_type"), source.get("read_options") or {}
    if not isinstance(file, str) or not file:
        raise CoreOperationError("invalid_pipeline", "A dataset of the pipeline has no path")
    if not isinstance(options, dict) or not all(isinstance(source.get(key) or "", str)
                                                for key in ("file_type", "sha256")):
        raise CoreOperationError("invalid_pipeline", "The pipeline does not say well how a dataset is read")
    full = file if os.path.isabs(file) else os.path.join(base_dir, file)
    file_type = file_type or file_io.detect_file_type(full)
    if file_type in _EXCLUDED_TYPES:
        raise CoreOperationError("unsupported_file", f"{file_type} files cannot be read from a pipeline")
    return full, file_type, {key: value for key, value in options.items() if key != "trust_pickle"}


def pipeline_sources(document: Dict[str, Any], base_dir: str, aliases: List[str]) -> Dict[str, Any]:
    """The pipeline's own datasets among ``aliases`` as sources :func:`register_datasets` reads: relative
    paths from ``base_dir`` (the pipeline's folder), their ``sha256`` kept, never a pickle file."""
    import os

    sources: Dict[str, Any] = {}
    for alias, source in (document.get("datasets") or {}).items():
        if alias in aliases and isinstance(source, dict):
            full, file_type, options = _pipeline_file(source, base_dir)
            sources[alias] = dict(source, path=os.path.abspath(full), file_type=file_type, read_options=options)
    return sources


def snapshot_from_source(source: Dict[str, Any], base_dir: str, path: str) -> Dict[str, Any]:
    """Read a pipeline dataset source (checked with its ``sha256`` when it has one; relative paths from
    ``base_dir``) and write it as the snapshot ``path``. Pickle files are never read."""
    import os

    from databroom.core import file_io
    from databroom.core.snapshots import SnapshotError, verify_snapshot
    from databroom.core.snapshots import write_snapshot as core_write

    full, file_type, options = _pipeline_file(source, base_dir)
    try:
        if source.get("sha256"):
            verify_snapshot(full, source["sha256"])
        if not os.path.isfile(full):
            raise SnapshotError(f"File not found: {full}")
        df, _ = file_io.read_file(full, file_type=file_type, **options)
        info = core_write(df, path)
    except Exception as exc:
        raise CoreOperationError("snapshot_failed", str(exc)) from exc
    return {"sha256": info.sha256, "rows": info.rows, "columns": info.columns, "schema": info.schema}


def verify_snapshot(path: str, sha256: str) -> Optional[str]:
    """``None`` when the snapshot file exists and has the hash ``sha256``, else Core's message."""
    from databroom.core.snapshots import SnapshotError
    from databroom.core.snapshots import verify_snapshot as core_verify

    try:
        core_verify(path, sha256)
    except SnapshotError as exc:
        return str(exc)
    return None


# ---------------------------------------------------------------------------
# Pipelines (Core pipeline v2 documents)
# ---------------------------------------------------------------------------

def pipeline_document(steps: List[Dict[str, Any]],
                      datasets: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    """A Core pipeline v2 document with the enabled ``steps`` and the ``datasets`` they reference
    (pipeline_io.build_document)."""
    from databroom.core import pipeline_io

    return pipeline_io.build_document([step for step in steps if step.get("enabled", True)], datasets)


def read_pipeline_document(path: str) -> Dict[str, Any]:
    """A pipeline file (v1 list or v2 document) as a v2 document: ``steps`` and ``datasets``."""
    from databroom.core import pipeline_io

    try:
        return pipeline_io.load_pipeline_document(path)
    except (OSError, UnicodeDecodeError, ValueError) as exc:  # PipelineFormatError is a ValueError
        raise CoreOperationError("invalid_pipeline", str(exc)) from exc


def check_pipeline(document: Any) -> Dict[str, Any]:
    """A pipeline document that was already read, as :func:`read_pipeline_document` gives it."""
    from databroom.core import pipeline_io

    try:
        return pipeline_io.migrate(document)
    except (ValueError, TypeError, AttributeError) as exc:
        raise CoreOperationError("invalid_pipeline", str(exc)) from exc


def read_pipeline(path: str) -> List[Dict[str, Any]]:
    """The steps of a pipeline file (v1 list or v2 document, migrated by Core)."""
    return read_pipeline_document(path)["steps"]


@_runs_steps
def run_pipeline(frame, steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Run ``steps`` in order on ``frame`` (Core ``run_steps``) and return them as recorded by Core.

    On failure ``frame`` may hold the steps that already ran: the caller must discard it.
    """
    from databroom.core import pipeline_io
    from databroom.core.execution import StepExecutionError, run_steps

    before = len(frame.get_history())
    try:
        run_steps(frame, steps)
    except StepExecutionError as exc:
        raise _step_error(exc, "pipeline_failed") from exc
    return [pipeline_io.normalize_record(pipeline_io.clean_step(record))
            for record in frame.get_history()[before:]]


# ---------------------------------------------------------------------------
# Code generation (Core generators.CodeGenerator)
# ---------------------------------------------------------------------------

#: Script languages the GUI offers: Core target -> file extension. Core gives the labels.
CODE_LANGUAGES = {"broom": ".py", "pandas": ".py", "polars": ".py", "r": ".R", "tsql": ".sql"}

#: Read options a generated script does not repeat (it reads the file with the default value).
#: Read options the import dialog can set.
_READ_OPTIONS = ("sep", "encoding", "sheet_name")


def _repeated_read_options() -> tuple:
    """Read options the installed Core writes in generated scripts (Core 0.8 repeats only the separator)."""
    try:
        from databroom.generators.base import READ_OPTIONS
    except ImportError:
        return ("sep",)
    return tuple(READ_OPTIONS)


def _notebooks() -> bool:
    """Whether the installed Core writes Jupyter notebooks (``CodeGenerator.render_notebook``, Core 0.9)."""
    from databroom.generators.base import CodeGenerator

    return callable(getattr(CodeGenerator, "render_notebook", None))


def code_languages() -> List[Dict[str, Any]]:
    """Languages, their label and script extension, and whether a notebook can be written (not T-SQL)."""
    from databroom.generators.base import LANGUAGE_LABELS

    notebooks = _notebooks()
    return [{"id": key, "label": LANGUAGE_LABELS[key], "extension": ext, "notebook": notebooks and key != "tsql"}
            for key, ext in CODE_LANGUAGES.items()]


@dataclass(frozen=True)
class Recipe:
    """What code is generated from: the operations a frame ran, as Core recorded them, without its data."""

    history: List[Dict[str, Any]]
    datasets: Dict[str, Any]  # named dataset -> where it is read from
    engine: str
    separator: Optional[str] = None
    file_type: Optional[str] = None

    def first(self, count: int) -> "Recipe":
        return replace(self, history=self.history[:count])

    def commented(self, steps: List[Dict[str, Any]]) -> "Recipe":
        """With the comments ``steps`` have now. ``steps`` is what the recipe comes from: writing a comment runs
        nothing, so the operations recorded may have an older one. Disabled steps are not in the recipe."""
        ran = [step for step in steps if step.get("enabled", True)]
        return replace(self, history=[
            {**{key: value for key, value in record.items() if key != "comment"}, "comment": step.get("comment")}
            for record, step in zip(self.history, ran)] + self.history[len(ran):])


def recipe(frame) -> Recipe:
    history = [record for record in frame.get_history() if isinstance(record, dict) and record.get("function")]
    report = frame.load_report
    return Recipe(history, frame.dataset_sources(), frame.engine,
                  report.separator if report is not None else None, report.file_type if report is not None else None)


def _code_generator(source: Recipe, language: str, read_options: Dict[str, Any], file_type: Optional[str]):
    """``(generator, render options, base fields)`` for the recipe's history; no generator without a step."""
    from databroom.generators.base import LANGUAGE_LABELS, CodeGenerator

    if language not in CODE_LANGUAGES:
        raise CoreOperationError("invalid_language", f"Unsupported language: {language}")
    history = source.history
    base = {"language": language, "label": LANGUAGE_LABELS[language], "extension": CODE_LANGUAGES[language],
            "history_steps": len(history)}
    if not history:
        return None, {}, base
    used: List[str] = []
    for record in history:
        for alias in step_aliases(record["function"], record.get("kwargs") or {}):
            if alias not in used:
                used.append(alias)
    datasets = {alias: source.datasets[alias] for alias in used if alias in source.datasets}
    options: Dict[str, Any] = {"csv_sep": read_options.get("sep") or source.separator}
    if "encoding" in _repeated_read_options():  # Core >= 0.9: the script reads the file like the GUI did
        options["source"] = {"file_type": file_type or source.file_type,
                             "read_options": {key: read_options[key] for key in _READ_OPTIONS
                                              if read_options.get(key) not in (None, "")}}
    generator = CodeGenerator(language)
    generator.load_history(history, datasets=datasets)
    return generator, options, base


def generate_code(source: Recipe, language: str, data_path: str, read_options: Dict[str, Any],
                  file_type: Optional[str] = None) -> Dict[str, Any]:
    """The complete script that repeats a :class:`Recipe` from its source file (Core ``CodeGenerator``).

    The script reads ``data_path`` and repeats the operations of the recipe's history (the enabled steps that
    ran), with the named datasets those steps use. A step the language cannot express faithfully becomes an
    explicit stop in the script and is listed in ``problems`` (``{"step", "operation", "reason"}``, 1-based,
    Core's English reason); the script never does something different. ``notes`` names read options of the
    source the installed Core cannot write in the script (separator, encoding and Excel sheet are repeated
    since Core 0.9); ``history_steps`` counts the operations it repeats. ``spans`` gives the script lines each
    operation wrote (``{"step", "first", "last"}``, 1-based like ``problems``; ``None`` when the installed Core
    does not report them, before 0.9). With no step, ``code`` is ``""`` (Core needs a history)."""
    generator, options, base = _code_generator(source, language, read_options, file_type)
    if generator is None:
        return dict(base, code="", problems=[], notes=[], spans=[])
    try:
        code = generator.render_script(data_filename=data_path, engine=source.engine, strict=False, **options)
    except Exception as exc:  # an operation the emitter cannot read (corrupt step), template errors
        raise CoreOperationError("code_failed", str(exc)) from exc
    problems = [{"step": index, "operation": operation, "reason": reason}
                for index, operation, reason in generator.problems]
    repeated = _repeated_read_options()
    notes = [{"code": "read_option", "option": key, "value": read_options[key]}
             for key in _READ_OPTIONS if key not in repeated and read_options.get(key) not in (None, "")]
    found = getattr(generator, "step_spans", None)
    spans = None if found is None else [{"step": step, "first": first, "last": last} for step, first, last in found]
    return dict(base, code=code, problems=problems, notes=notes, spans=spans)


def generate_notebook(source: Recipe, language: str, data_path: str, read_options: Dict[str, Any],
                      file_type: Optional[str] = None, title: Optional[str] = None) -> str:
    """The script of :func:`generate_code` as a Jupyter notebook (nbformat 4 JSON text, Core 0.9
    ``render_notebook``): a cell per step. T-SQL has none (``notebook_unavailable``); neither has a recipe
    without steps (``no_steps``)."""
    if language not in CODE_LANGUAGES:
        raise CoreOperationError("invalid_language", f"Unsupported language: {language}")
    if language == "tsql" or not _notebooks():
        raise CoreOperationError("notebook_unavailable", f"No notebook can be written in {language}")
    generator, options, _ = _code_generator(source, language, read_options, file_type)
    if generator is None:
        raise CoreOperationError("no_steps", "The dataset has no steps to write")
    try:
        return generator.render_notebook(data_filename=data_path, engine=source.engine, strict=False, title=title,
                                         **options)
    except Exception as exc:  # an operation the emitter cannot read (corrupt step), template errors
        raise CoreOperationError("code_failed", str(exc)) from exc


# -- of a workflow -------------------------------------------------------------------------------------------------

@_runs_steps
def workflow_code(document: Dict[str, Any], language: str, **options):
    """Core ``workflow_code``: the script of a workflow, as an opaque result (:func:`code_data`,
    :func:`code_notebook`). ``options``: those of Core; ``scope`` and ``targets`` say which part of it."""
    return _workflow(lambda core: core.workflow_code(core.parse_workflow(document), language, **options))


def code_data(made) -> Dict[str, Any]:
    """The script and what is known of it, as the interface gets it."""
    return made.to_dict()


def code_notebook(made) -> str:
    """The script as the text of a Jupyter notebook."""
    return made.notebook()


def export_order(document: Dict[str, Any], scope: str, targets) -> Dict[str, Any]:
    """The order in which a script writes the nodes: ``nodes``, where another could go (``choices``), what each one goes
    after (``needs``) and what of the preference does not fit the graph any more (``added``, ``removed``, ``moved``)."""
    return _workflow(lambda core: core.export_order(core.parse_workflow(document), scope=scope,
                                                    targets=targets).to_dict())


# ---------------------------------------------------------------------------
# Exporting data (Core file_io.write_file)
# ---------------------------------------------------------------------------

#: Export format -> file extension. Core picks the writer from the extension.
EXPORT_FORMATS = {"csv": ".csv", "xlsx": ".xlsx", "json": ".json", "parquet": ".parquet"}


def export(frame, path: str) -> Dict[str, Any]:
    """Write the frame's data to ``path`` with Core ``file_io.write_file`` (format from the extension).

    The file is written next to ``path`` and then takes its place, so a failed export never leaves a half-written file
    (nor damages the one already there). Returns the shape written."""
    from databroom.core import engine as eng
    from databroom.core import file_io

    df = frame.get_df()
    target = Path(path)
    fd, partial = tempfile.mkstemp(prefix=f".{target.stem}.", suffix=f".partial{target.suffix}", dir=target.parent)
    os.close(fd)
    try:
        file_io.write_file(df, partial)
        os.replace(partial, target)
    except BaseException as exc:
        Path(partial).unlink(missing_ok=True)
        if isinstance(exc, Exception):  # engine writers raise many exception types (Excel row limit, types...)
            raise CoreOperationError("export_failed", str(exc)) from exc
        raise
    rows, cols = eng.shape(df)
    return {"rows": rows, "columns": cols}


# ---------------------------------------------------------------------------
# Import preview: the first rows of a file before it becomes a dataset
# ---------------------------------------------------------------------------

def excel_sheets(path: str) -> List[str]:
    """Sheet names of an Excel workbook, in order."""
    import pandas as pd

    try:
        with pd.ExcelFile(path) as book:
            return [str(name) for name in book.sheet_names]
    except Exception as exc:  # not a workbook, locked file, missing reader
        raise CoreOperationError("load_failed", str(exc)) from exc


def preview_file(path: str, file_type: str, read_options: Dict[str, Any], limit: int) -> Dict[str, Any]:
    """Read only the first ``limit`` rows of a file with Core (``Broom.from_file`` with ``nrows``).

    pandas streams the first rows of CSV and Excel files and polars the first row group of Parquet; a
    JSON array has to be read whole. Nothing is kept. For delimited text the separator Core will use is
    returned, with the one detected from the first lines (``file_io.sniff_separator``) when none was
    chosen; for Excel the sheet names.
    """
    import warnings

    from databroom import Broom
    from databroom.core import engine as eng
    from databroom.core import file_io

    if file_type in _EXCLUDED_TYPES:
        raise CoreOperationError("unsupported_file", f"{file_type} files cannot be imported")
    info: Dict[str, Any] = {"file_type": file_type}
    options = dict(read_options)
    if file_type == "csv":
        chosen = options.get("sep")
        info["separator"] = chosen or file_io.default_separator(path) or ","
        info["detected_separator"] = None if chosen else file_io.sniff_separator(path, default=info["separator"])
        info["encoding"] = options.get("encoding")
    if file_type == "excel":
        info["sheets"] = excel_sheets(path)
        info["sheet"] = options.get("sheet_name") or (info["sheets"][0] if info["sheets"] else None)
    if file_type != "json":  # pandas cannot limit the rows of a JSON array
        options["nrows"] = limit
    engine = eng.POLARS if file_type == "parquet" else eng.PANDAS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            frame = Broom.from_file(path, file_type=file_type, engine=engine, **options)
    except Exception as exc:  # Core reports parser errors with many exception types
        raise CoreOperationError("load_failed", str(exc)) from exc
    df = eng.head(frame.get_df(), limit)
    data = _json_rows(df)
    info.update({
        "columns": [str(name) for name in eng.columns(df)],
        "rows": data,
        "shown_rows": len(data),
        "limit": limit,
    })
    return info
