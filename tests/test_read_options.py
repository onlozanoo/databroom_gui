"""Reading an imported dataset in another way (0.4.3): separator, encoding, sheet, rows and engine. The steps are
kept and run again on the data read (a step that fails is kept and marked), and the change can be undone. The old
Streamlit GUI dropped the steps when the import was set again."""

from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.projects.manifest import MANIFEST_NAME

ROWS = 300


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response):
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture
def source(tmp_path):
    path = tmp_path / "sales.csv"
    pd.DataFrame({"Order": range(ROWS), "City": ["Cali", "Pasto", "Tunja"] * (ROWS // 3),
                  "Amount": [(i * 37) % 101 for i in range(ROWS)]}).to_csv(path, index=False, sep=";")
    return path


@pytest.fixture
def project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["path"])


def import_file(api, path, **options):
    state = ok(api.post("/api/datasets/import", json={"path": str(path), **options}))
    return state["manifest"]["ui"]["active_dataset"], state


def dataset(state, dataset_id):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == dataset_id)


def source_of(state, dataset_id):
    return state["manifest"]["sources"][dataset(state, dataset_id)["source"]]


def read(api, dataset_id, **body):
    return api.put(f"/api/datasets/{dataset_id}/source", json=body)


def columns(api, dataset_id):
    preview = ok(api.get(f"/api/datasets/{dataset_id}/preview", params={"limit": 5}))
    return [column["name"] for column in preview["columns"]]


def rows(api, dataset_id):
    return ok(api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 0, "limit": 1000}))["total_rows"]


def test_another_separator_keeps_the_steps_and_can_be_undone(api, project, source):
    dataset_id, _ = import_file(api, source, sep=";")
    ok(api.post(f"/api/datasets/{dataset_id}/steps",
                json={"function": "filter_rows", "kwargs": {"where": "Amount > 50"}}))
    kept = rows(api, dataset_id)
    assert 0 < kept < ROWS

    state = ok(read(api, dataset_id, sep=","))  # the wrong one: one column, the step cannot find Amount
    assert source_of(state, dataset_id)["read_options"] == {"sep": ","}
    assert [step["function"] for step in dataset(state, dataset_id)["steps"]] == ["filter_rows"]
    assert state["issues"][dataset_id]["index"] == 0
    assert len(columns(api, dataset_id)) == 1
    assert state["dirty"] and state["undo"][dataset_id] == 2

    state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert source_of(state, dataset_id)["read_options"] == {"sep": ";"}
    assert state["issues"][dataset_id] is None
    assert rows(api, dataset_id) == kept
    assert state["redo"][dataset_id] == 1

    state = ok(api.post(f"/api/datasets/{dataset_id}/redo"))
    assert source_of(state, dataset_id)["read_options"] == {"sep": ","}
    assert state["issues"][dataset_id]["index"] == 0

    # the earlier undo entries (the step) still work after the read ones
    ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert dataset(state, dataset_id)["steps"] == []
    assert rows(api, dataset_id) == ROWS


def test_rows_and_engine(api, project, source):
    dataset_id, _ = import_file(api, source, sep=";")
    state = ok(read(api, dataset_id, sep=";", sample={"rows": 100, "take": "last"}, engine="polars"))
    entry = dataset(state, dataset_id)
    assert entry["sample"] == {"rows": 100, "take": "last"} and entry["engine"] == "polars"
    assert rows(api, dataset_id) == 100
    first = ok(api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": 0, "limit": 1}))["rows"][0][0]
    assert int(first) == ROWS - 100

    # all the rows again, with the project's engine: the dataset keeps neither
    state = ok(read(api, dataset_id, sep=";", sample={"rows": 0, "take": "first"}, engine="auto"))
    entry = dataset(state, dataset_id)
    assert "sample" not in entry and "engine" not in entry
    assert rows(api, dataset_id) == ROWS

    state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    entry = dataset(state, dataset_id)
    assert entry["sample"] == {"rows": 100, "take": "last"} and entry["engine"] == "polars"


def test_a_sample_as_large_as_the_file_is_every_row(api, project, source):
    dataset_id, _ = import_file(api, source, sep=";")
    state = ok(read(api, dataset_id, sep=";", sample={"rows": ROWS * 2, "take": "first"}))
    assert "sample" not in dataset(state, dataset_id)


def test_no_change_is_not_a_change(api, project, source):
    dataset_id, state = import_file(api, source, sep=";")
    ok(api.post("/api/project/save"))
    state = ok(read(api, dataset_id, sep=";"))
    assert not state["dirty"] and dataset_id not in state["undo"]


def test_a_shared_source_is_split(api, project, source):
    first, _ = import_file(api, source, sep=";")
    ok(api.post(f"/api/datasets/{first}/steps", json={"function": "filter_rows", "kwargs": {"where": "Amount > 50"}}))
    state = ok(api.post(f"/api/datasets/{first}/branch", json={"at": 0, "name": "copy"}))
    second = state["manifest"]["ui"]["active_dataset"]
    alias = dataset(state, first)["source"]
    assert dataset(state, second)["source"] == alias

    state = ok(read(api, second, sep=";", encoding="latin-1"))
    assert dataset(state, first)["source"] == alias
    assert source_of(state, first)["read_options"] == {"sep": ";"}
    own = dataset(state, second)["source"]
    assert own != alias and source_of(state, second)["read_options"] == {"sep": ";", "encoding": "latin-1"}
    assert source_of(state, second)["path"] == source_of(state, first)["path"]

    state = ok(api.post(f"/api/datasets/{second}/undo"))
    assert dataset(state, second)["source"] == alias
    assert own not in state["manifest"]["sources"]


def test_the_only_reader_changes_its_source(api, project, source):
    dataset_id, state = import_file(api, source, sep=";")
    alias = dataset(state, dataset_id)["source"]
    state = ok(read(api, dataset_id, sep=";", encoding="cp1252"))
    assert dataset(state, dataset_id)["source"] == alias
    assert list(state["manifest"]["sources"]) == [alias]


def test_a_file_that_cannot_be_read_that_way_changes_nothing(api, project, tmp_path):
    book = tmp_path / "book.xlsx"
    pd.DataFrame({"a": [1, 2]}).to_excel(book, index=False, sheet_name="Data")
    dataset_id, before = import_file(api, book)
    assert error(read(api, dataset_id, sheet="Missing"))[0] == 422
    state = ok(api.get("/api/project"))
    assert state["manifest"] == before["manifest"] and dataset_id not in state["undo"]
    assert error(read(api, dataset_id, sep=";")) == (400, "invalid_options")


def test_preview_and_count_of_the_source(api, project, source):
    dataset_id, _ = import_file(api, source, sep=";", copy=True)
    state = ok(api.get("/api/project"))
    assert source_of(state, dataset_id)["storage"] == "copied"  # its path is relative to the project
    preview = ok(api.post("/api/datasets/import-preview", json={"dataset_id": dataset_id, "sep": ","}))
    assert preview["columns"] == ["Order;City;Amount"]
    preview = ok(api.post("/api/datasets/import-preview", json={"dataset_id": dataset_id, "sep": ";"}))
    assert preview["columns"] == ["Order", "City", "Amount"]
    assert ok(api.post("/api/datasets/count-rows", json={"dataset_id": dataset_id, "sep": ";"}))["rows"] == ROWS
    assert error(api.post("/api/datasets/import-preview", json={"dataset_id": "nope"}))[0] == 404


def test_saved_and_opened_again(api, project, source):
    dataset_id, _ = import_file(api, source, sep=",")
    ok(read(api, dataset_id, sep=";", engine="pandas"))
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    state = ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert source_of(state, dataset_id)["read_options"] == {"sep": ";"}
    assert dataset(state, dataset_id)["engine"] == "pandas"
    assert columns(api, dataset_id) == ["Order", "City", "Amount"]
    assert (project / MANIFEST_NAME).is_file()
