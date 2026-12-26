"""The example projects that come with the app, for the guides of the modules (``docs/wiki``).

Each one is a project in one file, ``examples/<module id>/<language>.broomflow``, made by ``tools/wiki_examples``. A
module has one by having that file: nothing here knows which modules there are."""

import re
from pathlib import Path
from typing import Any, Dict

from databroom_gui import config
from databroom_gui.projects import bundles
from databroom_gui.projects.errors import ProjectError
from databroom_gui.services import core_adapter

FOLDER = Path(__file__).resolve().parent.parent / "examples"
_PART = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")  # of the path: it cannot go out of the folder


def path_of(module: str, language: str) -> Path:
    """The file of the example of a module."""
    file = FOLDER / module / f"{language}{core_adapter.BUNDLE_SUFFIX}"
    if not (_PART.fullmatch(module) and _PART.fullmatch(language) and file.is_file()):
        raise ProjectError("example_not_found", "There is no example of that module", status_code=404)
    return file


def name_of(module: str, language: str) -> str:
    return bundles.read(path_of(module, language), bundles.PROJECT).name


def free_name(parent: Path, name: str) -> str:
    """``name``, or with a number when there is a folder called like that."""
    found, number = name, 2
    while (parent / found).exists():
        found, number = f"{name} {number}", number + 1
    return found


def open_example(session: Any, module: str, language: str, discard: bool = False) -> Dict[str, Any]:
    """Make a project of the user's own with the example of a module, in the folder of the projects, and open it. What
    they did with an earlier copy stays where it is."""
    parent = config.default_projects_dir()
    name = free_name(parent, name_of(module, language))
    return session.import_project(str(path_of(module, language)), str(parent), name, discard)
