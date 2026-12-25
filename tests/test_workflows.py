"""A project's workflows (Core's databroom-workflow files): kept in memory and in the recovery copy until the project is
saved, like the datasets' steps, and never lost or rewritten by surprise."""

import json
from importlib import resources
from pathlib import Path

import jsonschema
import pytest
from databroom import workflow as core_workflow
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.projects import manifest as mf

HEADERS = {"X-Databroom-Client": "1"}
NOTHING = {"undo": 0, "redo": 0, "undo_changes_results": False, "redo_changes_results": False}
SCHEMA = json.loads(resources.files("databroom_gui.projects").joinpath("project.schema.json").read_text("utf-8"))


def start(tmp_path):
    """A window of the app. Leaving the ``with`` stops it like Ctrl+C."""
    return TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1", headers=HEADERS)


@pytest.fixture
def api(tmp_path):
    with start(tmp_path) as client:
        yield client


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def failed(response):
    return response.status_code, response.json()["detail"]["code"]


def new_project(api, tmp_path, name="Demo"):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": name}))["path"])


def create(api, name="Monthly"):
    return ok(api.post("/api/workflows", json={"name": name}))["workflow"]


def edited(document, name="Monthly"):
    """The document with two connected nodes, their positions, a note and a key no version knows yet."""
    result = json.loads(json.dumps(document))
    result["name"] = name
    result["definition"]["nodes"] = [{"id": "n_1", "kind": "source", "config": {"source": "loans"}},
                                     {"id": "n_2", "kind": "output", "config": {"name": "Préstamos"}}]
    result["definition"]["edges"] = [{"id": "e_1", "from": {"node": "n_1", "port": "dataset"},
                                      "to": {"node": "n_2", "port": "input"}}]
    result["presentation"]["positions"] = {"n_1": {"x": 0, "y": 0}, "n_2": {"x": 0.5, "y": 160}}
    result["presentation"]["annotations"] = [{"id": "a_1", "type": "note", "text": "**Fuente**"}]
    result["from_a_later_release"] = {"kept": [1, None, True]}
    return result


def update(api, workflow, document):
    return api.put(f"/api/workflows/{workflow['id']}", json={"document": document, "revision": workflow["revision"]})


def get(api, workflow_id):
    return ok(api.get(f"/api/workflows/{workflow_id}"))


def listed(api):
    return ok(api.get("/api/workflows"))


def manifest_of(folder):
    return json.loads((folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))


def file_of(folder, workflow_id):
    entry = next(item for item in manifest_of(folder)["workflows"] if item["id"] == workflow_id)
    return folder / entry["path"]


def reopen(api, folder, **more):
    ok(api.post("/api/project/close", json={"discard": True}))
    return ok(api.post("/api/projects/open", json={"path": str(folder), **more}))


def test_a_new_workflow_is_unsaved_until_the_project_is_saved(api, tmp_path):
    folder = new_project(api, tmp_path)
    state = ok(api.post("/api/workflows", json={"name": "  Monthly  "}))
    workflow = state["workflow"]
    assert state["dirty"] and workflow["document"]["name"] == "Monthly"
    assert [item["name"] for item in state["manifest"]["workflows"]] == ["Monthly"]
    assert not list((folder / "workflows").glob("*.json")) and manifest_of(folder)["workflows"] == []
    ok(api.post("/api/project/save"))
    saved = json.loads(file_of(folder, workflow["id"]).read_text(encoding="utf-8"))
    assert saved == workflow["document"]
    jsonschema.validate(saved, core_workflow.workflow_schema())
    jsonschema.validate(manifest_of(folder), SCHEMA)


def test_definition_and_presentation_come_back_as_they_were(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    document = edited(workflow["document"], "Renamed")
    state = ok(update(api, workflow, document))
    assert state["workflow"]["document"] == document
    assert state["workflow"]["revision"] != workflow["revision"]
    assert state["manifest"]["workflows"][0]["name"] == "Renamed"
    ok(api.post("/api/project/save"))
    reopen(api, folder)
    again = get(api, workflow["id"])
    assert again == {**state["workflow"], "history": NOTHING}  # what can be undone lasts while the project is open
    assert listed(api)[0]["problem"] is None


def test_the_same_document_changes_nothing(api, tmp_path):
    new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    state = ok(update(api, workflow, workflow["document"]))
    assert not state["dirty"] and state["workflow"]["revision"] == workflow["revision"]


def test_an_edit_of_an_older_revision_is_refused(api, tmp_path):
    new_project(api, tmp_path)
    workflow = create(api)
    ok(update(api, workflow, edited(workflow["document"], "First")))
    assert failed(update(api, workflow, edited(workflow["document"], "Second"))) == (409, "revision_conflict")
    assert get(api, workflow["id"])["document"]["name"] == "First"


@pytest.mark.parametrize("change, code", [
    (lambda d: d.pop("definition"), "workflow_invalid_format"),
    (lambda d: d["definition"]["nodes"].append(dict(d["definition"]["nodes"][0])), "workflow_duplicate_id"),
    (lambda d: d.update(version=999), "workflow_unsupported_version"),
    (lambda d: d["definition"].update(parameters=[{"id": "p", "type": "float", "default": "1"}]),
     "workflow_incompatible_type"),
    (lambda d: d.update(id="wf_other"), "workflow_id_changed"),
])
def test_a_document_that_is_not_valid_changes_nothing(api, tmp_path, change, code):
    new_project(api, tmp_path)
    workflow = create(api)
    ok(update(api, workflow, edited(workflow["document"])))
    workflow = get(api, workflow["id"])
    document = json.loads(json.dumps(workflow["document"]))
    change(document)
    assert failed(update(api, workflow, document)) == (422, code)
    assert get(api, workflow["id"]) == workflow


def test_unknown_workflow_and_no_project(api, tmp_path):
    assert failed(api.get("/api/workflows")) == (409, "no_project")
    assert failed(api.post("/api/workflows", json={"name": "x"})) == (409, "no_project")
    new_project(api, tmp_path)
    assert failed(api.get("/api/workflows/wf_none")) == (404, "workflow_not_found")
    assert failed(api.delete("/api/workflows/wf_none")) == (404, "workflow_not_found")
    assert failed(api.post("/api/workflows", json={"name": "  "})) == (400, "invalid_name")


def test_unsaved_changes_survive_an_unexpected_close(tmp_path):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        workflow = create(api)
        ok(api.post("/api/project/save"))
        document = ok(update(api, workflow, edited(workflow["document"], "Unsaved")))["workflow"]["document"]
        added = create(api, "Second")
    saved = file_of(folder, workflow["id"]).read_text(encoding="utf-8")
    assert json.loads(saved) == workflow["document"]
    with start(tmp_path) as api:
        assert failed(api.post("/api/projects/open", json={"path": str(folder)})) == (409, "recovery_pending")
        state = ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert state["dirty"]
        assert get(api, workflow["id"])["document"] == document
        assert get(api, added["id"]) == added
        ok(api.post("/api/project/save"))
        assert json.loads(file_of(folder, workflow["id"]).read_text(encoding="utf-8")) == document
        assert file_of(folder, added["id"]).is_file()
        assert not (folder / ".databroom" / "recovery.json").exists()


def test_a_change_of_a_workflow_alone_is_offered_for_recovery(tmp_path):
    """The manifest may be the same as the saved one: the second edit within a second changes only the file."""
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        workflow = create(api)
        ok(api.post("/api/project/save"))
        document = json.loads(json.dumps(workflow["document"]))
        document["metadata"]["description"] = "changed"
        ok(update(api, workflow, document))
    copy_path = folder / ".databroom" / "recovery.json"
    copy = json.loads(copy_path.read_text(encoding="utf-8"))
    copy["manifest"] = manifest_of(folder)  # as if nothing but the workflow differed
    copy_path.write_text(json.dumps(copy), encoding="utf-8")
    with start(tmp_path) as api:
        assert failed(api.post("/api/projects/open", json={"path": str(folder)})) == (409, "recovery_pending")
        assert ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))["dirty"]
        assert get(api, workflow["id"])["document"] == document


def test_discarding_the_changes_leaves_the_saved_workflow(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    ok(update(api, workflow, edited(workflow["document"])))
    reopen(api, folder)
    assert get(api, workflow["id"]) == workflow


def test_removing_a_workflow_deletes_its_file_on_save_keeping_a_copy(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    path = file_of(folder, workflow["id"])
    state = ok(api.delete(f"/api/workflows/{workflow['id']}"))
    assert state["dirty"] and state["manifest"]["workflows"] == [] and path.is_file()
    ok(api.post("/api/project/save"))
    assert not path.exists()
    backup = folder / ".databroom" / "workflows" / f"{path.name}.bak"
    assert json.loads(backup.read_text(encoding="utf-8")) == workflow["document"]


def test_a_save_keeps_the_previous_version_of_a_workflow(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    ok(update(api, workflow, edited(workflow["document"])))
    ok(api.post("/api/project/save"))
    backup = folder / ".databroom" / "workflows" / f"{file_of(folder, workflow['id']).name}.bak"
    assert json.loads(backup.read_text(encoding="utf-8")) == workflow["document"]


def test_a_save_that_fails_keeps_the_file_and_the_changes(api, tmp_path, monkeypatch):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    document = ok(update(api, workflow, edited(workflow["document"])))["workflow"]["document"]

    def fail(*_):
        raise OSError("disk full")

    with monkeypatch.context() as patched:
        patched.setattr(core_workflow, "save_workflow", fail)
        assert failed(api.post("/api/project/save")) == (400, "write_failed")
    assert json.loads(file_of(folder, workflow["id"]).read_text(encoding="utf-8")) == workflow["document"]
    assert get(api, workflow["id"])["document"] == document and ok(api.get("/api/project"))["dirty"]


def test_a_workflow_of_a_newer_version_is_listed_and_never_changed(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    path = file_of(folder, workflow["id"])
    newer = json.dumps({**workflow["document"], "version": 999})
    path.write_text(newer, encoding="utf-8")
    reopen(api, folder)
    assert listed(api)[0]["problem"]["code"] == "workflow_unsupported_version"
    assert failed(api.get(f"/api/workflows/{workflow['id']}")) == (422, "workflow_unsupported_version")
    assert failed(update(api, workflow, workflow["document"])) == (422, "workflow_unsupported_version")
    ok(api.patch("/api/project", json={"name": "Another"}))
    ok(api.post("/api/project/save"))
    assert path.read_text(encoding="utf-8") == newer
    ok(api.delete(f"/api/workflows/{workflow['id']}"))
    ok(api.post("/api/project/save"))
    assert path.read_text(encoding="utf-8") == newer  # removed from the project, not from the disk


def test_a_missing_file_is_reported(api, tmp_path):
    folder = new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    file_of(folder, workflow["id"]).unlink()
    reopen(api, folder)
    assert listed(api)[0]["problem"]["code"] == "not_found"
    assert failed(api.get(f"/api/workflows/{workflow['id']}")) == (404, "not_found")


def test_export_and_import(api, tmp_path):
    new_project(api, tmp_path, "First")
    workflow = create(api)
    document = ok(update(api, workflow, edited(workflow["document"])))["workflow"]["document"]
    out = tmp_path / "out"
    out.mkdir()
    body = {"folder": str(out), "name": "shared"}
    written = Path(ok(api.post(f"/api/workflows/{workflow['id']}/export", json=body))["written"])
    assert written == out / "shared.json" and json.loads(written.read_text(encoding="utf-8")) == document
    assert failed(api.post(f"/api/workflows/{workflow['id']}/export", json=body)) == (409, "file_exists")
    ok(api.post(f"/api/workflows/{workflow['id']}/export", json={**body, "overwrite": True}))
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={"discard": False}))
    new_project(api, tmp_path, "Second")
    first = ok(api.post("/api/workflows/import", json={"path": str(written)}))["workflow"]
    second = ok(api.post("/api/workflows/import", json={"path": str(written)}))["workflow"]
    assert first["document"] == second["document"] == document
    assert first["id"] == document["id"] and second["id"] != first["id"]
    assert len(listed(api)) == 2


def test_a_file_that_is_not_a_workflow_is_not_imported(api, tmp_path):
    new_project(api, tmp_path)
    pipeline = tmp_path / "pipeline.json"
    pipeline.write_text(json.dumps({"format": "databroom-pipeline", "version": 2, "steps": []}), encoding="utf-8")
    assert failed(api.post("/api/workflows/import", json={"path": str(pipeline)})) == (422, "workflow_invalid_format")
    missing = {"path": str(tmp_path / "none.json")}
    assert failed(api.post("/api/workflows/import", json=missing)) == (404, "not_found")
    assert listed(api) == [] and not ok(api.get("/api/project"))["dirty"]


def test_a_quick_session_keeps_its_workflows_when_saved_as_a_project(api, tmp_path):
    ok(api.post("/api/projects/quick-session", json={}))
    workflow = create(api)
    state = ok(api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Kept"}))
    folder = Path(state["path"])
    assert json.loads(file_of(folder, workflow["id"]).read_text(encoding="utf-8")) == workflow["document"]
    assert get(api, workflow["id"]) == workflow


def test_a_project_saved_without_the_section_opens(api, tmp_path):
    folder = new_project(api, tmp_path)
    document = manifest_of(folder)
    del document["workflows"]
    (folder / mf.MANIFEST_NAME).write_text(json.dumps(document), encoding="utf-8")
    assert reopen(api, folder)["manifest"]["workflows"] == []
    assert listed(api) == []


@pytest.mark.parametrize("path", ["../outside.json", "workflows/../../outside.json", "C:/outside.json",
                                  "datasets/x.json", "workflows/x.txt"])
def test_a_workflow_path_outside_its_folder_is_refused(api, tmp_path, path):
    folder = new_project(api, tmp_path)
    document = manifest_of(folder)
    document["workflows"] = [{"id": "wf_1", "name": "x", "path": path}]
    (folder / mf.MANIFEST_NAME).write_text(json.dumps(document), encoding="utf-8")
    ok(api.post("/api/project/close", json={"discard": True}))
    assert failed(api.post("/api/projects/open", json={"path": str(folder)})) == (400, "invalid_manifest")
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(document, SCHEMA)


def test_the_catalog_has_the_node_kinds_and_every_operation(api):
    catalog = ok(api.get("/api/workflow-catalog"))
    kinds = {item["kind"]: item for item in catalog["nodes"]}
    assert set(kinds) == {"source", "operation", "combine", "validation", "custom", "subpipeline", "value",
                          "if", "switch", "select", "assert", "output", "for_each", "loop_input", "collection", "show"}
    assert {item["name"] for item in catalog["port_types"]} >= {"dataset", "float", "date"}
    # parameters and texts are the ones of /api/operations: the catalog only adds what the graph needs, among it
    # which of those parameters a node is configured with (their names)
    named = [operation["name"] for item in catalog["nodes"] for operation in item.get("operations", [])]
    assert sorted(named) == sorted(item["name"] for item in ok(api.get("/api/operations")))
    join = next(item for item in kinds["combine"]["operations"] if item["name"] == "join")
    assert [port["name"] for port in join["inputs"]] == ["left", "right"]
    assert "how" in join["params"] and "other" not in join["params"]  # the other table comes from a connection
    assert "description" not in join


def test_a_workflow_that_cannot_run_is_saved_with_its_problems(api, tmp_path):
    new_project(api, tmp_path)
    workflow = create(api)
    assert workflow["graph"] == {"issues": [], "ports": {}, "bindings": {}, "untrusted": [], "notices": [],
                                 "components": {}, "parameters": [], "inside": {}}
    document = edited(workflow["document"])
    document["definition"]["edges"] = []
    saved = ok(update(api, workflow, document))["workflow"]
    assert [(item["code"], item["node_id"]) for item in saved["graph"]["issues"]] == [("workflow_missing_input", "n_2")]
    assert [port["name"] for port in saved["graph"]["ports"]["n_2"]["inputs"]] == ["input"]
    ok(api.post("/api/project/save"))
    assert get(api, workflow["id"]) == saved


def test_checking_a_document_changes_nothing(api, tmp_path):
    new_project(api, tmp_path)
    workflow = create(api)
    ok(api.post("/api/project/save"))
    document = edited(workflow["document"])
    document["definition"]["nodes"].insert(1, {"id": "n_3", "kind": "operation",
                                               "config": {"operation": "drop_duplicates"}})
    document["definition"]["edges"] = [
        {"id": "e_1", "from": {"node": "n_3", "port": "result"}, "to": {"node": "n_3", "port": "input"}},
        {"id": "e_2", "from": {"node": "n_1", "port": "dataset"}, "to": {"node": "n_2", "port": "rows"}},
    ]
    report = ok(api.post("/api/workflows/check", json={"document": document}))
    found = {(item["code"], item["node_id"], item["edge_id"]) for item in report["issues"]}
    assert found == {("workflow_cycle", "n_3", None), ("workflow_unknown_port", "n_2", "e_2"),
                     ("workflow_missing_input", "n_2", None)}
    assert get(api, workflow["id"]) == workflow and not ok(api.get("/api/project"))["dirty"]
    assert failed(api.post("/api/workflows/check", json={"document": {}})) == (422, "workflow_invalid_format")


# -- undo and redo ---------------------------------------------------------------------------------------------


def step(api, workflow, way):
    return api.post(f"/api/workflows/{workflow['id']}/{way}", json={"revision": workflow["revision"]})


def moved(document, x=40):
    result = json.loads(json.dumps(document))
    result["presentation"]["positions"]["n_1"] = {"x": x, "y": 0}
    return result


def looked_at(document, zoom=0.5):
    result = json.loads(json.dumps(document))
    result["presentation"]["viewport"] = {"x": 10, "y": 20, "zoom": zoom}
    return result


def test_each_change_is_undone_and_redone(api, tmp_path):
    new_project(api, tmp_path)
    empty = create(api)
    assert empty["history"] == NOTHING
    built = ok(update(api, empty, edited(empty["document"])))["workflow"]
    drawn = ok(update(api, built, moved(built["document"])))["workflow"]
    assert drawn["history"] == {**NOTHING, "undo": 2}  # the last change only draws
    back = ok(step(api, drawn, "undo"))["workflow"]
    assert back["document"] == built["document"] and back["revision"] == built["revision"]
    assert back["history"] == {"undo": 1, "redo": 1, "undo_changes_results": True, "redo_changes_results": False}
    start_over = ok(step(api, back, "undo"))
    assert start_over["workflow"]["document"] == empty["document"]
    assert start_over["workflow"]["history"] == {**NOTHING, "redo": 2, "redo_changes_results": True}
    assert start_over["manifest"]["workflows"][0]["name"] == "Monthly"
    again = ok(step(api, ok(step(api, start_over["workflow"], "redo"))["workflow"], "redo"))["workflow"]
    assert again["document"] == drawn["document"] and again["history"] == {**NOTHING, "undo": 2}


def test_a_new_change_forgets_what_was_undone(api, tmp_path):
    new_project(api, tmp_path)
    empty = create(api)
    built = ok(update(api, empty, edited(empty["document"])))["workflow"]
    back = ok(step(api, built, "undo"))["workflow"]
    other = ok(update(api, back, edited(back["document"], "Other")))["workflow"]
    assert other["history"]["redo"] == 0
    assert failed(step(api, other, "redo")) == (409, "nothing_to_redo")


def test_looking_around_is_not_a_change_to_undo(api, tmp_path):
    new_project(api, tmp_path)
    empty = create(api)
    built = ok(update(api, empty, edited(empty["document"])))["workflow"]
    zoomed = ok(update(api, built, looked_at(built["document"])))["workflow"]
    assert zoomed["history"]["undo"] == 1
    back = ok(step(api, zoomed, "undo"))["workflow"]
    # the change is undone and the view stays where the user left it
    assert back["document"]["definition"]["nodes"] == []
    assert back["document"]["presentation"]["viewport"] == {"x": 10, "y": 20, "zoom": 0.5}
    panned = ok(update(api, back, looked_at(back["document"], 2)))["workflow"]
    assert panned["history"]["redo"] == 1
    again = ok(step(api, panned, "redo"))["workflow"]
    assert again["document"]["definition"] == built["document"]["definition"]
    assert again["document"]["presentation"]["viewport"]["zoom"] == 2


def test_undo_is_refused_on_an_older_revision_and_with_nothing_left(api, tmp_path):
    new_project(api, tmp_path)
    empty = create(api)
    assert failed(step(api, empty, "undo")) == (409, "nothing_to_undo")
    built = ok(update(api, empty, edited(empty["document"])))["workflow"]
    assert failed(step(api, empty, "undo")) == (409, "revision_conflict")
    assert get(api, empty["id"]) == built


def test_undo_after_saving_leaves_the_project_to_be_saved(api, tmp_path):
    folder = new_project(api, tmp_path)
    empty = create(api)
    built = ok(update(api, empty, edited(empty["document"])))["workflow"]
    ok(api.post("/api/project/save"))
    state = ok(step(api, built, "undo"))
    assert state["dirty"]
    ok(api.post("/api/project/save"))
    assert json.loads(file_of(folder, empty["id"]).read_text(encoding="utf-8")) == empty["document"]


def test_a_removed_workflow_keeps_no_history(api, tmp_path):
    folder = new_project(api, tmp_path)
    empty = create(api)
    ok(update(api, empty, edited(empty["document"])))
    ok(api.delete(f"/api/workflows/{empty['id']}"))
    assert failed(step(api, empty, "undo")) == (404, "workflow_not_found")
    reopen(api, folder)
    assert listed(api) == []


def test_what_can_be_undone_is_recovered_with_the_changes(tmp_path):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        empty = create(api)
        ok(api.post("/api/project/save"))
        built = ok(update(api, empty, edited(empty["document"])))["workflow"]
        drawn = ok(update(api, built, moved(built["document"])))["workflow"]
        ok(step(api, drawn, "undo"))
    with start(tmp_path) as api:
        ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        workflow = get(api, empty["id"])
        assert workflow["history"] == {"undo": 1, "redo": 1, "undo_changes_results": True,
                                       "redo_changes_results": False}
        assert ok(step(api, workflow, "undo"))["workflow"]["document"] == empty["document"]


def test_a_damaged_entry_of_the_recovered_history_is_left_out(tmp_path):
    with start(tmp_path) as api:
        folder = new_project(api, tmp_path)
        empty = create(api)
        ok(api.post("/api/project/save"))
        ok(update(api, empty, edited(empty["document"])))
    copy_path = folder / ".databroom" / "recovery.json"
    copy = json.loads(copy_path.read_text(encoding="utf-8"))
    another = {**empty["document"], "id": "wf_other"}
    copy["history"]["workflows"]["undo"][empty["id"]] = [{"format": "x"}, another, empty["document"]]
    copy_path.write_text(json.dumps(copy), encoding="utf-8")
    with start(tmp_path) as api:
        ok(api.post("/api/projects/open", json={"path": str(folder), "recover": True}))
        assert get(api, empty["id"])["history"]["undo"] == 1
