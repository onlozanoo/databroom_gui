"""When polars cannot read a source directly, Core reads it with pandas and passes it to polars through a Parquet
file (slower). The app says so and can keep that Parquet in the project, so the file is read directly from then on
(0.4.3). The legacy Streamlit GUI offered "Convert to Parquet" for the same case."""

from pathlib import Path

import pandas as pd
import pytest

ROWS = 13000


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response):
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture
def source(tmp_path):
    """Numbers in ``code`` until row 12000 (polars guesses types from the first 10000), then a text: polars cannot
    read it directly, pandas can."""
    path = tmp_path / "codes.csv"
    pd.DataFrame({"id": range(ROWS), "code": [str(i % 7) if i < 12000 else "n/d" for i in range(ROWS)],
                  "amount": [(i * 37) % 101 for i in range(ROWS)]}).to_csv(path, index=False)
    return path


@pytest.fixture
def project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["path"])


def import_file(api, path, **options):
    state = ok(api.post("/api/datasets/import", json={"path": str(path), "copy": False, **options}))
    return state["manifest"]["ui"]["active_dataset"], state


def dataset(state, dataset_id):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == dataset_id)


def source_of(state, dataset_id):
    return state["manifest"]["sources"][dataset(state, dataset_id)["source"]]


def table(api, dataset_id):
    """Every row of the table, read in windows."""
    rows = []
    while True:
        body = ok(api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": len(rows), "limit": 1000}))
        rows += body["rows"]
        if len(rows) >= body["total_rows"] or not body["rows"]:
            return body["total_rows"], rows


def test_the_notice_and_the_parquet_copy(api, project, source):
    dataset_id, state = import_file(api, source, engine="polars")
    assert "n/d" in state["fallbacks"][dataset_id]["reason"]
    ok(api.post(f"/api/datasets/{dataset_id}/steps",
                json={"function": "filter_rows", "kwargs": {"where": "amount > 50"}}))
    before = table(api, dataset_id)

    state = ok(api.post(f"/api/datasets/{dataset_id}/parquet-copy"))
    entry = source_of(state, dataset_id)
    assert entry == {"path": "datasets/codes.parquet", "storage": "copied", "file_type": "parquet",
                     "converted_from": str(source)}
    assert (project / "datasets" / "codes.parquet").is_file()
    assert not list((project / ".databroom").glob("parquet-*"))  # nothing half written is left
    assert dataset_id not in state["fallbacks"]
    assert dataset(state, dataset_id)["engine"] == "polars"
    assert [step["function"] for step in dataset(state, dataset_id)["steps"]] == ["filter_rows"]
    assert state["issues"][dataset_id] is None and state["dirty"]
    assert table(api, dataset_id) == before  # the same data
    preview = ok(api.get(f"/api/datasets/{dataset_id}/preview", params={"limit": 1}))
    assert preview["engine"] == "polars"

    state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert source_of(state, dataset_id)["path"] == str(source)
    assert dataset_id in state["fallbacks"]
    assert table(api, dataset_id) == before
    state = ok(api.post(f"/api/datasets/{dataset_id}/redo"))
    assert source_of(state, dataset_id)["path"] == "datasets/codes.parquet"
    assert dataset_id not in state["fallbacks"]


def test_read_directly_has_no_notice(api, project, source):
    dataset_id, state = import_file(api, source, engine="pandas")
    assert state["fallbacks"] == {}
    assert error(api.post(f"/api/datasets/{dataset_id}/parquet-copy")) == (409, "no_fallback")


def test_another_dataset_of_the_same_file_keeps_it(api, project, source):
    first, _ = import_file(api, source, engine="polars")
    state = ok(api.post(f"/api/datasets/{first}/branch", json={"at": 0, "name": "copy"}))
    second = state["manifest"]["ui"]["active_dataset"]
    ok(api.get(f"/api/datasets/{second}/preview", params={"limit": 1}))
    state = ok(api.post(f"/api/datasets/{second}/parquet-copy"))
    assert source_of(state, first)["path"] == str(source)
    assert source_of(state, second)["path"] == "datasets/codes.parquet"
    assert set(state["fallbacks"]) == {first}


def test_a_sample_is_converted_whole(api, project, source):
    """The first 100 rows are read directly; every row is not, as the run on every row tells."""
    dataset_id, state = import_file(api, source, engine="polars", sample={"rows": 100, "take": "first"})
    assert dataset(state, dataset_id)["sample"] == {"rows": 100, "take": "first"}
    ok(api.post(f"/api/datasets/{dataset_id}/process-all"))
    state = ok(api.get("/api/project"))
    assert "n/d" in state["fallbacks"][dataset_id]["reason"]

    state = ok(api.post(f"/api/datasets/{dataset_id}/parquet-copy"))
    assert source_of(state, dataset_id)["file_type"] == "parquet"
    assert dataset(state, dataset_id)["sample"] == {"rows": 100, "take": "first"}
    whole = pd.read_parquet(project / "datasets" / "codes.parquet")
    assert len(whole) == ROWS and whole["code"].iloc[-1] == "n/d"
    assert table(api, dataset_id)[0] == 100


def test_saved_and_opened_again(api, project, source):
    dataset_id, _ = import_file(api, source, engine="polars")
    ok(api.post(f"/api/datasets/{dataset_id}/parquet-copy"))
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    state = ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert source_of(state, dataset_id)["converted_from"] == str(source)
    assert table(api, dataset_id)[0] == ROWS
    assert ok(api.get("/api/project"))["fallbacks"] == {}
