"""Write the example projects of the guides: ``src/databroom_gui/examples/<module id>/<language>.broomflow``.

    python tools/wiki_examples                     # those that are not what they should be
    python tools/wiki_examples --check             # say which ones they are, and write nothing

A module has an example by having a file here, called like its id with ``_`` for ``-`` (``pipeline_builder.py``)::

    NAME = {"en": "...", "es": "..."}               # of the project: its languages are those of the example
    def build(project, language): ...               # fills a new project (see kit.Project)

Everything is made with the app itself, so an example is always a project that this version saves. A file is written
again only when what it has changes: the dates and the ids that the app makes up do not count.
"""

import argparse
import importlib
import json
import os
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Dict, Iterator, Tuple

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path[:0] = [str(HERE), str(ROOT / "src")]

from kit import Project  # noqa: E402

from databroom_gui.projects import manifest as mf  # noqa: E402
from databroom_gui.projects.examples import FOLDER  # noqa: E402
from databroom_gui.projects.session import ProjectSession  # noqa: E402

_NOT_COMPARED = {"created_at", "updated_at", "written_by", "last_opened"}


def examples() -> Iterator[Tuple[str, str]]:
    """The module and the language of each example."""
    for file in sorted(HERE.glob("[a-z]*.py")):
        if file.stem != "kit":
            for language in importlib.import_module(file.stem).NAME:
                yield file.stem.replace("_", "-"), language


def make(module: str, language: str, folder: Path) -> Path:
    """Write the example to ``folder``."""
    recipe = importlib.import_module(module.replace("-", "_"))
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temporary:
        previous = os.environ.get("DATABROOM_GUI_CONFIG_DIR")
        os.environ["DATABROOM_GUI_CONFIG_DIR"] = str(Path(temporary) / "config")  # nothing of the user's is touched
        session = ProjectSession()
        try:
            session.create(temporary, recipe.NAME[language])
            data = Path(temporary) / "data"
            data.mkdir()
            recipe.build(Project(session, data), language)
            session.save()
            exported = session.export_project(str(folder), language, include=["data", "snapshot", "script"])
            return Path(exported["written"])
        finally:
            session.close(discard=True)
            session.shutdown()
            if previous is None:
                del os.environ["DATABROOM_GUI_CONFIG_DIR"]
            else:
                os.environ["DATABROOM_GUI_CONFIG_DIR"] = previous


def _plain(value: Any, names: Dict[str, str]) -> Any:
    if isinstance(value, dict):
        return {names.get(key, key): _plain(item, names) for key, item in value.items() if key not in _NOT_COMPARED}
    if isinstance(value, list):
        return [_plain(item, names) for item in value]
    return names.get(value, value) if isinstance(value, str) else value


def content(bundle: Path) -> Dict[str, Any]:
    """What a bundle has, the same each time it is made: the files by name, those of JSON without dates, and what the
    app calls with a made-up id by its name."""
    with zipfile.ZipFile(bundle) as archive:
        files = {name: archive.read(name) for name in archive.namelist() if name != "manifest.json"}
    manifest = json.loads(files[mf.MANIFEST_NAME])
    names = {manifest["id"]: "project"}
    for section in ("datasets", "pipelines", "operations", "scripts", "snapshots"):
        for entry in manifest[section]:
            names[entry["id"]] = f"{section}:{entry.get('name')}"
            if "source" in entry and section == "datasets":
                names[entry["source"]] = f"sources:{entry['name']}"
    return {names.get(name, name): _plain(json.loads(data), names) if name.endswith(".json") else data
            for name, data in files.items()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="write nothing, and fail when one is not up to date")
    args = parser.parse_args()
    old = []
    for module, language in examples():
        target = FOLDER / module / f"{language}.broomflow"
        with tempfile.TemporaryDirectory() as folder:
            made = make(module, language, Path(folder))
            if target.is_file() and content(target) == content(made):
                continue
            old.append(target)
            if not args.check:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(made.read_bytes())
    for target in old:
        print("not up to date:" if args.check else "written:", target.relative_to(ROOT).as_posix())
    return 1 if args.check and old else 0


if __name__ == "__main__":
    raise SystemExit(main())
