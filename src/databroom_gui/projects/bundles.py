"""Bundles (``.broomflow``): a workflow or a whole project in one file, to send it or to keep it.

Core writes them, reads them and takes them out (``databroom.workflow``), refusing what could do harm: a file that goes
out of its folder, one that is not what it says, one that would not end. Looking at one runs nothing. Here is what those
of workflows (:mod:`databroom_gui.projects.workflow_bundles`) and those of projects
(:mod:`databroom_gui.projects.project_bundles`) have in common."""

import shutil
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, Optional

from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import core_adapter
from databroom_gui.services.core_adapter import CoreOperationError

WORKFLOW, PROJECT = "workflow", "project"
_WRONG_KIND = {WORKFLOW: ("bundle_of_workflow", "It is the bundle of a workflow: import it in the Pipeline Builder"),
               PROJECT: ("bundle_of_project", "It is the bundle of a whole project: import it from the start page")}


def error(exc: Exception, path: Optional[Path] = None) -> ProjectError:
    """What went wrong with a bundle, as the app says it."""
    where = str(path) if path else None
    if isinstance(exc, FileNotFoundError):
        return ProjectError("not_found", "The file was not found", where, 404)
    if not isinstance(exc, CoreOperationError):
        return ProjectError("bundle_failed", f"The bundle cannot be read or written: {exc}", where, 422)
    if exc.code == "workflow_cancelled":
        return ProjectError(core_adapter.CANCELLED, "The task was cancelled", status_code=409)
    if exc.code == "workflow_file_exists":  # since it was looked at
        return ProjectError("file_exists", "A file with that name already exists", where, 409)
    return ProjectError(exc.code, exc.message, where, 422, exc.details)


def is_bundle(file: Path) -> bool:
    """Whether a file is to be read as a bundle and not as a workflow alone, whatever it is called."""
    if file.suffix.lower() == core_adapter.BUNDLE_SUFFIX:
        return True
    try:
        with open(file, "rb") as handle:
            return handle.read(2) == b"PK"  # a ZIP
    except OSError:
        return False


def read(file: Path, kind: str) -> Any:
    """What the bundle of a ``kind`` holds (Core ``Bundle``). Nothing is taken out."""
    try:
        bundle = core_adapter.read_bundle(str(file))
    except (CoreOperationError, OSError) as exc:
        raise error(exc, file) from exc
    if bundle.kind != kind:
        code, message = _WRONG_KIND.get(bundle.kind, ("bundle_unknown", "This app does not know what the bundle holds"))
        raise ProjectError(code, message, str(file), 422)
    return bundle


@contextmanager
def taken_out(file: Path, folder: Path) -> Iterator[Any]:
    """The bundle with its files in ``folder``, each one checked, which is deleted at the end."""
    try:
        folder.parent.mkdir(parents=True, exist_ok=True)
        yield core_adapter.extract_bundle(str(file), str(folder))
    except (CoreOperationError, OSError) as exc:
        raise error(exc, file) from exc
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def about(bundle: Any) -> Dict[str, Any]:
    """What a bundle says of itself: it is only what who wrote it says."""
    return {"name": bundle.name, "created_at": bundle.created_at, "written_by": bundle.written_by,
            "bytes": bundle.size_bytes, "python": bundle.python,
            "packages": core_adapter.installed_packages(bundle.packages)}
