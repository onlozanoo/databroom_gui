"""The guides of the modules (docs/wiki): their example projects open as a project of the user's own and give what the
pages say. The tests find the guides there are by themselves; ``frontend/src/wiki/pages.test.ts`` checks how they are
written."""

import importlib.util
import json
import re
import shutil
import sys
from pathlib import Path

import pytest

from databroom_gui.projects import examples
from databroom_gui.services import core_adapter

from tests.test_workflow_runs import failed, get, ok, rows, run

ROOT = Path(__file__).resolve().parent.parent
WIKI = ROOT / "docs" / "wiki"
PAGES = sorted(WIKI.glob("*/??/*.md"))
EXAMPLES = sorted(examples.FOLDER.glob("*/*.broomflow"))
MODULE = EXAMPLES[0].parent.name  # any one does
RESULT = re.compile(r"<!-- result: ([\w-]+)/(\w+) -->\s+((?:\|.*\n?)+)")


def named(path):
    return "/".join(path.with_suffix("").parts[-3:] if path.suffix == ".md" else path.with_suffix("").parts[-2:])


def example(api, module, language, **body):
    return api.post("/api/projects/example", json={"module": module, "language": language, **body})


@pytest.fixture(scope="module")
def builder():
    """``tools/wiki_examples``, which is run and not imported."""
    folder = ROOT / "tools" / "wiki_examples"
    before = list(sys.path)
    spec = importlib.util.spec_from_file_location("wiki_examples", folder / "__main__.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    yield module
    sys.path[:] = before


def test_every_guide_has_its_example_in_each_language():
    languages = {(path.parent.name, path.stem) for path in EXAMPLES}
    assert languages == {(page.parts[-3], page.parts[-2]) for page in PAGES}


@pytest.mark.parametrize("path", EXAMPLES, ids=named)
def test_an_example_is_what_its_recipe_makes(builder, tmp_path, path):
    """If this fails: ``python tools/wiki_examples``."""
    made = builder.make(path.parent.name, path.stem, tmp_path)
    assert builder.content(path) == builder.content(made)


def test_the_guide_of_the_pipeline_builder_explains_every_kind_of_node():
    """Where the «?» of its panel goes (``frontend/src/modules/pipeline-builder/topics.ts``)."""
    topics = json.loads((WIKI / "pipeline-builder" / "wiki.json").read_text(encoding="utf-8"))["topics"]
    by_operation = {"combine", "validation"}
    names = {name for node in core_adapter.workflow_catalog()["nodes"] for name in (
        [operation["name"] for operation in node["operations"]] if node["kind"] in by_operation else [node["kind"]])}
    assert {name for name in names if f"node.{name}" not in topics} == set()


def test_the_recipes_and_the_examples_are_the_same_ones(builder):
    assert sorted(builder.examples()) == [(path.parent.name, path.stem) for path in EXAMPLES]


@pytest.mark.parametrize("path", EXAMPLES, ids=named)
def test_an_example_opens_as_a_project_of_the_user(api, tmp_path, path):
    module, language = path.parent.name, path.stem
    first = ok(example(api, module, language))
    name = examples.name_of(module, language)
    assert (first["manifest"]["name"], first["dirty"], first["temporary"]) == (name, False, False)
    assert Path(first["path"]) == tmp_path / "projects" / name
    # what the pages open is there
    for item in json.loads((WIKI / module / "wiki.json").read_text(encoding="utf-8"))["examples"].values():
        assert item["id"] in [entry["id"] for entry in first["manifest"][item["section"]]]
    # nothing of it waits for anything of this computer
    for item in first["manifest"]["datasets"]:
        assert ok(api.get(f"/api/datasets/{item['id']}/preview"))["total_rows"]

    # another copy does not touch the first one
    kept = {file: file.read_bytes() for file in Path(first["path"]).rglob("*") if file.is_file()}
    second = ok(example(api, module, language))
    assert (second["manifest"]["name"], Path(second["path"]).name) == (f"{name} 2", f"{name} 2")
    assert second["manifest"]["id"] != first["manifest"]["id"]
    assert ok(example(api, module, language))["manifest"]["name"] == f"{name} 3"
    assert {file: file.read_bytes() for file in kept} == kept


def test_what_is_not_saved_is_not_lost(api, tmp_path):
    path = EXAMPLES[0]
    mine = ok(api.post("/api/projects", json={"parent": str(tmp_path), "name": "Mine"}))
    ok(api.patch("/api/project", json={"name": "Changed"}))
    assert failed(example(api, path.parent.name, path.stem)) == (409, "unsaved_changes")
    assert ok(api.get("/api/project"))["path"] == mine["path"]
    assert not (tmp_path / "projects").exists()
    assert ok(example(api, path.parent.name, path.stem, discard=True))["path"] != mine["path"]


@pytest.mark.parametrize("module, language", [
    ("unknown", "en"), (MODULE, "fr"), ("..", "en"), (f"../examples/{MODULE}", "en"), (MODULE, f"../{MODULE}/en"),
    ("", ""), (f"{MODULE}\\", "en"),
])
def test_there_is_no_other_example(api, tmp_path, module, language):
    assert failed(example(api, module, language)) == (404, "example_not_found")
    assert not (tmp_path / "projects").exists()


def test_a_damaged_example_leaves_nothing_behind(api, tmp_path, monkeypatch):
    module, language = MODULE, EXAMPLES[0].stem
    monkeypatch.setattr(examples, "FOLDER", tmp_path / "examples")
    copy = tmp_path / "examples" / module / f"{language}.broomflow"
    copy.parent.mkdir(parents=True)
    shutil.copy(EXAMPLES[0], copy)
    copy.write_bytes(copy.read_bytes()[:-200])
    status, _ = failed(example(api, module, language))
    assert 400 <= status < 500
    assert not list((tmp_path / "projects").glob("*"))
    assert ok(api.get("/api/project")) is None


@pytest.mark.parametrize("page", PAGES, ids=named)
def test_the_operations_are_called_as_in_core(page):
    """*Title* (`id`)."""
    titles = {item["name"]: item["title"] for item in core_adapter.list_operations(page.parent.name)}
    said = {name: title for title, name in re.findall(r"\*([^*\n]+)\* \(`(\w+)`\)", page.read_text(encoding="utf-8"))}
    assert said == {name: titles.get(name) for name in said}


def written(value):
    """A cell as the app shows it."""
    if value is None or isinstance(value, bool):
        return {None: "null", True: "true", False: "false"}[value]
    return str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)


@pytest.mark.parametrize("page", [page for page in PAGES if RESULT.search(page.read_text(encoding="utf-8"))], ids=named)
def test_the_results_of_a_page_are_what_its_examples_give(api, page):
    module, language = page.parts[-3], page.parts[-2]
    known = json.loads((WIKI / module / "wiki.json").read_text(encoding="utf-8"))["examples"]
    ok(example(api, module, language))
    reviewed = [item["sha256"] for item in ok(api.get("/api/custom"))["project"] if item["type"] == "function"]
    ok(api.post("/api/custom/trust", json={"sha256": reviewed}))  # what the reader is told to do first
    for name, output, table in RESULT.findall(page.read_text(encoding="utf-8")):
        workflow = get(api, known[name]["id"])
        [node] = [item["id"] for item in workflow["document"]["definition"]["nodes"]
                  if item["kind"] == "output" and item["config"]["name"] == output]
        given = rows(api, workflow, ok(run(api, workflow)), node)
        lines = [[cell.strip() for cell in line.strip().strip("|").split("|")] for line in table.strip().splitlines()]
        assert lines[0] == [column["name"] for column in given["columns"]], f"{name}/{output}"
        assert lines[2:] == [[written(value) for value in row] for row in given["rows"]], f"{name}/{output}"
