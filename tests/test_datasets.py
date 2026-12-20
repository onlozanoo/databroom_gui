import json
from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.projects import manifest as mf

# What the GUI sends for "Standardize column names"
CLEAN_NAMES = {"remove_empty": False, "snake_case": True, "remove_accents": False}
SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "sales.csv").write_bytes(SALES.encode())
    (folder / "notes.md").write_text("not data", encoding="utf-8")
    (folder / "model.pkl").write_bytes(b"\x80\x04N.")
    (folder / "broken.json").write_text("{not json", encoding="utf-8")
    return folder


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


def import_sales(api, data_dir, **extra):
    return api.post("/api/datasets/import", json={"path": str(data_dir / "sales.csv"), "sep": ";", **extra})


def read_manifest(folder) -> dict:
    return json.loads((Path(folder) / mf.MANIFEST_NAME).read_text(encoding="utf-8"))


# -- file browser ----------------------------------------------------------------

def test_file_listing_shows_only_importable_files(api, data_dir):
    body = api.get("/api/fs/folders", params={"path": str(data_dir), "files": "true"}).json()
    assert [(f["name"], f["file_type"]) for f in body["files"]] == [("broken.json", "json"), ("model.pkl", "pickle"),
                                                                   ("sales.csv", "csv")]
    assert body["files"][2]["size"] == len(SALES.encode())
    assert api.get("/api/fs/folders", params={"path": str(data_dir)}).json()["files"] == []


# -- import ----------------------------------------------------------------------

def test_import_links_file_and_marks_project_dirty(api, project, data_dir):
    state = import_sales(api, data_dir).json()
    assert state["dirty"] is True
    manifest = state["manifest"]
    (dataset,) = manifest["datasets"]
    assert dataset["name"] == "sales" and dataset["steps"] == []
    assert manifest["ui"]["active_dataset"] == dataset["id"]
    assert manifest["sources"][dataset["source"]] == {
        "path": str((data_dir / "sales.csv").resolve()), "storage": "linked",
        "file_type": "csv", "read_options": {"sep": ";"}}
    assert list((project / "datasets").iterdir()) == []


def test_import_copy_puts_file_in_project(api, project, data_dir):
    import_sales(api, data_dir, copy=True)
    state = import_sales(api, data_dir, copy=True).json()
    sources = state["manifest"]["sources"]
    assert sorted(s["path"] for s in sources.values()) == ["datasets/sales (2).csv", "datasets/sales.csv"]
    assert all(s["storage"] == "copied" for s in sources.values())
    assert [d["name"] for d in state["manifest"]["datasets"]] == ["sales", "sales (2)"]
    assert (project / "datasets" / "sales (2).csv").read_bytes() == SALES.encode()


@pytest.mark.parametrize("name, code, status", [
    ("missing.csv", "not_found", 404),
    ("notes.md", "unsupported_file", 400),
    ("model.pkl", "untrusted_pickle", 409),
    ("broken.json", "load_failed", 422),
])
def test_import_rejects_bad_files(api, project, data_dir, name, code, status):
    response = api.post("/api/datasets/import", json={"path": str(data_dir / name), "copy": True})
    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert api.get("/api/project").json()["manifest"]["datasets"] == []
    assert list((project / "datasets").iterdir()) == []


def test_import_rejects_options_that_do_not_apply(api, project, data_dir):
    response = import_sales(api, data_dir, sheet="Hoja1")
    assert response.json()["detail"]["code"] == "invalid_options"
    response = api.post("/api/datasets/import", json={"path": str(data_dir / "sales.csv"), "sep": "x"})
    assert response.json()["detail"]["code"] == "invalid_options"


def test_import_needs_an_open_project(api, data_dir):
    assert import_sales(api, data_dir).json()["detail"]["code"] == "no_project"


def test_import_excel_sheet(api, project, tmp_path):
    path = tmp_path / "book.xlsx"
    with pd.ExcelWriter(path) as writer:
        pd.DataFrame({"a": [1]}).to_excel(writer, sheet_name="First", index=False)
        pd.DataFrame({"b": [2, 3]}).to_excel(writer, sheet_name="Second", index=False)
    state = api.post("/api/datasets/import", json={"path": str(path), "sheet": "Second"}).json()
    dataset_id = state["manifest"]["datasets"][0]["id"]
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert [c["name"] for c in preview["columns"]] == ["b"] and preview["rows"] == [[2], [3]]


# -- preview -----------------------------------------------------------------------

def test_preview_reports_shape_columns_and_limited_rows(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    preview = api.get(f"/api/datasets/{dataset_id}/preview", params={"limit": 2}).json()
    assert preview["engine"] == "pandas"
    assert (preview["total_rows"], preview["total_columns"], preview["shown_rows"]) == (4, 3, 2)
    assert [(c["name"], c["missing"]) for c in preview["columns"]] == [
        ("Order ID", 1), ("Client Name", 1), ("Amount", 2)]
    assert preview["rows"] == [[1.0, "Ana", 10.5], [2.0, "Luis", None]]


def test_preview_unknown_dataset(api, project):
    assert api.get("/api/datasets/ds_nope/preview").status_code == 404


# -- row windows (virtualized table) ------------------------------------------------

def test_rows_returns_a_window_of_the_current_state(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    window = api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 1, "limit": 2}).json()
    assert window == {"dataset_id": dataset_id, "total_rows": 4, "offset": 1, "at": None, "steps": 0,
                      "rows": [[2.0, "Luis", None], [None, None, None]]}

    apply(api, dataset_id, "remove_empty_rows")
    window = api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 2, "limit": 50}).json()
    assert (window["total_rows"], window["offset"], window["rows"]) == (3, 2, [[3.0, "Eva", 7.0]])


def test_rows_past_the_end_and_bounds(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    window = api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 99, "limit": 10}).json()
    assert (window["offset"], window["rows"]) == (4, [])
    assert api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": -1}).status_code == 422
    assert api.get(f"/api/datasets/{dataset_id}/rows", params={"limit": 0}).status_code == 422
    assert api.get(f"/api/datasets/{dataset_id}/rows", params={"limit": 1001}).status_code == 422
    assert api.get("/api/datasets/ds_nope/rows").status_code == 404


@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_row_windows_match_on_both_engines(tmp_path, engine):
    from databroom_gui.services import core_adapter

    path = tmp_path / "big.csv"
    path.write_text("n,label,when\n" + "".join(f"{i},r{i},2024-01-{i % 28 + 1:02d}\n" for i in range(2500)),
                    encoding="utf-8")
    frame = core_adapter.load(str(path), "csv", {}, engine)
    assert frame.engine == engine
    window = core_adapter.rows(frame, 1990, 20)
    assert window["total_rows"] == 2500 and window["offset"] == 1990
    assert [row[:2] for row in window["rows"]] == [[i, f"r{i}"] for i in range(1990, 2010)]
    assert core_adapter.rows(frame, 2495, 20)["rows"][-1][:2] == [2499, "r2499"]


# -- history: viewing an earlier step, undo / redo ----------------------------------

def columns_of(api, dataset_id, **params):
    body = api.get(f"/api/datasets/{dataset_id}/preview", params=params).json()
    return [c["name"] for c in body["columns"]], body


def test_preview_and_rows_of_an_earlier_step(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows")
    apply(api, dataset_id, "select_columns", columns=["amount"], mode="drop")

    names, body = columns_of(api, dataset_id)
    assert names == ["order_id", "client_name"] and (body["at"], body["steps"]) == (None, 3)
    names, body = columns_of(api, dataset_id, at=0)  # the source as read
    assert names == ["Order ID", "Client Name", "Amount"] and body["total_rows"] == 4
    assert (body["at"], body["steps"]) == (0, 3)
    names, body = columns_of(api, dataset_id, at=2)
    assert names == ["order_id", "client_name", "amount"] and body["total_rows"] == 3
    assert columns_of(api, dataset_id, at=3)[1]["at"] is None  # the last step is the current state
    assert columns_of(api, dataset_id, at=99)[1]["at"] is None

    window = api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 2, "limit": 5, "at": 1}).json()
    assert window["rows"] == [[None, None, None], [3.0, "Eva", 7.0]] and window["at"] == 1
    assert api.get(f"/api/datasets/{dataset_id}/rows", params={"at": -1}).status_code == 422

    # viewing changes nothing
    state = api.get("/api/project").json()
    assert len(state["manifest"]["datasets"][0]["steps"]) == 3
    assert columns_of(api, dataset_id)[0] == ["order_id", "client_name"]


def test_undo_and_redo(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    api.post("/api/project/save")
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    first = apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"}).json()
    renamed = first["manifest"]["datasets"][0]["steps"][1]
    api.post("/api/project/save")

    state = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert [s["function"] for s in state["manifest"]["datasets"][0]["steps"]] == ["clean_columns"]
    assert state["dirty"] is True and state["redo"] == {dataset_id: 1}
    assert columns_of(api, dataset_id)[0] == ["order_id", "client_name", "amount"]

    state = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert state["manifest"]["datasets"][0]["steps"] == [] and state["redo"] == {dataset_id: 2}
    assert columns_of(api, dataset_id)[0] == ["Order ID", "Client Name", "Amount"]
    response = api.post(f"/api/datasets/{dataset_id}/undo")
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "nothing_to_undo")

    api.post(f"/api/datasets/{dataset_id}/redo")
    state = api.post(f"/api/datasets/{dataset_id}/redo").json()
    assert state["manifest"]["datasets"][0]["steps"][1] == renamed  # same step, same id
    assert state["redo"] == {}
    assert columns_of(api, dataset_id)[0] == ["order_id", "client", "amount"]
    response = api.post(f"/api/datasets/{dataset_id}/redo")
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "nothing_to_redo")


def test_new_step_and_reopening_clear_redo(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    assert api.post(f"/api/datasets/{dataset_id}/undo").json()["redo"] == {dataset_id: 1}
    assert apply(api, dataset_id, "remove_empty_rows").json()["redo"] == {}
    assert api.post(f"/api/datasets/{dataset_id}/redo").status_code == 409

    api.post(f"/api/datasets/{dataset_id}/undo")
    api.post("/api/project/save")
    api.post("/api/project/close", json={})
    reopened = api.post("/api/projects/open", json={"path": str(project)}).json()
    assert reopened["redo"] == {} and reopened["manifest"]["datasets"][0]["steps"] == []


def test_undo_reuses_the_viewed_state(api, project, data_dir, monkeypatch):
    from databroom_gui.services import core_adapter

    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows")
    assert columns_of(api, dataset_id, at=1)[1]["total_rows"] == 4  # built once from the source

    calls = []
    original = core_adapter.replay
    monkeypatch.setattr(core_adapter, "replay", lambda *a, **k: calls.append(a) or original(*a, **k))
    assert columns_of(api, dataset_id, at=1)[1]["total_rows"] == 4  # kept in memory
    api.post(f"/api/datasets/{dataset_id}/undo")
    names, body = columns_of(api, dataset_id)
    assert names == ["order_id", "client_name", "amount"] and body["total_rows"] == 4
    assert calls == []  # the viewed state became the current one: no rebuild


# -- step preview (operation modal) ------------------------------------------------

def preview_step(api, dataset_id, function, **kwargs):
    return api.post(f"/api/datasets/{dataset_id}/preview-step", json={"function": function, "kwargs": kwargs})


def test_preview_step_shows_the_result_and_changes_nothing(api, project, data_dir):
    state = import_sales(api, data_dir).json()
    dataset_id = state["manifest"]["datasets"][0]["id"]
    before = api.get(f"/api/datasets/{dataset_id}/preview").json()

    result = preview_step(api, dataset_id, "rename_columns", mapping={"Amount": "importe"}).json()
    assert result["dataset_id"] == dataset_id and result["function"] == "rename_columns"
    assert result["step"] == {"function": "rename_columns", "args": [], "kwargs": {"mapping": {"Amount": "importe"}}}
    assert [c["name"] for c in result["columns"]] == ["Order ID", "Client Name", "importe"]
    assert result["columns"][2]["missing"] == 2
    assert (result["total_rows"], result["sample_rows"], result["sampled"]) == (4, 4, False)
    assert (result["row_local"], result["approximate"]) == (True, False)
    assert (result["result_rows"], result["result_columns"]) == (4, 3)
    assert result["rows"][0] == [1.0, "Ana", 10.5]

    filtered = preview_step(api, dataset_id, "remove_empty_rows").json()
    assert filtered["result_rows"] == 3 and len(filtered["rows"]) == 3

    # nothing recorded, the current state is unchanged
    assert api.get("/api/project").json()["manifest"]["datasets"][0]["steps"] == []
    assert api.get(f"/api/datasets/{dataset_id}/preview").json() == before


def test_preview_step_errors(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    response = preview_step(api, dataset_id, "rename_columns", mapping={"nope": "x"})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "preview_failed"
    assert "nope" in response.json()["detail"]["message"]
    assert preview_step(api, dataset_id, "no_such_op").json()["detail"]["code"] == "unknown_operation"
    assert preview_step(api, "ds_nope", "remove_empty_rows").status_code == 404
    assert api.get("/api/project").json()["manifest"]["datasets"][0]["steps"] == []


@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_preview_step_runs_on_a_sample_of_large_data(tmp_path, engine):
    from databroom_gui.services import core_adapter

    path = tmp_path / "big.csv"
    path.write_text("n,label\n" + "".join(f"{i},r{i % 7}\n" for i in range(2500)), encoding="utf-8")
    frame = core_adapter.load(str(path), "csv", {}, engine)

    row_wise = core_adapter.preview_step(frame, "filter_rows", [], {"where": "n >= 990"}, 1000, 100)
    assert (row_wise["total_rows"], row_wise["sample_rows"], row_wise["sampled"]) == (2500, 1000, True)
    assert (row_wise["row_local"], row_wise["approximate"]) == (True, False)
    assert row_wise["result_rows"] == 10 and [row[0] for row in row_wise["rows"]] == list(range(990, 1000))

    global_op = core_adapter.preview_step(frame, "sort_rows", [], {"by": ["n"], "descending": True}, 1000, 100)
    assert (global_op["row_local"], global_op["approximate"]) == (False, True)
    assert global_op["result_rows"] == 1000 and len(global_op["rows"]) == 100
    assert global_op["rows"][0][0] == 999  # largest of the sample, not of the whole data

    assert core_adapter.rows(frame, 0, 1)["total_rows"] == 2500  # the frame itself is untouched


# -- steps -------------------------------------------------------------------------

def apply(api, dataset_id, function, **kwargs):
    return api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs})


def test_steps_run_in_core_and_are_recorded(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    assert apply(api, dataset_id, "clean_columns", **CLEAN_NAMES).status_code == 200
    apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"})
    apply(api, dataset_id, "select_columns", columns=["amount"], mode="drop")
    state = apply(api, dataset_id, "remove_empty_rows", threshold=0.5).json()

    steps = state["manifest"]["datasets"][0]["steps"]
    assert [s["function"] for s in steps] == [
        "clean_columns", "rename_columns", "select_columns", "remove_empty_rows"]
    assert all(s["id"].startswith("st_") and s["enabled"] is True for s in steps)
    assert steps[1]["kwargs"] == {"mapping": {"client_name": "client"}}
    assert steps[2]["kwargs"]["columns"] == ["amount"] and steps[2]["kwargs"]["mode"] == "drop"

    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert [c["name"] for c in preview["columns"]] == ["order_id", "client"]
    assert preview["total_rows"] == 3


def test_failed_step_is_not_recorded(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    response = apply(api, dataset_id, "rename_columns", mapping={"nope": "x"})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "operation_failed"
    assert "nope" in response.json()["detail"]["message"]
    assert apply(api, dataset_id, "no_such_op").json()["detail"]["code"] == "unknown_operation"
    assert api.get("/api/project").json()["manifest"]["datasets"][0]["steps"] == []


def test_saved_project_replays_steps_when_reopened(api, project, data_dir):
    dataset_id = import_sales(api, data_dir, copy=True).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows", threshold=0.5)
    api.post("/api/project/save")
    saved = read_manifest(project)
    assert [s["function"] for s in saved["datasets"][0]["steps"]] == ["clean_columns", "remove_empty_rows"]

    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert [c["name"] for c in preview["columns"]] == ["order_id", "client_name", "amount"]
    assert preview["total_rows"] == 3


def test_disabled_steps_are_skipped_on_replay(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    api.post("/api/project/save")
    manifest = read_manifest(project)
    manifest["datasets"][0]["steps"][0]["enabled"] = False
    mf.write(project, manifest)
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert preview["columns"][0]["name"] == "Order ID"


def test_missing_source_and_failing_replay_are_reported(api, project, data_dir):
    dataset_id = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    apply(api, dataset_id, "rename_columns", mapping={"Amount": "total"})
    api.post("/api/project/save")
    api.post("/api/project/close", json={})

    (data_dir / "sales.csv").write_text("Other;Cols\n1;2\n", encoding="utf-8")
    api.post("/api/projects/open", json={"path": str(project)})
    # GUI 0.3 (decision D2): the failing step is kept and reported; the data shown is the state before it
    body = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert [c["name"] for c in body["columns"]] == ["Other", "Cols"]
    assert body["issue"]["index"] == 0 and body["issue"]["function"] == "rename_columns"
    assert "Amount" in body["issue"]["message"]
    assert api.get("/api/project").json()["issues"] == {dataset_id: body["issue"]}

    api.post("/api/project/close", json={})
    (data_dir / "sales.csv").unlink()
    api.post("/api/projects/open", json={"path": str(project)})
    response = api.get(f"/api/datasets/{dataset_id}/preview")
    assert response.status_code == 409
    assert response.json()["detail"] == {
        "code": "source_missing", "message": "The source file was not found",
        "path": str((data_dir / "sales.csv").resolve())}


def test_quick_session_copies_survive_save_as(api, tmp_path, data_dir):
    api.post("/api/projects/quick-session", json={})
    dataset_id = import_sales(api, data_dir, copy=True).json()["manifest"]["datasets"][0]["id"]
    state = api.post("/api/project/save-as", json={"parent": str(tmp_path / "work"), "name": "Saved"}).json()
    folder = Path(state["path"])
    assert (folder / "datasets" / "sales.csv").is_file()
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(folder)})
    assert api.get(f"/api/datasets/{dataset_id}/preview").json()["total_rows"] == 4


# -- selection and removal ---------------------------------------------------------------

def test_select_dataset_does_not_mark_project_dirty(api, project, data_dir):
    first = import_sales(api, data_dir).json()["manifest"]["datasets"][0]["id"]
    import_sales(api, data_dir)
    api.post("/api/project/save")
    state = api.post("/api/project/active-dataset", json={"dataset_id": first}).json()
    assert state["manifest"]["ui"]["active_dataset"] == first and state["dirty"] is False
    assert api.post("/api/project/active-dataset", json={"dataset_id": "ds_x"}).status_code == 404


def test_remove_dataset_keeps_files_and_drops_unused_source(api, project, data_dir):
    state = import_sales(api, data_dir, copy=True).json()
    first = state["manifest"]["datasets"][0]["id"]
    second = import_sales(api, data_dir).json()["manifest"]["datasets"][1]["id"]
    state = api.delete(f"/api/datasets/{second}").json()
    assert [d["id"] for d in state["manifest"]["datasets"]] == [first]
    assert state["manifest"]["ui"]["active_dataset"] == first
    assert [s["storage"] for s in state["manifest"]["sources"].values()] == ["copied"]
    state = api.delete(f"/api/datasets/{first}").json()
    assert state["manifest"]["sources"] == {} and state["manifest"]["ui"]["active_dataset"] is None
    assert (project / "datasets" / "sales.csv").is_file() and (data_dir / "sales.csv").is_file()


def test_dataset_writes_need_client_header(tmp_path):
    from fastapi.testclient import TestClient

    from databroom_gui.api.app import create_app

    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1") as client:
        assert client.delete("/api/datasets/ds_x").json()["detail"]["code"] == "forbidden_client"
        assert client.post("/api/datasets/import", json={"path": "x"}).status_code == 403
        assert client.post("/api/datasets/ds_x/preview-step", json={"function": "x"}).status_code == 403
        assert client.post("/api/datasets/ds_x/undo").status_code == 403
        assert client.post("/api/datasets/ds_x/redo").status_code == 403
