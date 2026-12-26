"""Bundles of workflows: a workflow goes from a project to another one of another folder in one file, with what was
asked for, and what is received is looked at before anything of it is in the project. Nothing of it runs without being
trusted."""

import json
import shutil
import zipfile
from pathlib import Path

import pandas as pd
import pytest
from databroom import workflow as core_workflow

from databroom_gui.projects import trust
from databroom_gui.services import core_adapter, function_runner

from tests.test_components import follow, operation, save_function, through
from tests.test_workflow_parameters import declared, project_values
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    TASK, build, by_node, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, rows, run, runs, totals,
    totals_of)
from tests.test_workflow_snapshots import BEFORE, freeze, kept_files, project_folder

FEW = "loan_id,client_id,balance\n7,10,1000\n8,20,50\n"


def export(api, workflow, folder, **body):
    return api.post(f"/api/workflows/{workflow['id']}/export", json={"folder": str(folder), "format": "bundle", **body})


def inspect(api, path):
    return api.post("/api/workflows/inspect", json={"path": str(path)})


def bring(api, path, **sources):
    return api.post("/api/workflows/import", json={"path": str(path), "sources": sources})


def another_project(api, tmp_path, name="Other"):
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "elsewhere"), "name": name, "discard": True}))
    return project_folder(api)


def left_over(folder):
    """What an import left in the project."""
    return kept_files(folder), [path.name for path in (folder / ".databroom" / "cache").glob("import-*")]


@pytest.fixture
def sent(api, totals, datasets, out_dir, data_dir, tmp_path):  # noqa: F811
    """A bundle with everything of a workflow that has a frozen node and ran twice, and nothing of where it was made."""
    frozen = freeze(api, totals, "joined")
    ok(run(api, frozen))
    answer = ok(export(api, frozen, out_dir, data=True, snapshots=True, runs=True))
    ok(api.post("/api/project/close", json={"discard": True}))
    shutil.rmtree(tmp_path / "work")
    shutil.rmtree(data_dir)
    return Path(answer["written"])


def test_a_workflow_goes_to_another_project_with_all_it_needs(api, sent, tmp_path):
    folder = another_project(api, tmp_path)
    told = ok(inspect(api, sent))
    assert (told["format"], told["name"], told["nodes"], told["missing"]) == ("bundle", "Totals", 5, [])
    assert [(item["name"], item["file"], item["status"], item["dataset"]) for item in told["sources"]] == [
        ("loans", "loans.csv", "inside", None), ("clients", "clients.csv", "inside", None)]
    assert told["runs"] is True and told["written_by"]["databroom_gui"] and told["bytes"] > 0
    assert left_over(folder) == ([], [])  # looking at it leaves nothing

    state = ok(bring(api, sent))
    brought = state["workflow"]
    assert state["dirty"] and [item["name"] for item in state["manifest"]["workflows"]] == ["Totals"]
    sent.unlink()
    kept, taken_out = left_over(folder)
    assert len(kept) == 3 and taken_out == []
    result = ok(run(api, brought))
    assert result["status"] == "success" and totals_of(api, brought, result) == BEFORE

    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    assert left_over(folder) == (kept, [])  # a saved workflow names them
    document = get(api, brought["id"])["document"]
    del next(item for item in document["definition"]["nodes"] if item["id"] == "joined")["snapshot"]
    live = put(api, get(api, brought["id"]), document)  # from the files of its sources, with the history they had
    assert totals_of(api, live, ok(run(api, live))) == BEFORE


def test_its_record_says_that_it_comes_from_somewhere_else(api, sent, tmp_path):
    another_project(api, tmp_path)
    brought = ok(bring(api, sent))["workflow"]
    record = ok(api.get(f"/api/workflows/{brought['id']}/history"))
    assert [item["imported"] for item in record] == [True] and record[0]["status"] == "success"
    ok(run(api, brought))
    record = ok(api.get(f"/api/workflows/{brought['id']}/history"))
    assert [item.get("imported") for item in record] == [None, True]


def test_what_can_go_is_told_before_exporting(api, totals, datasets, data_dir):  # noqa: F811
    ok(project_values(api, {"id": "region", "type": "string", "default": "North"}))
    workflow = declared(api, freeze(api, totals, "joined"), {"id": "region", "type": "string"},
                        {"id": "own", "type": "integer", "default": 1})
    ok(run(api, workflow))
    (data_dir / "clients.csv").unlink()
    told = ok(api.get(f"/api/workflows/{workflow['id']}/export"))
    files = {item["name"]: item for item in told["files"]}
    assert (files["loans"]["role"], files["loans"]["file"], files["loans"]["refused"]) == ("data", "loans.csv", None)
    assert files["clients"]["refused"] == "missing"
    assert files["joined"]["role"] == "snapshot" and files["joined"]["bytes"] > 0
    assert files["joined"]["nodes"][0]["kind"] == "combine"
    assert files["loans"]["bytes"] == (data_dir / "loans.csv").stat().st_size
    assert told["runs"] == 1 and told["live"] == []
    assert told["inherited"] == [{"id": "region", "type": "string", "value": "North", "level": "project"}]


def test_what_does_not_go_is_said_and_can_be_chosen(api, totals, out_dir, data_dir, tmp_path):  # noqa: F811
    answer = ok(export(api, totals, out_dir, name="Without data"))
    assert Path(answer["written"]).name == "Without data.broomflow"
    assert [(item["kind"], item["name"], item["file"]) for item in answer["requires"]] == [
        ("data", "loans", "data/loans.csv"), ("data", "clients", "data/clients.csv")]
    with zipfile.ZipFile(answer["written"]) as archive:  # nor the folder where it was
        assert all(str(data_dir.name) + "\\\\" not in archive.read(name).decode("utf-8") for name in archive.namelist())

    another_project(api, tmp_path)
    (data_dir / "few.csv").write_text(FEW, encoding="utf-8")
    clients = ok(api.post("/api/datasets/import", json={"path": str(data_dir / "clients.csv"), "name": "People"}))
    people = clients["manifest"]["datasets"][0]
    told = ok(inspect(api, answer["written"]))
    assert [(item["node"], item["status"]) for item in told["sources"]] == [
        ("s_loans", "missing"), ("s_clients", "missing")] and told["missing"] == []

    later = ok(bring(api, answer["written"]))["workflow"]
    assert failed(run(api, later))[1] == "workflow_unresolved_source"
    chosen = ok(bring(api, answer["written"], s_loans={"file": str(data_dir / "few.csv")},
                      s_clients={"dataset": people["id"]}))["workflow"]
    # with the history that the loans had: those of more than 150
    assert totals_of(api, chosen, ok(run(api, chosen))) == [["Retail", 1000]]
    config = {item["id"]: item["config"] for item in chosen["document"]["definition"]["nodes"]}
    assert config["s_clients"] == {"source": "People"} and config["s_loans"]["source"] == "loans"


def test_a_dataset_of_the_same_name_is_used_unless_its_file_is_chosen(api, sent, data_dir, tmp_path):  # noqa: F811
    another_project(api, tmp_path)
    data_dir.mkdir()
    (data_dir / "loans.csv").write_text(FEW, encoding="utf-8")
    loans = ok(api.post("/api/datasets/import", json={"path": str(data_dir / "loans.csv")}))["manifest"]["datasets"][0]
    assert ok(inspect(api, sent))["sources"][0]["dataset"] == loans["id"]

    def read_by(workflow):
        found = ok(run(api, workflow, scope="until", targets=["s_loans"]))
        return [row[0] for row in rows(api, workflow, found, "s_loans")["rows"]]

    assert read_by(ok(bring(api, sent))["workflow"]) == [7, 8]
    own = ok(bring(api, sent, s_loans={"own": True}))["workflow"]
    assert read_by(own) == [2, 3]
    source = next(item for item in own["document"]["definition"]["nodes"] if item["id"] == "s_loans")
    assert source["config"]["source"] == "loans (2)"


def test_a_choice_that_cannot_be_is_refused_and_nothing_is_added(api, sent, data_dir, tmp_path):  # noqa: F811
    folder = another_project(api, tmp_path)
    data_dir.mkdir()
    (data_dir / "notes.docx").write_text("x", encoding="utf-8")
    pd.DataFrame({"loan_id": [1]}).to_pickle(data_dir / "loans.pkl")
    for choice, error in (({"s_loans": {"dataset": "ds_none"}}, (404, "dataset_not_found")),
                          ({"s_loans": {"file": str(data_dir / "none.csv")}}, (404, "not_found")),
                          ({"s_loans": {"file": str(data_dir / "notes.docx")}}, (400, "unsupported_file")),
                          ({"s_loans": {"file": str(data_dir / "loans.pkl")}}, (400, "unsupported_file")),
                          ({"joined": {"own": True}}, (422, "invalid_request"))):
        assert failed(bring(api, sent, **choice)) == error
    assert bring(api, sent, s_loans={}).status_code == 422
    assert ok(api.get("/api/workflows")) == [] and left_over(folder) == ([], [])


def test_a_project_that_is_closed_meanwhile_does_not_get_it(api, sent, tmp_path, monkeypatch):
    first = another_project(api, tmp_path)
    real, projects = core_adapter.extract_bundle, []

    def extract(*args, **options):
        projects.append(another_project(api, tmp_path, "Later"))  # while the file is taken out
        return real(*args, **options)

    monkeypatch.setattr(core_adapter, "extract_bundle", extract)
    assert failed(bring(api, sent)) == (409, "no_project")
    assert ok(api.get("/api/workflows")) == []
    assert [left_over(folder) for folder in (first, *projects)] == [([], [])] * 2


def test_only_the_values_that_were_chosen_go(api, datasets, out_dir):  # noqa: F811
    ok(project_values(api, {"id": "low", "type": "integer", "default": 150},
                      {"id": "secret", "type": "string", "default": "s3cr3t"}))
    over = {**node("over", "operation", operation="filter_rows", kwargs={"where": "balance > low"}),
            "bindings": {"low": {"parameter": "low"}}}
    workflow = declared(api, build(api, [node("s_loans", "source", source="loans"), over,
                                         node("out", "output", name="totals")],
                                   [edge("s_loans", "over"), edge("over", "out")]),
                        {"id": "low", "type": "integer"}, {"id": "secret", "type": "string"})
    answer = ok(export(api, workflow, out_dir, parameters=["low"]))
    assert answer["inherited"] == ["low"]
    assert [item for item in answer["requires"] if item["kind"] == "parameter"] == [
        {"kind": "parameter", "name": "secret", "type": "string", "nodes": []}]
    with zipfile.ZipFile(answer["written"]) as archive:
        assert all(b"s3cr3t" not in archive.read(name) for name in archive.namelist())
    alone = ok(export(api, workflow, out_dir, format="json", parameters=[]))
    assert alone["inherited"] == [] and "s3cr3t" not in Path(alone["written"]).read_text(encoding="utf-8")
    assert ok(export(api, workflow, out_dir, format="json", name="All"))["inherited"] == ["low", "secret"]


def test_what_a_workflow_follows_is_fixed_or_stays_followed(api, datasets, out_dir, tmp_path):  # noqa: F811
    save_function(api)
    live = follow(api, through(api, datasets["loans"], operation(api), "custom"), "live")
    assert ok(api.get(f"/api/workflows/{live['id']}/export"))["live"] == ["Double the balance"]
    fixed = ok(export(api, live, out_dir, data=True, name="fixed"))
    assert fixed["pinned"] == ["Double the balance"] and fixed["requires"] == []
    linked = ok(export(api, live, out_dir, data=True, name="linked", follow=True))
    assert linked["pinned"] == [] and [item["kind"] for item in linked["requires"]] == ["component"]
    assert ok(inspect(api, linked["written"]))["missing"] == []  # this project has it

    another_project(api, tmp_path)
    assert [(item["kind"], item["name"]) for item in ok(inspect(api, linked["written"]))["missing"]] == [
        ("component", "Double the balance")]
    assert failed(run(api, ok(bring(api, linked["written"]))["workflow"])) == (422, "workflow_unresolved_component")


def test_the_code_of_a_bundle_waits_to_be_trusted(api, datasets, out_dir, tmp_path):  # noqa: F811
    save_function(api)
    workflow = through(api, datasets["loans"], operation(api), "custom")
    written = ok(export(api, workflow, out_dir, data=True))["written"]
    trusted = ok(inspect(api, written))["functions"]
    assert [(item["name"], item["trusted"]) for item in trusted] == [("double", True)]  # written in this app

    (tmp_path / "config" / trust.FUNCTIONS_FILE).unlink()
    another_project(api, tmp_path)
    told = ok(inspect(api, written))
    assert [(item["name"], item["trusted"]) for item in told["functions"]] == [("double", False)]
    assert {item["name"] for item in told["packages"]} == {"databroom", "pandas", "polars"}
    assert all(item["version"] == item["installed"] for item in told["packages"])
    result = ok(run(api, ok(bring(api, written))["workflow"]))
    assert result["status"] == "failed" and by_node(result)["n"]["code"] == "untrusted_code"


def test_the_file_of_a_workflow_alone_is_looked_at_too(api, totals, out_dir, data_dir, tmp_path):  # noqa: F811
    written = Path(ok(export(api, freeze(api, totals, "joined"), out_dir, format="json"))["written"])
    another_project(api, tmp_path)
    (data_dir / "clients.csv").unlink()
    told = ok(inspect(api, written))
    assert (told["format"], told["runs"], told["missing"]) == ("json", False, [])
    assert [(item["name"], item["status"]) for item in told["sources"]] == [("loans", "found"), ("clients", "missing")]
    shutil.rmtree(out_dir / "Totals_snapshots")
    assert [(item["kind"], item["name"], item["nodes"][0]["id"]) for item in ok(inspect(api, written))["missing"]] == [
        ("snapshot", "joined", "joined")]
    (data_dir / "people.csv").write_text("client_id,segment\n10,All\n20,All\n", encoding="utf-8")
    brought = ok(bring(api, written, s_clients={"file": str(data_dir / "people.csv")}))["workflow"]
    document = brought["document"]
    del next(item for item in document["definition"]["nodes"] if item["id"] == "joined")["snapshot"]
    live = put(api, brought, document)
    assert totals_of(api, live, ok(run(api, live))) == [["All", 500]]


# -- what should not be there -------------------------------------------------------------------------------------

def rewritten(origin, target, change):
    """A copy of a bundle whose files are ``change(names -> contents)``, with their hashes noted again."""
    with zipfile.ZipFile(origin) as archive:
        contents = {name: archive.read(name) for name in archive.namelist()}
    manifest = json.loads(contents.pop("manifest.json"))
    roles = {item["path"]: item["role"] for item in manifest["files"]}
    change(contents)
    core_workflow.write_bundle(target, [core_workflow.BundleItem(name, roles.get(name, "data"), content)
                                        for name, content in contents.items()],
                               kind=manifest["kind"], name=manifest["name"], main=manifest["main"])
    return target


def test_a_bundle_made_to_do_harm_is_refused_and_nothing_is_left(api, sent, tmp_path):
    folder = another_project(api, tmp_path)
    before = sorted(path for path in tmp_path.rglob("*"))
    bad = tmp_path / "bad.broomflow"
    shutil.copyfile(sent, bad)
    with zipfile.ZipFile(bad, "a") as archive:
        archive.writestr("../../out.txt", "out")
    out = rewritten(sent, tmp_path / "reads out.broomflow", lambda files: files.update({
        "workflow.json": files["workflow.json"].replace(b"data/loans.csv", b"../../secret.csv")}))
    broken = tmp_path / "broken.broomflow"
    broken.write_bytes(sent.read_bytes()[:-200])
    for file, code in ((bad, "workflow_unsafe_bundle"), (out, "workflow_unsafe_bundle"),
                       (broken, "workflow_not_a_bundle")):
        assert failed(inspect(api, file)) == (422, code) and failed(bring(api, file)) == (422, code)
        file.unlink()
    assert ok(api.get("/api/workflows")) == [] and left_over(folder) == ([], [])
    assert sorted(path for path in tmp_path.rglob("*") if path.name != "cache") == [
        path for path in before if path.name != "cache"]


def test_data_that_is_not_what_the_workflow_says_is_refused(api, sent, tmp_path):
    folder = another_project(api, tmp_path)

    def change(files):
        name = next(name for name in files if name.startswith("snapshots/"))
        files[name] = files[name] + b" "

    other = rewritten(sent, tmp_path / "other.broomflow", change)
    assert failed(bring(api, other)) == (422, "workflow_invalid_bundle")
    assert ok(api.get("/api/workflows")) == [] and left_over(folder)[1] == []


def test_a_record_of_runs_that_is_not_one_does_not_stop_it(api, sent, tmp_path):
    another_project(api, tmp_path)

    def spoil(files):
        record = json.loads(files["runs/history.json"])
        good = record["runs"][0]
        record["runs"] = [
            {**good, "run_id": 7}, {**good, "nodes": [{"node_id": "x"}]}, {**good, "status": "<b>"}, "x",
            {**good, "seconds": float("nan")}, {**good, "extra": {"a": 1}, "artifacts": [{"path": "C:/x.csv", "z": 1}]}]
        files["runs/history.json"] = json.dumps(record).encode("utf-8")

    brought = ok(bring(api, rewritten(sent, tmp_path / "a.broomflow", spoil)))["workflow"]
    record = ok(api.get(f"/api/workflows/{brought['id']}/history"))
    assert len(record) == 1 and "extra" not in record[0] and record[0]["artifacts"] == [{"path": "C:/x.csv"}]
    for text in (b"nothing", b"[]", b'{"format": "databroom-runs", "version": 1, "runs": 3}'):
        spoiled = rewritten(sent, tmp_path / f"{len(text)}.broomflow",
                            lambda files: files.update({"runs/history.json": text}))
        brought = ok(bring(api, spoiled))["workflow"]
        assert ok(api.get(f"/api/workflows/{brought['id']}/history")) == []


def test_a_bundle_of_something_else_says_where_it_goes(api, sent, tmp_path):
    another_project(api, tmp_path)
    for kind, code in (("project", "bundle_of_project"), ("recipe", "bundle_unknown")):
        file = tmp_path / f"{kind}.broomflow"
        core_workflow.write_bundle(file, [core_workflow.BundleItem("a.json", "x", b"{}")], kind=kind, name="A",
                                   main="a.json")
        assert failed(inspect(api, file)) == (422, code) and failed(bring(api, file)) == (422, code)
    renamed = sent.with_suffix(".zip")  # it is one whatever it is called
    shutil.copyfile(sent, renamed)
    assert ok(inspect(api, renamed))["format"] == "bundle"
    assert failed(inspect(api, tmp_path / "none.broomflow")) == (404, "not_found")


def test_an_export_asks_before_it_replaces_and_never_a_file_of_the_project(api, totals, out_dir):  # noqa: F811
    ok(export(api, totals, out_dir))
    assert failed(export(api, totals, out_dir)) == (409, "file_exists")
    ok(export(api, totals, out_dir, overwrite=True, data=True))
    assert sorted(path.name for path in out_dir.iterdir()) == ["Totals.broomflow"]
    ok(api.post("/api/project/save"))
    own = project_folder(api) / "workflows"
    assert failed(export(api, totals, own, format="json", name=totals["id"], overwrite=True)) == (409, "protected_file")


def test_both_can_be_given_up(api, totals, sent, out_dir, tmp_path, monkeypatch):  # noqa: F811
    folder = another_project(api, tmp_path)
    workflow = ok(bring(api, sent))["workflow"]
    kept = left_over(folder)
    monkeypatch.setattr(function_runner, "cancelled", lambda: True)
    assert failed(export(api, workflow, out_dir, name="half", data=True)) == (409, "task_cancelled")
    assert failed(bring(api, sent)) == (409, "task_cancelled")
    monkeypatch.undo()
    assert [path.name for path in out_dir.iterdir()] == [sent.name] and left_over(folder) == kept
    assert len(ok(api.get("/api/workflows"))) == 1
    answer = api.post("/api/workflows/import", json={"path": str(sent)}, headers=TASK)
    assert answer.status_code in (200, 202)
