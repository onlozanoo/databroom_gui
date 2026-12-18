"""GUI 0.3 grid copy: a rectangle of a dataset's state as tab-separated text for the clipboard."""

from pathlib import Path

import pytest

from databroom_gui.projects import session as session_module

SALES = 'Order ID;Client Name;Amount;Note\n1;Ana;10.5;"tab\there"\n2;Luis;;"say ""hi"""\n3;Eva;7;"two\nlines"\n'


@pytest.fixture
def dataset_id(api, tmp_path):
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"})
    (tmp_path / "sales.csv").write_bytes(SALES.encode())
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "sales.csv"), "sep": ";"}).json()
    return state["manifest"]["datasets"][0]["id"]


def copy(api, dataset_id, **params):
    return api.get(f"/api/datasets/{dataset_id}/copy", params=params)


def test_copy_a_rectangle_as_tsv(api, dataset_id):
    body = copy(api, dataset_id, offset=0, limit=2, columns="0,1").json()
    assert body["text"] == "1\tAna\n2\tLuis"
    assert (body["rows"], body["columns"], body["offset"]) == (2, 2, 0)


def test_null_is_empty_and_special_text_is_quoted(api, dataset_id):
    body = copy(api, dataset_id, offset=0, limit=3, columns="2,3").json()
    assert body["text"] == '10.5\t"tab\there"\n\t"say ""hi"""\n7\t"two\nlines"'


def test_header_and_column_order(api, dataset_id):
    body = copy(api, dataset_id, offset=1, limit=1, columns="1,0", header=True).json()
    assert body["text"] == "Client Name\tOrder ID\nLuis\t2"


def test_rows_past_the_end_are_cut(api, dataset_id):
    body = copy(api, dataset_id, offset=2, limit=50, columns="0").json()
    assert body["text"] == "3" and body["rows"] == 1


def test_copy_from_a_viewed_state(api, dataset_id):
    api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "rename_columns",
                                                         "kwargs": {"mapping": {"Order ID": "id"}}})
    assert copy(api, dataset_id, offset=0, limit=1, columns="0", header=True).json()["text"] == "id\n1"
    viewed = copy(api, dataset_id, offset=0, limit=1, columns="0", header=True, at=0).json()
    assert viewed["text"] == "Order ID\n1" and viewed["at"] == 0


@pytest.mark.parametrize("columns", ["", "9", "-1", "a,b"])
def test_invalid_columns(api, dataset_id, columns):
    response = copy(api, dataset_id, offset=0, limit=1, columns=columns)
    assert (response.status_code, response.json()["detail"]["code"]) == (422, "invalid_request")


def test_too_many_cells(api, dataset_id, monkeypatch):
    monkeypatch.setattr(session_module, "MAX_COPY_CELLS", 4)
    response = copy(api, dataset_id, offset=0, limit=3, columns="0,1")
    assert (response.status_code, response.json()["detail"]["code"]) == (413, "selection_too_large")
    assert copy(api, dataset_id, offset=0, limit=2, columns="0,1").status_code == 200


def test_copy_polars_engine(api, dataset_id, tmp_path):
    project = Path(api.get("/api/project").json()["path"])
    assert project.is_dir()
    api.post("/api/project/save")
    import json

    manifest_file = project / "project.broom.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    manifest.setdefault("settings", {})["engine"] = "polars"
    manifest_file.write_text(json.dumps(manifest), encoding="utf-8")
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    assert api.get(f"/api/datasets/{dataset_id}/preview").json()["engine"] == "polars"
    body = copy(api, dataset_id, offset=0, limit=3, columns="1,2", header=True).json()
    assert body["text"] == "Client Name\tAmount\nAna\t10.5\nLuis\t\nEva\t7"
