"""GUI 0.3: join / concat with other datasets through snapshots (D4), project format v2 (D6), pipelines
with snapshots (D8)."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import manifest as mf

ORDERS = "order;client;amount\n1;10;5.5\n2;20;7\n3;10;1\n4;30;2\n"
CLIENTS = "client;name\n10;Ana\n20;Luis\n30;Eva\n"
MORE = "order;client;amount\n5;20;9\n"


@pytest.fixture
def project(api, tmp_path):
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Combine"})
    for name, text in (("orders.csv", ORDERS), ("clients.csv", CLIENTS), ("more.csv", MORE)):
        (tmp_path / name).write_text(text, encoding="utf-8")
    ids = {}
    for name in ("orders", "clients", "more"):
        state = api.post("/api/datasets/import", json={"path": str(tmp_path / f"{name}.csv"), "sep": ";"}).json()
        ids[name] = state["manifest"]["datasets"][-1]["id"]
    return tmp_path / "work" / "Combine", ids


def join(api, ids, **extra):
    kwargs = {"other": ids["clients"], "on": ["client"], "validate": "m:1", **extra}
    return api.post(f"/api/datasets/{ids['orders']}/steps", json={"function": "join", "kwargs": kwargs})


def rows(api, dataset_id):
    return api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 0, "limit": 20}).json()["rows"]


def snapshots(state):
    return state["manifest"]["snapshots"]


def files(folder):
    return sorted(path.name for path in (folder / "snapshots").iterdir())


def code(response):
    return response.status_code, response.json()["detail"]["code"]


def test_join_takes_a_snapshot_of_the_other_dataset(api, project):
    folder, ids = project
    response = join(api, ids)
    assert response.status_code == 200
    state = response.json()
    [entry] = snapshots(state)
    assert entry["alias"] == "clients" and entry["name"] == "clients"
    assert entry["rows"] == 3 and entry["columns"] == 2 and len(entry["sha256"]) == 64
    assert entry["origin"]["dataset"] == ids["clients"] and entry["path"].startswith("snapshots/clients_")
    assert (folder / entry["path"]).is_file()
    step = state["manifest"]["datasets"][0]["steps"][-1]
    assert step["function"] == "join" and step["kwargs"]["other"] == "clients"
    assert [row[3] for row in rows(api, ids["orders"])] == ["Ana", "Luis", "Ana", "Eva"]
    assert state["snapshots"][entry["id"]] == {"used_by": [ids["orders"]], "origin_missing": False,
                                               "outdated": False, "file_missing": False, "error": None}


def test_preview_uses_the_current_data_without_a_snapshot(api, project):
    folder, ids = project
    body = {"function": "join", "kwargs": {"other": ids["clients"], "on": ["client"]}}
    preview = api.post(f"/api/datasets/{ids['orders']}/preview-step", json=body).json()
    assert [column["name"] for column in preview["columns"]] == ["order", "client", "amount", "name"]
    assert preview["rows"][0][3] == "Ana"
    state = api.get("/api/project").json()
    assert snapshots(state) == [] and files(folder) == []
    assert join(api, ids).status_code == 200  # the preview left nothing registered behind


def test_same_state_reuses_the_snapshot(api, project):
    folder, ids = project
    join(api, ids)
    state = join(api, ids, suffix="_again").json()
    assert len(snapshots(state)) == 1 and len(files(folder)) == 1
    assert state["manifest"]["datasets"][0]["steps"][-1]["kwargs"]["other"] == "clients"


def test_concat_several_datasets(api, project):
    _, ids = project
    body = {"function": "concat", "kwargs": {"others": [ids["more"], ids["more"]]}}
    state = api.post(f"/api/datasets/{ids['orders']}/steps", json=body).json()
    assert [entry["alias"] for entry in snapshots(state)] == ["more"]
    assert state["manifest"]["datasets"][0]["steps"][-1]["kwargs"]["others"] == ["more", "more"]
    assert [row[0] for row in rows(api, ids["orders"])] == [1, 2, 3, 4, 5, 5]


def test_outdated_snapshot_update_and_revert(api, project):
    folder, ids = project
    entry = snapshots(join(api, ids).json())[0]
    api.post(f"/api/datasets/{ids['clients']}/steps",
             json={"function": "replace_values", "kwargs": {"columns": ["name"], "mapping": {"Ana": "Ana B."}}})
    state = api.get("/api/project").json()
    assert state["snapshots"][entry["id"]]["outdated"] is True
    assert rows(api, ids["orders"])[0][3] == "Ana"  # the snapshot does not follow its origin (D4)

    state = api.post(f"/api/snapshots/{entry['id']}/update").json()
    updated = snapshots(state)[0]
    assert updated["path"] != entry["path"] and updated["sha256"] != entry["sha256"]
    assert state["snapshots"][entry["id"]]["outdated"] is False and state["snapshot_undo"] == {entry["id"]: 1}
    assert rows(api, ids["orders"])[0][3] == "Ana B."
    assert (folder / entry["path"]).is_file()  # kept to undo the update

    state = api.post(f"/api/snapshots/{entry['id']}/revert").json()
    assert snapshots(state)[0]["sha256"] == entry["sha256"] and state["snapshot_undo"] == {}
    assert rows(api, ids["orders"])[0][3] == "Ana"
    assert code(api.post(f"/api/snapshots/{entry['id']}/revert")) == (409, "nothing_to_undo")

    api.post(f"/api/snapshots/{entry['id']}/update")
    api.post("/api/project/save")
    current = Path(snapshots(api.get("/api/project").json())[0]["path"]).name
    assert files(folder) == sorted([current, Path(entry["path"]).name])  # the reverted version is gone


def test_rows_removed_by_hand_after_a_join_are_checked_when_its_snapshot_changes(api, project):
    _, ids = project
    entry = snapshots(join(api, ids).json())[0]
    api.post(f"/api/datasets/{ids['orders']}/remove-rows", json={"rows": [[0, 0]]})
    api.post(f"/api/datasets/{ids['clients']}/steps",
             json={"function": "filter_rows", "kwargs": {"where": "client > 10"}})
    state = api.get("/api/project").json()
    assert state["rows_to_check"] == {}  # the snapshot is still the same
    removal = state["manifest"]["datasets"][0]["steps"][1]["id"]
    state = api.post(f"/api/snapshots/{entry['id']}/update").json()
    assert state["rows_to_check"] == {ids["orders"]: [removal]}
    assert api.post(f"/api/snapshots/{entry['id']}/revert").json()["rows_to_check"] == {}


def test_remove_only_unused_snapshots(api, project):
    folder, ids = project
    entry = snapshots(join(api, ids).json())[0]
    response = api.delete(f"/api/snapshots/{entry['id']}")
    assert code(response) == (409, "snapshot_in_use")
    assert response.json()["detail"]["details"] == {"datasets": "orders", "count": 1}
    api.post("/api/project/save")
    api.post(f"/api/datasets/{ids['orders']}/undo")
    state = api.delete(f"/api/snapshots/{entry['id']}").json()
    assert snapshots(state) == [] and state["dirty"] is True
    assert (folder / entry["path"]).is_file()  # the saved manifest still references it
    api.post("/api/project/save")
    assert files(folder) == []
    assert code(api.delete(f"/api/snapshots/{entry['id']}")) == (404, "snapshot_not_found")


def test_invalid_inputs(api, project):
    folder, ids = project
    body = {"function": "join", "kwargs": {"other": ids["orders"], "on": ["client"]}}
    assert code(api.post(f"/api/datasets/{ids['orders']}/steps", json=body)) == (422, "invalid_input")
    api.post(f"/api/datasets/{ids['clients']}/steps",
             json={"function": "rename_columns", "kwargs": {"mapping": {"name": "nombre"}}})
    api.post(f"/api/datasets/{ids['clients']}/steps", json={"function": "select_columns",
                                                             "kwargs": {"columns": ["nombre"]}})
    first = api.get("/api/project").json()["manifest"]["datasets"][1]["steps"][0]["id"]
    state = api.patch(f"/api/datasets/{ids['clients']}/steps/{first}", json={"enabled": False}).json()
    assert state["issues"][ids["clients"]]["index"] == 1
    response = join(api, ids)
    assert code(response) == (409, "input_failing")
    assert snapshots(api.get("/api/project").json()) == [] and files(folder) == []


def test_a_failing_join_leaves_no_snapshot(api, project):
    folder, ids = project
    response = join(api, ids, on=["missing"])
    assert response.status_code == 422
    state = api.get("/api/project").json()
    assert snapshots(state) == [] and files(folder) == []
    assert state["manifest"]["datasets"][0]["steps"] == []


def test_insert_edit_and_branch_with_another_dataset(api, project):
    _, ids = project
    api.post(f"/api/datasets/{ids['orders']}/steps", json={"function": "sort_rows", "kwargs": {"by": ["order"]}})
    body = {"function": "join", "kwargs": {"other": ids["clients"], "on": ["client"]}, "index": 0}
    state = api.post(f"/api/datasets/{ids['orders']}/steps", json=body).json()
    step = state["manifest"]["datasets"][0]["steps"][0]
    assert step["kwargs"]["other"] == "clients"
    state = api.put(f"/api/datasets/{ids['orders']}/steps/{step['id']}",
                    json={"function": "join", "kwargs": {"other": ids["more"], "on": ["client"]}}).json()
    assert state["manifest"]["datasets"][0]["steps"][0]["kwargs"]["other"] == "more"
    state = api.post(f"/api/datasets/{ids['orders']}/branch",
                     json={"at": 0, "step": {"function": "join", "args": [],
                                             "kwargs": {"other": ids["clients"], "on": ["client"]}}}).json()
    branch = next(item for item in state["manifest"]["datasets"] if item["id"] == state["dataset_id"])
    assert branch["steps"][0]["kwargs"]["other"] == "clients"
    assert [row[3] for row in rows(api, state["dataset_id"])][:2] == ["Ana", "Luis"]


def test_save_reopen_and_a_changed_snapshot_file(api, project):
    folder, ids = project
    entry = snapshots(join(api, ids).json())[0]
    api.post("/api/project/save")
    assert json.loads((folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))["version"] == 2
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(folder)})
    assert rows(api, ids["orders"])[0][3] == "Ana"

    api.post("/api/project/close", json={})
    import pandas as pd

    pd.DataFrame({"client": [10], "name": ["Other"]}).to_parquet(folder / entry["path"])
    state = api.post("/api/projects/open", json={"path": str(folder)}).json()
    assert rows(api, ids["orders"])[0] == [1, 10, 5.5]  # the state before the failing join
    state = api.get("/api/project").json()
    issue = state["issues"][ids["orders"]]
    assert issue["index"] == 0 and issue["snapshot"] == "clients" and "replaced or changed" in issue["message"]
    assert state["snapshots"][entry["id"]]["error"]
    step_id = state["manifest"]["datasets"][0]["steps"][0]["id"]
    state = api.delete(f"/api/datasets/{ids['orders']}/steps/{step_id}").json()
    assert state["issues"][ids["orders"]] is None


def test_unsaved_snapshot_files_are_deleted_when_discarded(api, project):
    folder, ids = project
    join(api, ids)
    assert len(files(folder)) == 1
    api.post("/api/project/close", json={"discard": True})
    assert files(folder) == []


def test_version_1_project_is_migrated(api, tmp_path):
    folder = tmp_path / "old"
    folder.mkdir()
    (folder / mf.MANIFEST_NAME).write_text(json.dumps({
        "format": "databroom-project", "version": 1, "id": "x", "name": "Old", "sources": {}, "datasets": [],
        "pipelines": [], "scripts": [], "snapshots": []}), encoding="utf-8")
    state = api.post("/api/projects/open", json={"path": str(folder)}).json()
    assert state["manifest"]["version"] == 2 and state["dirty"] is False
    api.post("/api/project/save")
    assert json.loads((folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))["version"] == 2


@pytest.mark.parametrize("snapshot, message", [
    ({"id": "s", "alias": "bad alias", "path": "snapshots/a.parquet", "sha256": "x"}, "valid 'alias'"),
    ({"id": "s", "alias": "a", "path": "snapshots/a.parquet"}, "sha256"),
])
def test_invalid_snapshot_entries(api, tmp_path, snapshot, message):
    folder = tmp_path / "bad"
    folder.mkdir()
    (folder / mf.MANIFEST_NAME).write_text(json.dumps({
        "format": "databroom-project", "version": 2, "id": "x", "name": "Bad", "snapshots": [snapshot]}),
        encoding="utf-8")
    response = api.post("/api/projects/open", json={"path": str(folder)})
    assert code(response)[1] == "invalid_manifest" and message in response.json()["detail"]["message"]


def test_pipeline_with_snapshots_and_edits(api, project, tmp_path):
    folder, ids = project
    entry = snapshots(join(api, ids).json())[0]
    api.post(f"/api/datasets/{ids['orders']}/edit-cells", json={"row": 0, "column": 2, "mode": "edit", "text": "6"})
    out = tmp_path / "out"
    out.mkdir()
    state = api.post("/api/pipelines",
                     json={"dataset_id": ids["orders"], "name": "with clients", "folder": str(out)}).json()
    assert state["warnings"] == [{"code": "snapshots", "aliases": ["clients"]}, {"code": "edit_cells", "count": 1}]
    document = json.loads((out / "with clients.json").read_text(encoding="utf-8"))
    assert document["datasets"] == {"clients": {"path": "with clients_snapshots/clients.parquet",
                                                "file_type": "parquet", "read_options": {}, "sha256": entry["sha256"]}}
    assert (out / "with clients_snapshots" / "clients.parquet").read_bytes() == (folder / entry["path"]).read_bytes()

    # applied in another project: the snapshot is imported
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Other", "discard": True})
    other = api.post("/api/datasets/import", json={"path": str(tmp_path / "orders.csv"), "sep": ";"}).json()
    other_id = other["manifest"]["datasets"][0]["id"]
    body = {"dataset_id": other_id, "path": str(out / "with clients.json")}
    state = api.post("/api/pipelines/apply", json=body).json()
    [imported] = snapshots(state)
    assert imported["alias"] == "clients" and imported["origin"]["pipeline"] == "with clients.json"
    assert rows(api, other_id)[0] == [1, 10, 6.0, "Ana"]
    assert state["snapshots"][imported["id"]]["origin_missing"] is True


def test_pipeline_snapshot_conflicts_and_checks(api, project, tmp_path):
    folder, ids = project
    join(api, ids)
    out = tmp_path / "out"
    out.mkdir()
    api.post("/api/pipelines", json={"dataset_id": ids["orders"], "name": "p", "folder": str(out)})
    # the same project already has that snapshot: reused
    second = api.post("/api/datasets/import", json={"path": str(tmp_path / "orders.csv"), "sep": ";"}).json()
    second_id = second["manifest"]["datasets"][-1]["id"]
    state = api.post("/api/pipelines/apply", json={"dataset_id": second_id, "path": str(out / "p.json")}).json()
    assert len(snapshots(state)) == 1
    # a pipeline with other data under the same alias
    import pandas as pd

    pd.DataFrame({"client": [10], "name": ["X"]}).to_parquet(out / "p_snapshots" / "clients.parquet")
    document = json.loads((out / "p.json").read_text(encoding="utf-8"))
    document["datasets"]["clients"].pop("sha256")
    (out / "q.json").write_text(json.dumps(document), encoding="utf-8")
    response = api.post("/api/pipelines/apply", json={"dataset_id": second_id, "path": str(out / "q.json")})
    assert code(response) == (409, "snapshot_conflict")
    # in a new project the changed file is refused by its hash
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Third", "discard": True})
    third = api.post("/api/datasets/import", json={"path": str(tmp_path / "orders.csv"), "sep": ";"}).json()
    third_id = third["manifest"]["datasets"][0]["id"]
    response = api.post("/api/pipelines/apply", json={"dataset_id": third_id, "path": str(out / "p.json")})
    assert code(response) == (422, "snapshot_failed") and "replaced or changed" in response.json()["detail"]["message"]
    state = api.get("/api/project").json()
    assert snapshots(state) == [] and state["manifest"]["datasets"][0]["steps"] == []
    assert list((tmp_path / "work" / "Third" / "snapshots").iterdir()) == []


def test_snapshot_files_cannot_be_overwritten_by_an_export(api, project):
    folder, ids = project
    entry = snapshots(join(api, ids).json())[0]
    name = Path(entry["path"]).stem
    response = api.post(f"/api/datasets/{ids['orders']}/export",
                        json={"folder": str(folder / "snapshots"), "name": name, "format": "parquet",
                              "overwrite": True})
    assert code(response) == (409, "protected_file")
