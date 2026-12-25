"""The code of the project's workflows: the script that does what one does, or a part of it.

Core writes it (``databroom.workflow.workflow_code``) from the workflow as it is and the datasets of the project as they
are now. Except in Databroom's own language, it looks at the data of every node to do it, so it is made outside the
project's lock, it can be cancelled, and the users' functions have to be trusted. Nothing of it is kept: the interface
asks for it again when what it is made from changes.

:class:`WorkflowCodeMixin` is the part of ``ProjectSession`` that does it."""

from pathlib import Path
from typing import Any, Dict, Optional, Sequence

from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.operations import untrusted
from databroom_gui.projects.workflows import _error
from databroom_gui.services import core_adapter, function_runner
from databroom_gui.services.core_adapter import CoreOperationError

BROOM = "broom"  # the language whose code needs no data
# What a script calls the nodes that nobody gave a name and that no operation does
CALLED = {"if": "condition", "switch": "cases", "select": "chosen", "assert": "rules", "show": "message",
          "for_each": "loop", "subpipeline": "pipeline", "loop_input": "data"}


class WorkflowCodeMixin:
    # ProjectSession provides _lock, _require, _session_id, _checked, _workflow_at, _ready, _check_automatic,
    # _dataset_of and _write_code_file

    def workflow_code(self, workflow_id: str, base: str, language: str, scope: str = "all",
                      targets: Sequence[str] = (), engine: Optional[str] = None,
                      automatic: bool = False) -> Dict[str, Any]:
        """The script of a workflow at the revision ``base``, or of what ``targets`` need (``scope``, as in a run).
        ``engine``: the general one, when neither the workflow nor the project sets one. ``automatic``: nobody asked
        for it, so it is refused when it would read too much (``automatic_limit``)."""
        made = self._made_code(workflow_id, base, language, scope, targets, engine, automatic)[0]
        extension = core_adapter.CODE_LANGUAGES[language]
        return {**core_adapter.code_data(made), "workflow": workflow_id, "revision": base, "extension": extension}

    def export_workflow_notebook(self, workflow_id: str, base: str, language: str, name: str, scope: str = "all",
                                 targets: Sequence[str] = (), engine: Optional[str] = None,
                                 folder: Optional[str] = None, overwrite: bool = False) -> Dict[str, Any]:
        """Write the script of :meth:`workflow_code` as a Jupyter notebook in the project's scripts/ folder or in
        ``folder``. Like that of a dataset, it is not in the project's list of scripts."""
        if not any(item["id"] == language and item["notebook"] for item in core_adapter.code_languages()):
            self._check_language(language)
            raise ProjectError("notebook_unavailable", f"No notebook can be written in {language}")
        made, session = self._made_code(workflow_id, base, language, scope, targets, engine)
        with self._lock:
            if self.manifest is None or self._session_id != session:
                raise ProjectError("no_project", "The project was closed", status_code=409)
            target = self._write_code_file(name, ".ipynb", core_adapter.code_notebook(made), folder, overwrite)
            return {"written": str(target)}

    def workflow_order(self, document: Dict[str, Any], scope: str = "all",
                       targets: Sequence[str] = ()) -> Dict[str, Any]:
        """The order in which a script writes the nodes of a document that is being edited, without saving it."""
        with self._lock:
            self._require()
            try:
                return core_adapter.export_order(self._checked(document), scope, targets)
            except CoreOperationError as exc:
                raise _error(exc) from exc

    @staticmethod
    def _check_language(language: str) -> None:
        if language not in core_adapter.CODE_LANGUAGES:
            raise ProjectError("invalid_language", f"Unsupported language: {language}")

    def _made_code(self, workflow_id: str, base: str, language: str, scope: str, targets: Sequence[str],
                   engine: Optional[str], automatic: bool = False):
        """``(Core's code, the project it is of)``."""
        self._check_language(language)
        with self._lock:
            document = self._workflow_at(workflow_id, base)[1]
            ready = self._ready(workflow_id, document, scope, targets, engine)
            names, session = self._names_in_code(document), self._session_id
            if language != BROOM:
                found = core_adapter.untrusted_in_nodes(ready["resolved"], ready["planned"], ready["inputs"])
                if found:
                    raise untrusted(found)
                self._check_files(ready["inputs"])
                if automatic:
                    self._check_automatic(ready, "full")
        options = {key: value for key, value in ready["options"].items() if key != "cache"}
        try:
            made = core_adapter.workflow_code(document, language, inputs=ready["inputs"], names=names, strict=False,
                                              cancel=function_runner.cancelled, **options)
        except CoreOperationError as exc:
            if exc.code == "workflow_cancelled":
                raise self._code_cancelled() from exc
            raise _error(exc) from exc
        if function_runner.cancelled():  # a function that was stopped shows as a node that fails
            raise self._code_cancelled()
        return made, session

    @staticmethod
    def _check_files(inputs: Dict[str, Dict[str, Any]]) -> None:
        """Without the data of a source, all that comes after it would be code that cannot be written."""
        for node_id, source in inputs.items():
            if not Path(source["path"]).is_file():
                raise ProjectError("source_missing", "The source file was not found", source["path"], 409,
                                   {"node_id": node_id})

    @staticmethod
    def _code_cancelled() -> ProjectError:
        return ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)

    def _names_in_code(self, document: Dict[str, Any]) -> Dict[str, str]:
        """What a script calls the nodes without a label, whose ids say nothing: as their dataset, their operation or
        what they are."""
        found = {}
        for _, node in core_adapter.every_node(document):
            if str(node.get("label") or "").strip():
                continue
            config, kind = node["config"], node["kind"]
            kwargs = config.get("kwargs") if isinstance(config.get("kwargs"), dict) else {}
            name = None
            if kind == "source":
                source = config.get("source")
                dataset = self._dataset_of(source) if isinstance(source, str) else None
                name = dataset["name"] if dataset is not None else source
            elif kind == "custom":
                name = kwargs.get("name") or (kwargs.get("definition") or {}).get("name")
            elif kind == "value":
                name = " ".join(str(config[key]) for key in ("measure", "column") if config.get(key))
            elif kind in ("output", "collection"):
                name = config.get("name")
            found[node["id"]] = str(name or config.get("operation") or CALLED.get(kind, kind))
        return found
