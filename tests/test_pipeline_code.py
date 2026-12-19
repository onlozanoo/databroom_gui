"""GUI 0.4 (GUI-040-006): code of a project pipeline applied to a dataset's source, generated without saving."""

import json
from pathlib import Path

import pandas as pd
import pytest

from tests.test_code import apply, cleaned, generate, gui_result, import_file, run_script

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
MORE_SALES = "Order ID;Client Name;Amount\n7;Rosa;1\n;;\n8;Iván;2.5\n9;Ana;\n"
CLIENTS = "client_name;region\nAna;North\nLuis;South\nEva;North\nRosa;East\nIván;West\n"


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Pipelines"}).json()
    data = tmp_path / "data"
    data.mkdir()
    (data / "sales.csv").write_text(SALES, encoding="utf-8")
    (data / "more_sales.csv").write_text(MORE_SALES, encoding="utf-8")
    (data / "clients.csv").write_text(CLIENTS, encoding="utf-8")
    return Path(body["path"]), data


def save_pipeline(api, dataset_id, name="limpieza"):
    state = api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": name, "overwrite": True})
    assert state.status_code == 200, state.text
    return next(item["id"] for item in state.json()["manifest"]["pipelines"] if item["name"] == name)


def pipeline_code(api, pipeline_id, dataset_id, language="broom", at=None):
    params = {"dataset": dataset_id, "language": language, **({"at": at} if at is not None else {})}
    return api.get(f"/api/pipelines/{pipeline_id}/code", params=params)


def steps_of(api, dataset_id):
    return next(item for item in api.get("/api/project").json()["manifest"]["datasets"]
                if item["id"] == dataset_id)["steps"]


@pytest.mark.parametrize("language", ["broom", "pandas", "polars"])
def test_the_script_applies_the_pipeline_to_the_source(api, project, tmp_path, language):
    folder, data = project
    pipeline_id = save_pipeline(api, cleaned(api, data))
    other = import_file(api, data / "more_sales.csv")
    dirty = api.get("/api/project").json()["dirty"]

    body = pipeline_code(api, pipeline_id, other, language)
    assert body.status_code == 200, body.text
    body = body.json()
    assert body["pipeline_id"] == pipeline_id and body["dataset_id"] == other and body["at"] is None
    assert body["steps"] == 3 and body["history_steps"] == 3 and body["issue"] is None and body["problems"] == []
    assert [step["function"] for step in body["pipeline_steps"]] == ["clean_columns", "remove_empty_rows",
                                                                     "rename_columns"]
    assert json.dumps(str(data / "more_sales.csv")) in body["code"]
    # nothing changed: the dataset still has no step, the project is as it was
    state = api.get("/api/project").json()
    assert steps_of(api, other) == [] and state["dirty"] == dirty

    # running the script on its own gives what applying the pipeline in the GUI gives
    api.post("/api/pipelines/apply", json={"dataset_id": other, "pipeline_id": pipeline_id})
    pd.testing.assert_frame_equal(run_script(body["code"], tmp_path), gui_result(api, other, tmp_path),
                                  check_dtype=False)


def test_earlier_state_lines_and_preview(api, project):
    folder, data = project
    first = cleaned(api, data)
    pipeline_id = save_pipeline(api, first)
    other = import_file(api, data / "more_sales.csv")

    full = pipeline_code(api, pipeline_id, other, "pandas").json()
    assert [span["index"] for span in full["spans"]] == [0, 1, 2]
    lines = full["code"].splitlines()
    assert "rename" in "\n".join(lines[full["spans"][2]["first"] - 1:full["spans"][2]["last"]])

    two = pipeline_code(api, pipeline_id, other, "pandas", at=2).json()
    assert two["at"] == 2 and two["history_steps"] == 2 and [span["index"] for span in two["spans"]] == [0, 1]
    assert "rename" not in two["code"]
    # at past the end is the whole pipeline
    assert pipeline_code(api, pipeline_id, other, "pandas", at=9).json()["at"] is None

    preview = api.get(f"/api/pipelines/{pipeline_id}/preview", params={"dataset": other, "at": 2}).json()
    assert preview["at"] == 2 and preview["steps"] == 3 and preview["issue"] is None
    assert [column["name"] for column in preview["columns"]] == ["order_id", "client_name", "amount"]
    assert preview["total_rows"] == 3 and preview["rows"][0] == [7, "Rosa", 1.0]
    whole = api.get(f"/api/pipelines/{pipeline_id}/preview", params={"dataset": other, "limit": 1}).json()
    assert [column["name"] for column in whole["columns"]] == ["order_id", "client", "amount"]
    assert whole["shown_rows"] == 1 and "pipeline_steps" not in whole


def test_a_pipeline_saved_again_is_read_again(api, project):
    folder, data = project
    first = cleaned(api, data)
    pipeline_id = save_pipeline(api, first)
    other = import_file(api, data / "more_sales.csv")
    assert pipeline_code(api, pipeline_id, other, "pandas").json()["history_steps"] == 3
    # the same pipeline replaced with one more step: the result is built again
    apply(api, first, "sort_rows", by=["amount"])
    assert save_pipeline(api, first) == pipeline_id
    body = pipeline_code(api, pipeline_id, other, "pandas").json()
    assert body["history_steps"] == 4 and body["pipeline_steps"][-1] == {"function": "sort_rows",
                                                                         "kwargs": {"by": ["amount"]}}
    assert [span["index"] for span in body["spans"]] == [0, 1, 2, 3]


def test_the_pipeline_reads_its_own_datasets(api, project, tmp_path):
    folder, data = project
    sales = cleaned(api, data)
    clients = import_file(api, data / "clients.csv")
    apply(api, sales, "join", other=clients, left_on=["client"], right_on=["client_name"], how="left")
    pipeline_id = save_pipeline(api, sales, "con clientes")
    own = folder / "pipelines" / "con clientes_snapshots" / "clients.parquet"
    assert own.is_file()
    other = import_file(api, data / "more_sales.csv")

    body = pipeline_code(api, pipeline_id, other, "pandas").json()
    assert body["issue"] is None and json.dumps(str(own)) in body["code"]
    api.post("/api/pipelines/apply", json={"dataset_id": other, "pipeline_id": pipeline_id})
    pd.testing.assert_frame_equal(run_script(body["code"], tmp_path), gui_result(api, other, tmp_path),
                                  check_dtype=False)

    # a changed copy is refused by its hash
    pd.DataFrame({"client_name": ["X"], "region": ["Y"]}).to_parquet(own)
    response = pipeline_code(api, pipeline_id, other, "pandas")
    assert response.status_code == 422 and response.json()["detail"]["code"] == "invalid_pipeline"
    assert "clients" in response.json()["detail"]["message"]


def test_a_failing_step_is_reported_and_the_code_stops_before_it(api, project):
    folder, data = project
    pipeline_id = save_pipeline(api, cleaned(api, data))
    # rename_columns needs a "client_name" column, which this file does not have
    (data / "regions.csv").write_text("Region;Total\nNorth;1\nSouth;2\n", encoding="utf-8")
    regions = import_file(api, data / "regions.csv")
    body = pipeline_code(api, pipeline_id, regions, "pandas").json()
    assert body["issue"]["index"] == 2 and body["issue"]["function"] == "rename_columns"
    assert body["history_steps"] == 2 and "rename" not in body["code"]
    assert [span["index"] for span in body["spans"]] == [0, 1]


def test_notebook_of_a_pipeline(api, project):
    folder, data = project
    pipeline_id = save_pipeline(api, cleaned(api, data))
    other = import_file(api, data / "more_sales.csv")
    response = api.post(f"/api/pipelines/{pipeline_id}/notebook",
                        json={"dataset_id": other, "language": "pandas", "name": "limpieza aplicada", "at": 2})
    assert response.status_code == 200, response.text
    written = Path(response.json()["written"])
    assert written == folder / "scripts" / "limpieza aplicada.ipynb"
    notebook = json.loads(written.read_text(encoding="utf-8"))
    text = json.dumps(notebook)
    assert "limpieza" in notebook["cells"][0]["source"][0] and "more_sales.csv" in text and "rename" not in text
    assert api.get("/api/project").json()["manifest"]["scripts"] == []  # an export, not a project script
    response = api.post(f"/api/pipelines/{pipeline_id}/notebook",
                        json={"dataset_id": other, "language": "tsql", "name": "x"})
    assert response.status_code == 400 and response.json()["detail"]["code"] == "notebook_unavailable"


def test_invalid_requests(api, project):
    folder, data = project
    first = cleaned(api, data)
    pipeline_id = save_pipeline(api, first)
    detail = lambda response: (response.status_code, response.json()["detail"]["code"])  # noqa: E731
    assert detail(pipeline_code(api, "pl_none", first)) == (404, "pipeline_not_found")
    assert pipeline_code(api, pipeline_id, "ds_none").status_code == 404
    assert detail(pipeline_code(api, pipeline_id, first, "cobol")) == (400, "invalid_language")
    assert api.get(f"/api/pipelines/{pipeline_id}/code").status_code == 422  # the dataset is required
    assert pipeline_code(api, pipeline_id, first, at=-1).status_code == 422
    (folder / "pipelines" / "limpieza.json").unlink()
    assert detail(pipeline_code(api, pipeline_id, first)) == (404, "not_found")
    # the dataset's own code is unaffected
    assert generate(api, first).status_code == 200
