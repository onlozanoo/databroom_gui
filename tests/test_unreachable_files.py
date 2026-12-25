"""Files of a computer of the network that does not answer: they are not there, and the rest of the app works the same.
Before Python 3.12, Windows fails when their full name is asked for."""

import json
import os
from pathlib import Path

import pytest

from databroom_gui.services.paths import real_path

from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    build, data_dir, datasets, edge, failed, get, node, ok, out_dir, run, totals)

AWAY = os.path.join("//nohost", "share", "loans.csv")


@pytest.fixture
def away(monkeypatch):
    real = os.path.realpath

    def realpath(path, **options):
        if os.fspath(path).replace("\\", "/").startswith("//nohost"):
            raise FileNotFoundError(2, "The network path was not found", os.fspath(path))
        return real(path, **options)

    monkeypatch.setattr(os.path, "realpath", realpath)


@pytest.fixture
def moved(api, totals, datasets, away):  # noqa: F811
    """The project of the tests once the computer of one of its files does not answer. Returns its workflow."""
    state = ok(api.post("/api/project/save"))
    folder = Path(state["path"])
    ok(api.post("/api/project/close", json={}))
    file = folder / "project.broom.json"
    document = json.loads(file.read_text(encoding="utf-8"))
    alias = next(item["source"] for item in document["datasets"] if item["id"] == datasets["loans"])
    document["sources"][alias]["path"] = AWAY
    file.write_text(json.dumps(document), encoding="utf-8")
    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    return get(api, totals["id"])


def test_a_path_that_cannot_be_reached_is_given_as_it_is(tmp_path, away):
    assert real_path(AWAY) == Path(os.path.abspath(AWAY))
    assert real_path(tmp_path / "a" / ".." / "b.csv") == Path(os.path.realpath(tmp_path)) / "b.csv"
    assert isinstance(real_path("a\0b"), Path)


def test_the_rest_of_the_project_can_be_exported(api, moved, datasets, out_dir):  # noqa: F811
    body = {"folder": str(out_dir), "name": "clients", "format": "csv"}
    assert Path(ok(api.post(f"/api/datasets/{datasets['clients']}/export", json=body))["written"]).is_file()
    assert failed(api.post(f"/api/datasets/{datasets['loans']}/export", json={**body, "name": "loans"})) == (
        409, "source_missing")
    body = {"folder": str(out_dir), "name": "flow", "data": True}
    assert failed(api.post(f"/api/workflows/{moved['id']}/export", json=body)) == (409, "source_missing")
    ok(api.post(f"/api/workflows/{moved['id']}/export", json={**body, "format": "bundle"}))
    assert [(file["file"], file["refused"]) for file in ok(api.get(f"/api/workflows/{moved['id']}/export"))["files"]
            if file["refused"]] == [("loans.csv", "missing")]
    told = ok(api.get("/api/project/bundle"))
    assert [file["file"] for file in told["files"] if file["refused"] == "missing"] == ["loans.csv"]
    sent = ok(api.post("/api/project/bundle", json={"folder": str(out_dir), "include": ["data"]}))
    assert [item["kind"] for item in sent["requires"]] == ["data"]


def test_a_workflow_that_names_one_is_imported(api, moved, out_dir):  # noqa: F811
    document = json.loads(json.dumps(moved["document"]))
    for item in document["definition"]["nodes"]:
        if item["kind"] == "source":
            item["config"] = {"source": f"other {item['config']['source']}", "definition": {"path": AWAY}}
    file = out_dir / "away.json"
    file.write_text(json.dumps(document), encoding="utf-8")
    assert {item["status"] for item in ok(api.post("/api/workflows/inspect", json={"path": str(file)}))["sources"]} == {
        "missing"}
    workflow = ok(api.post("/api/workflows/import", json={"path": str(file)}))["workflow"]
    assert failed(run(api, get(api, workflow["id"]))) == (422, "workflow_unresolved_source")


@pytest.mark.parametrize("path", [True, 0, {}, [["x"]], ""], ids=["yes", "number", "object", "list", "empty"])
def test_a_workflow_that_says_badly_which_file_it_reads(api, moved, out_dir, path):  # noqa: F811
    document = json.loads(json.dumps(moved["document"]))
    first = next(item for item in document["definition"]["nodes"] if item["kind"] == "source")
    first["config"] = {"source": "other", "definition": {"path": path}}
    file = out_dir / "wrong.json"
    file.write_text(json.dumps(document), encoding="utf-8")
    told = ok(api.post("/api/workflows/inspect", json={"path": str(file)}))["sources"]
    assert [(item["status"], item["path"]) for item in told if item["name"] == "other"] == [("none", None)]
    workflow = ok(api.post("/api/workflows/import", json={"path": str(file)}))["workflow"]
    assert failed(run(api, get(api, workflow["id"])))[0] in (409, 422)


def test_a_folder_that_cannot_be_reached_is_not_there(api, away):
    folder = str(Path(AWAY).parent)
    assert failed(api.get("/api/fs/folders", params={"path": folder})) == (404, "not_found")
    assert failed(api.post("/api/projects/open", json={"path": folder}))[0] == 404
    assert ok(api.post("/api/projects/recovery/discard", json={"path": folder})) == []
