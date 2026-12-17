import json
from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.projects import manifest as mf

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
CLEAN_NAMES = {"remove_empty": False, "snake_case": True, "remove_accents": False}


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "sales.csv").write_bytes(SALES.encode())
    return folder


@pytest.fixture
def out_dir(tmp_path):
    folder = tmp_path / "out"
    folder.mkdir()
    return folder


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


def import_file(api, path, engine=None):
    if engine:
        api.app.state.session.manifest["settings"]["engine"] = engine
    state = api.post("/api/datasets/import", json={"path": str(path), "sep": ";"}).json()
    return state["manifest"]["datasets"][-1]["id"]


def apply(api, dataset_id, function, **kwargs):
    response = api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs})
    assert response.status_code == 200, response.text
    return response


def export(api, dataset_id, folder, name, fmt="csv", **extra):
    return api.post(f"/api/datasets/{dataset_id}/export",
                    json={"folder": str(folder), "name": name, "format": fmt, **extra})


def cleaned_dataset(api, data_dir, engine=None):
    dataset_id = import_file(api, data_dir / "sales.csv", engine)
    apply(api, dataset_id, "clean_columns", **CLEAN_NAMES)
    apply(api, dataset_id, "remove_empty_rows")
    return dataset_id


READERS = {
    "csv": pd.read_csv,
    "xlsx": pd.read_excel,
    "json": pd.read_json,
    "parquet": pd.read_parquet,
}


@pytest.mark.parametrize("engine", ["pandas", "polars"])
@pytest.mark.parametrize("fmt", ["csv", "xlsx", "json", "parquet"])
def test_export_current_state_in_every_format(api, project, data_dir, out_dir, engine, fmt):
    dataset_id = cleaned_dataset(api, data_dir, engine)
    assert api.get(f"/api/datasets/{dataset_id}/preview").json()["engine"] == engine
    api.post("/api/project/save")

    response = export(api, dataset_id, out_dir, "ventas", fmt)
    assert response.status_code == 200, response.text
    body = response.json()
    file = out_dir / f"ventas.{fmt}"
    assert body["written"] == str(file)
    assert (body["rows"], body["columns"], body["format"]) == (3, 3, fmt)
    assert (body["at"], body["steps"], body["dataset_id"]) == (None, 2, dataset_id)

    data = READERS[fmt](file)
    assert list(data.columns) == ["order_id", "client_name", "amount"]
    assert data["client_name"].tolist() == ["Ana", "Luis", "Eva"]
    assert not [p.name for p in out_dir.iterdir() if p.name.startswith(".")]  # no temporary file left

    state = api.get("/api/project").json()  # exporting does not change the project
    assert state["dirty"] is False and state["summary"]["datasets"] == 1


def test_export_an_earlier_state(api, project, data_dir, out_dir):
    dataset_id = cleaned_dataset(api, data_dir)
    body = export(api, dataset_id, out_dir, "origen", at=0).json()
    assert (body["at"], body["steps"], body["rows"]) == (0, 2, 4)
    assert list(pd.read_csv(out_dir / "origen.csv").columns) == ["Order ID", "Client Name", "Amount"]

    body = export(api, dataset_id, out_dir, "paso1", at=1).json()
    assert (body["at"], body["rows"]) == (1, 4)
    assert list(pd.read_csv(out_dir / "paso1.csv").columns) == ["order_id", "client_name", "amount"]

    body = export(api, dataset_id, out_dir, "final", at=2).json()  # at >= steps: the current state
    assert (body["at"], body["rows"]) == (None, 3)
    assert len(api.get(f"/api/datasets/{dataset_id}/preview").json()["rows"]) == 3


def test_export_replaces_only_after_confirming(api, project, data_dir, out_dir):
    dataset_id = cleaned_dataset(api, data_dir)
    assert export(api, dataset_id, out_dir, "ventas.csv").status_code == 200  # extension given or not
    (out_dir / "ventas.csv").write_text("old", encoding="utf-8")

    again = export(api, dataset_id, out_dir, "ventas")
    assert (again.status_code, again.json()["detail"]["code"]) == (409, "file_exists")
    assert again.json()["detail"]["path"] == str(out_dir / "ventas.csv")
    assert (out_dir / "ventas.csv").read_text(encoding="utf-8") == "old"

    assert export(api, dataset_id, out_dir, "ventas", overwrite=True).status_code == 200
    assert len(pd.read_csv(out_dir / "ventas.csv")) == 3


def test_export_never_replaces_project_files(api, project, data_dir):
    dataset_id = cleaned_dataset(api, data_dir)
    source = export(api, dataset_id, data_dir, "sales", overwrite=True)
    assert (source.status_code, source.json()["detail"]["code"]) == (409, "protected_file")
    assert (data_dir / "sales.csv").read_bytes() == SALES.encode()

    manifest = export(api, dataset_id, project, "project.broom", "json", overwrite=True)
    assert (manifest.status_code, manifest.json()["detail"]["code"]) == (409, "protected_file")
    assert json.loads((project / mf.MANIFEST_NAME).read_text(encoding="utf-8"))["format"] == "databroom-project"


def test_export_errors(api, project, data_dir, out_dir, tmp_path):
    dataset_id = cleaned_dataset(api, data_dir)
    missing = export(api, dataset_id, tmp_path / "nope", "x")
    assert (missing.status_code, missing.json()["detail"]["code"]) == (404, "not_found")
    assert export(api, dataset_id, out_dir, "a/b").json()["detail"]["code"] == "invalid_name"
    assert export(api, dataset_id, out_dir, "  ").json()["detail"]["code"] == "invalid_name"
    bad = export(api, dataset_id, out_dir, "x", "pickle")
    assert (bad.status_code, bad.json()["detail"]["code"]) == (422, "invalid_format")
    unknown = export(api, "ds_nope", out_dir, "x")
    assert unknown.status_code == 404
    assert list(out_dir.iterdir()) == []


def test_failed_export_leaves_no_file(api, project, data_dir, out_dir, monkeypatch):
    from databroom.core import file_io

    dataset_id = cleaned_dataset(api, data_dir)
    (out_dir / "ventas.csv").write_text("old", encoding="utf-8")

    def broken(df, path, compression="zstd"):
        Path(path).write_text("partial", encoding="utf-8")
        raise ValueError("disk full")

    monkeypatch.setattr(file_io, "write_file", broken)
    response = export(api, dataset_id, out_dir, "ventas", overwrite=True)
    assert (response.status_code, response.json()["detail"]["code"]) == (422, "export_failed")
    assert "disk full" in response.json()["detail"]["message"]
    assert [p.name for p in out_dir.iterdir()] == ["ventas.csv"]
    assert (out_dir / "ventas.csv").read_text(encoding="utf-8") == "old"  # the previous file is kept


def test_export_without_project(api, out_dir):
    response = export(api, "ds_x", out_dir, "x")
    assert (response.status_code, response.json()["detail"]["code"]) == (409, "no_project")
