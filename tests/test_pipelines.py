import json
from pathlib import Path

import pytest

from databroom_gui.projects import manifest as mf

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
CLEAN_NAMES = {"remove_empty": False, "snake_case": True, "remove_accents": False}


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "sales.csv").write_bytes(SALES.encode())
    (folder / "sales2.csv").write_bytes(SALES.encode())
    return folder


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


def import_file(api, path):
    state = api.post("/api/datasets/import", json={"path": str(path), "sep": ";"}).json()
    return state["manifest"]["datasets"][-1]["id"]


def apply(api, dataset_id, function, **kwargs):
    return api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs})


def columns(api, dataset_id):
    return [c["name"] for c in api.get(f"/api/datasets/{dataset_id}/preview").json()["columns"]]


def cleaned_dataset(api, data_dir):
    dataset_id = import_file(api, data_dir / "sales.csv")
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"})
    return dataset_id


def test_save_pipeline_in_the_project(api, project, data_dir):
    dataset_id = cleaned_dataset(api, data_dir)
    api.post("/api/project/save")
    state = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "limpieza"}).json()

    file = project / "pipelines" / "limpieza.json"
    assert state["written"] == str(file) and state["dirty"] is True
    document = json.loads(file.read_text(encoding="utf-8"))
    assert (document["format"], document["version"]) == ("databroom-pipeline", 2)
    assert [s["function"] for s in document["steps"]] == ["clean_columns", "rename_columns"]
    assert document["steps"][1] == {"function": "rename_columns", "args": [],
                                    "kwargs": {"mapping": {"client_name": "client"}}}
    [entry] = state["manifest"]["pipelines"]
    assert entry["name"] == "limpieza" and entry["path"] == "pipelines/limpieza.json" and entry["steps"] == 2
    assert entry["id"].startswith("pl_") and state["summary"]["pipelines"] == 1

    again = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "limpieza.json"})
    assert (again.status_code, again.json()["detail"]["code"]) == (409, "file_exists")
    apply(api, dataset_id, "remove_empty_rows")
    state = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "limpieza", "overwrite": True}).json()
    assert len(state["manifest"]["pipelines"]) == 1 and state["manifest"]["pipelines"][0]["steps"] == 3

    api.post("/api/project/save")  # the entry survives in the manifest
    saved = json.loads((project / mf.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert saved["pipelines"][0]["path"] == "pipelines/limpieza.json"


def test_save_pipeline_errors(api, project, data_dir, tmp_path):
    dataset_id = import_file(api, data_dir / "sales.csv")
    response = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "vacio"})
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "no_steps")
    apply(api, dataset_id, "remove_empty_rows")
    refused = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "a/b"})
    assert refused.json()["detail"]["code"] == "invalid_name"
    missing = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "x", "folder": str(tmp_path / "nope")})
    assert missing.status_code == 404
    assert api.post("/api/pipelines", json={"dataset_id": "ds_nope", "name": "x"}).status_code == 404


def test_export_pipeline_to_any_folder(api, project, data_dir, tmp_path):
    dataset_id = cleaned_dataset(api, data_dir)
    api.post("/api/project/save")
    out = tmp_path / "exports"
    out.mkdir()
    state = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "para_otro", "folder": str(out)}).json()
    assert state["written"] == str(out / "para_otro.json")
    assert len(json.loads((out / "para_otro.json").read_text(encoding="utf-8"))["steps"]) == 2
    assert state["manifest"]["pipelines"] == [] and state["dirty"] is False  # exported, not listed


def test_apply_project_pipeline_to_another_dataset(api, project, data_dir):
    first = cleaned_dataset(api, data_dir)
    saved = api.post("/api/pipelines", json={"dataset_id": first, "name": "limpieza"}).json()
    pipeline_id = saved["manifest"]["pipelines"][0]["id"]
    second = import_file(api, data_dir / "sales2.csv")
    apply(api, second, "remove_empty_rows")
    api.post(f"/api/datasets/{second}/undo")
    assert columns(api, second) == ["Order ID", "Client Name", "Amount"]

    state = api.post("/api/pipelines/apply", json={"dataset_id": second, "pipeline_id": pipeline_id}).json()
    steps = next(d for d in state["manifest"]["datasets"] if d["id"] == second)["steps"]
    assert [s["function"] for s in steps] == ["clean_columns", "rename_columns"]
    assert all(s["id"].startswith("st_") and s["enabled"] for s in steps)
    assert state["redo"] == {} and state["dirty"] is True
    assert columns(api, second) == ["order_id", "client", "amount"]


def test_apply_pipeline_file_v1(api, project, data_dir, tmp_path):
    dataset_id = import_file(api, data_dir / "sales.csv")
    file = tmp_path / "v1.json"
    file.write_text(json.dumps([{"function": "clean_columns", "kwargs": CLEAN_NAMES},
                                {"function": "remove_empty_rows", "args": [], "kwargs": {}}]), encoding="utf-8")
    state = api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "path": str(file)}).json()
    assert [s["function"] for s in state["manifest"]["datasets"][0]["steps"]] == ["clean_columns", "remove_empty_rows"]
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert preview["total_rows"] == 3 and preview["columns"][0]["name"] == "order_id"


def test_failing_pipeline_records_nothing(api, project, data_dir, tmp_path):
    dataset_id = import_file(api, data_dir / "sales.csv")
    apply(api, dataset_id, "remove_empty_rows")
    file = tmp_path / "bad.json"
    file.write_text(json.dumps({"format": "databroom-pipeline", "version": 2, "steps": [
        {"function": "clean_columns", "args": [], "kwargs": CLEAN_NAMES},
        {"function": "rename_columns", "args": [], "kwargs": {"mapping": {"nope": "x"}}},
    ]}), encoding="utf-8")
    response = api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "path": str(file)})
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "pipeline_failed" and detail["message"].startswith("Step 2 (rename_columns)")
    state = api.get("/api/project").json()
    assert [s["function"] for s in state["manifest"]["datasets"][0]["steps"]] == ["remove_empty_rows"]
    # the state was rebuilt without the first pipeline step
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert preview["total_rows"] == 3
    assert [c["name"] for c in preview["columns"]] == ["Order ID", "Client Name", "Amount"]


def test_invalid_or_missing_pipeline_files(api, project, data_dir, tmp_path):
    dataset_id = import_file(api, data_dir / "sales.csv")
    (tmp_path / "broken.json").write_text("{not json", encoding="utf-8")
    (tmp_path / "other.json").write_text(json.dumps({"format": "something"}), encoding="utf-8")
    (tmp_path / "empty.json").write_text("[]", encoding="utf-8")
    for name, status, code in [("broken.json", 422, "invalid_pipeline"), ("other.json", 422, "invalid_pipeline"),
                               ("empty.json", 409, "no_steps"), ("missing.json", 404, "not_found")]:
        response = api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "path": str(tmp_path / name)})
        assert (response.status_code, response.json()["detail"]["code"]) == (status, code), name
    assert api.post("/api/pipelines/apply", json={"dataset_id": dataset_id, "pipeline_id": "pl_x"}).status_code == 404
    assert api.get("/api/project").json()["manifest"]["datasets"][0]["steps"] == []


def test_folder_listing_of_pipeline_files(api, tmp_path):
    (tmp_path / "a.json").write_text("[]", encoding="utf-8")
    (tmp_path / "b.csv").write_text("x\n1\n", encoding="utf-8")
    listing = api.get("/api/fs/folders", params={"path": str(tmp_path), "files": "true", "kind": "pipeline"}).json()
    assert [(f["name"], f["file_type"]) for f in listing["files"]] == [("a.json", "pipeline")]
    data = api.get("/api/fs/folders", params={"path": str(tmp_path), "files": "true"}).json()
    assert {f["name"] for f in data["files"]} == {"a.json", "b.csv"}
    assert api.get("/api/fs/folders", params={"kind": "other"}).status_code == 422


def test_folder_listing_of_own_operations(api, tmp_path):
    """Python functions and macros (*.json), and nothing else."""
    (tmp_path / "a.py").write_text("x = 1\n", encoding="utf-8")
    (tmp_path / "b.json").write_text("[]", encoding="utf-8")
    (tmp_path / "c.csv").write_text("x\n1\n", encoding="utf-8")
    listing = api.get("/api/fs/folders", params={"path": str(tmp_path), "files": "true", "kind": "function"}).json()
    assert [(f["name"], f["file_type"]) for f in listing["files"]] == [("a.py", "function"), ("b.json", "macro")]


def test_pipeline_writes_need_client_header(tmp_path):
    from fastapi.testclient import TestClient

    from databroom_gui.api.app import create_app

    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1") as client:
        assert client.post("/api/pipelines", json={"dataset_id": "x", "name": "y"}).status_code == 403
        assert client.post("/api/pipelines/apply", json={"dataset_id": "x"}).status_code == 403
