"""What the examples of the guides are written with (see ``__main__.py``)."""

from pathlib import Path
from typing import Any, Dict, Optional, Sequence, Tuple
from unittest import mock

from databroom_gui.projects import manifest as mf
from databroom_gui.services import core_adapter

COLUMN, ROW = 280, 140  # the distance between the nodes that are drawn
BESIDE = ("bindings", "component", "on_error")  # what a node has that is not in its ``config``

Edge = Tuple[str, str]  # ``("from", "to")``, or with its port: ``("from:true", "to:left")``
Step = Tuple[str, Dict[str, Any]]  # an operation and its parameters


class Project:
    """A new project, to be filled."""

    def __init__(self, session: Any, folder: Path):
        self.session, self.folder = session, folder

    def table(self, dataset_id: str, name: str, columns: Sequence[str], rows: Sequence[Sequence[Any]],
              steps: Sequence[Step] = ()) -> None:
        """A dataset made of these rows, with the ``steps`` it was cleaned with. Its id is ``ds_`` and the one given,
        the same in every language and each time that it is made: ``wiki.json`` names it by it."""
        file = self.folder / f"{name}.csv"
        lines = [",".join("" if value is None else str(value) for value in row) for row in (columns, *rows)]
        file.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        with mock.patch.object(mf, "new_id", lambda prefix: f"{prefix}_{dataset_id}"):
            self.session.import_dataset(str(file), copy=True, name=name)
        self._apply(f"ds_{dataset_id}", steps)

    def _apply(self, dataset: str, steps: Sequence[Step]) -> None:
        for operation, kwargs in steps:
            with mock.patch.object(mf, "new_id", lambda prefix: f"{prefix}_{operation}"):
                self.session.apply_step(dataset, operation, [], kwargs)

    def pipeline(self, name: str, dataset_id: str, steps: Sequence[Step]) -> None:
        """A saved pipeline with these steps, tried on a dataset, which stays as it was."""
        self._apply(f"ds_{dataset_id}", steps)
        self.session.save_pipeline(f"ds_{dataset_id}", name)
        for _ in steps:
            self.session.undo(f"ds_{dataset_id}")

    def function(self, source: str) -> None:
        """A function of the user. Whoever opens the example has to review it before it runs."""
        self.session.save_operation(source)

    def of_pipeline(self, node_id: str, name: str, where: Tuple[float, float]) -> Dict[str, Any]:
        """A node that runs a saved pipeline, at the version it has."""
        found = next(item for item in self.session.manifest["pipelines"] if item["name"] == name)
        made = self.session.workflow_subpipeline(found["id"])
        return node(node_id, "subpipeline", where, made["label"], pipeline=made["pipeline"],
            component=made["component"])

    def of_function(self, node_id: str, name: str, where: Tuple[float, float], **params: Any) -> Dict[str, Any]:
        """A node that runs a function of the project, at the version it has."""
        made = self.session.workflow_operation(name, "function", "project")
        config = {**made["config"], "kwargs": {**made["config"]["kwargs"], "params": params}}
        return node(node_id, "custom", where, made["label"], component=made["component"], **config)

    def workflow(self, workflow_id: str, name: str, nodes: Sequence[Dict[str, Any]],
                 edges: Sequence[Edge], notes: Sequence[Dict[str, Any]] = (),
                 parameters: Sequence[Dict[str, Any]] = (), **execution: Any) -> None:
        """A workflow with that graph (see :func:`node` and :func:`note`). Its id is what the guide names it by, so it
        never changes."""
        document = core_adapter.new_workflow(name)
        document["id"] = workflow_id
        document["execution"].update(execution)
        inside = {item["id"]: {"positions": item["inside"]} for item in nodes if "inside" in item}
        document["definition"].update(**graph(nodes, edges), parameters=list(parameters))
        document["presentation"].update(positions=positions(nodes), annotations=list(notes),
                                        **({"inside": inside} if inside else {}))
        file = self.folder / f"{workflow_id}.json"
        core_adapter.write_workflow(document, str(file))
        self.session.import_workflow(str(file))
        described = self.session.workflow(workflow_id)
        if described["graph"]["issues"]:
            raise ValueError(f"{workflow_id}: {described['graph']['issues']}")


def at(column: float, row: float) -> Dict[str, float]:
    return {"x": column * COLUMN, "y": row * ROW}


def node(node_id: str, kind: str, where: Tuple[float, float], label: Optional[str] = None, /,
         **config: Any) -> Dict[str, Any]:
    """A node at that column and row. What is in ``BESIDE`` goes beside ``config``, as in the file."""
    beside = {key: config.pop(key) for key in BESIDE if key in config}
    return {"id": node_id, "kind": kind, "at": at(*where), "config": config, **({"label": label} if label else {}),
        **beside}


def source(name: str, where: Tuple[float, float]) -> Dict[str, Any]:
    return node(f"in_{name}", "source", where, source=name)


def step(node_id: str, operation: str, where: Tuple[float, float], label: Optional[str] = None, /,
         **kwargs: Any) -> Dict[str, Any]:
    """A node of an operation of the catalog."""
    kinds = {"join": "combine", "concat": "combine", "validate": "validation", "reconcile": "validation"}
    kind = kinds.get(operation, "operation")
    beside = {key: kwargs.pop(key) for key in BESIDE if key in kwargs}
    return node(node_id, kind, where, label, operation=operation, kwargs=kwargs, **beside)


def loop(node_id: str, where: Tuple[float, float], label: str, over: Dict[str, Any], variable: str,
         nodes: Sequence[Dict[str, Any]], edges: Sequence[Edge], **config: Any) -> Dict[str, Any]:
    """A loop with that graph inside (a node of the kind ``loop_input`` gives it the data of the round)."""
    made = node(node_id, "for_each", where, label, over=over, variable=variable, body=graph(nodes, edges), **config)
    return {**made, "inside": positions(nodes)}


def note(note_id: str, text: str, where: Tuple[float, float], kind: str = "note", size: Tuple[int, int] = (240, 120),
         color: str = "amber") -> Dict[str, Any]:
    return {"id": note_id, "type": kind, "text": text, "color": color, "position": at(*where),
            "size": {"width": size[0], "height": size[1]}}


def graph(nodes: Sequence[Dict[str, Any]], edges: Sequence[Edge]) -> Dict[str, Any]:
    """The nodes and the connections as the file has them. Those of a port that takes several, in their order."""
    made = [_edge(nodes, *edge) for edge in edges]
    for link in made:
        if link["to"]["port"] == "inputs":
            link["order"] = [other for other in made if other["to"] == link["to"]].index(link)
    return {"nodes": [{key: value for key, value in item.items() if key not in ("at", "inside")} for item in nodes],
            "edges": made}


def positions(nodes: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    return {item["id"]: item["at"] for item in nodes}


#: The output of a node that gives something by another port than ``result``.
_GIVES = {"source": "dataset", "loop_input": "dataset", "assert": "data", "value": "value"}


def _edge(nodes: Sequence[Dict[str, Any]], origin: str, target: str) -> Dict[str, Any]:
    kinds = {item["id"]: item["kind"] for item in nodes}
    giver, _, gives = origin.partition(":")
    taker, _, takes = target.partition(":")
    gives, takes = gives or _GIVES.get(kinds[giver], "result"), takes or "input"
    return {"id": f"{giver}.{gives}-{taker}.{takes}", "from": {"node": giver, "port": gives},
            "to": {"node": taker, "port": takes}}
