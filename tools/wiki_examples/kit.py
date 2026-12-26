"""What the examples of the guides are written with (see ``__main__.py``)."""

from pathlib import Path
from typing import Any, Dict, Optional, Sequence, Tuple
from unittest import mock

from databroom_gui.projects import manifest as mf
from databroom_gui.services import core_adapter

COLUMN, ROW = 280, 140  # the distance between the nodes that are drawn


class Project:
    """A new project, to be filled."""

    def __init__(self, session: Any, folder: Path):
        self.session, self.folder = session, folder

    def table(self, dataset_id: str, name: str, columns: Sequence[str], rows: Sequence[Sequence[Any]]) -> None:
        """A dataset made of these rows. Its id is ``ds_`` and the one given, the same in every language and each time
        that it is made: ``wiki.json`` names it by it."""
        file = self.folder / f"{name}.csv"
        lines = [",".join("" if value is None else str(value) for value in row) for row in (columns, *rows)]
        file.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
        with mock.patch.object(mf, "new_id", lambda prefix: f"{prefix}_{dataset_id}"):
            self.session.import_dataset(str(file), copy=True, name=name)

    def workflow(self, workflow_id: str, name: str, nodes: Sequence[Dict[str, Any]],
                 edges: Sequence[Tuple[str, str]], notes: Sequence[Dict[str, Any]] = (),
                 parameters: Sequence[Dict[str, Any]] = (), **execution: Any) -> None:
        """A workflow with that graph (see :func:`node` and :func:`note`). ``edges``: ``("from", "to")``, or with its
        port, ``("from:true", "to:left")``. Its id is what the guide names it by, so it never changes."""
        document = core_adapter.new_workflow(name)
        document["id"] = workflow_id
        document["execution"].update(execution)
        document["definition"].update(
            nodes=[{key: value for key, value in item.items() if key != "at"} for item in nodes],
            edges=[_edge(nodes, *edge) for edge in edges], parameters=list(parameters))
        document["presentation"].update(positions={item["id"]: item["at"] for item in nodes}, annotations=list(notes))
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
    """A node at that column and row. ``bindings`` goes beside ``config``, as in the file."""
    bindings = config.pop("bindings", None)
    return {"id": node_id, "kind": kind, "at": at(*where), "config": config, **({"label": label} if label else {}),
            **({"bindings": bindings} if bindings else {})}


def source(name: str, where: Tuple[float, float]) -> Dict[str, Any]:
    return node(f"in_{name}", "source", where, source=name)


def step(node_id: str, operation: str, where: Tuple[float, float], label: Optional[str] = None, /,
         **kwargs: Any) -> Dict[str, Any]:
    """A node of an operation of the catalog."""
    kinds = {"join": "combine", "concat": "combine", "validate": "validation", "reconcile": "validation"}
    kind = kinds.get(operation, "operation")
    return node(node_id, kind, where, label, operation=operation, kwargs=kwargs)


def note(note_id: str, text: str, where: Tuple[float, float], kind: str = "note", size: Tuple[int, int] = (240, 120),
         color: str = "amber") -> Dict[str, Any]:
    return {"id": note_id, "type": kind, "text": text, "color": color, "position": at(*where),
            "size": {"width": size[0], "height": size[1]}}


#: The output of a node that gives something by another port than ``result``.
_GIVES = {"source": "dataset", "loop_input": "dataset", "assert": "data", "value": "value"}


def _edge(nodes: Sequence[Dict[str, Any]], origin: str, target: str) -> Dict[str, Any]:
    kinds = {item["id"]: item["kind"] for item in nodes}
    giver, _, gives = origin.partition(":")
    taker, _, takes = target.partition(":")
    gives, takes = gives or _GIVES.get(kinds[giver], "result"), takes or "input"
    return {"id": f"{giver}.{gives}-{taker}.{takes}", "from": {"node": giver, "port": gives},
            "to": {"node": taker, "port": takes}}
