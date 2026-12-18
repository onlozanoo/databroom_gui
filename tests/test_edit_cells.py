"""GUI 0.3 direct editing: edit, paste and clear cells, recorded as Core edit_cells steps (D1, D7)."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import session as session_module

SALES = "id;name;amount;paid;date\n1;Ana;10.5;true;2024-01-31\n2;Luis;;false;2024-02-01\n3;Eva;7;true;\n"


@pytest.fixture
def dataset_id(api, tmp_path):
    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"})
    (tmp_path / "sales.csv").write_bytes(SALES.encode())
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "sales.csv"), "sep": ";"}).json()
    return state["manifest"]["datasets"][0]["id"]


@pytest.fixture
def dated_id(api, tmp_path):
    """A dataset with a real date column (a CSV date column is read as text)."""
    import pandas as pd

    api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Dates"})
    pd.DataFrame({"id": [1, 2], "date": pd.to_datetime(["2024-01-31", None])}).to_parquet(tmp_path / "d.parquet")
    state = api.post("/api/datasets/import", json={"path": str(tmp_path / "d.parquet")}).json()
    return state["manifest"]["datasets"][0]["id"]


def edit(api, dataset_id, **body):
    return api.post(f"/api/datasets/{dataset_id}/edit-cells", json=body)


def rows(api, dataset_id, at=None):
    params = {"offset": 0, "limit": 10}
    if at is not None:
        params["at"] = at
    return api.get(f"/api/datasets/{dataset_id}/rows", params=params).json()["rows"]


def steps(state, index=0):
    return state["manifest"]["datasets"][index]["steps"]


def error(response):
    return response.status_code, response.json()["detail"]["code"]


def test_edit_one_cell(api, dataset_id):
    state = edit(api, dataset_id, row=1, column=2, mode="edit", text="12.25").json()
    [step] = steps(state)
    assert step["function"] == "edit_cells" and step["source"] == "grid"
    assert step["kwargs"]["edits"] == [{"row": 1, "column": "amount", "old": None, "new": 12.25}]
    assert rows(api, dataset_id)[1][2] == 12.25
    assert state["dirty"] is True


def test_values_are_typed_by_column(api, dataset_id):
    edit(api, dataset_id, row=0, column=0, mode="edit", text=" 9 ")
    edit(api, dataset_id, row=0, column=1, mode="edit", text=" Ana María ")
    state = edit(api, dataset_id, row=0, column=3, mode="edit", text="no").json()
    edits = steps(state)[0]["kwargs"]["edits"]
    assert [(e["column"], e["old"], e["new"]) for e in edits] == [
        ("id", 1, 9), ("name", "Ana", " Ana María "), ("paid", True, False)]
    assert rows(api, dataset_id)[0][:4] == [9, " Ana María ", 10.5, False]


def test_date_column(api, dated_id):
    edit(api, dated_id, row=1, column=1, mode="edit", text="2024-03-01 10:30")
    state = edit(api, dated_id, row=0, column=1, mode="paste", text="2024-02-29\n").json()
    assert [(e["old"], e["new"]) for e in steps(state)[0]["kwargs"]["edits"]] == [
        (None, "2024-03-01T10:30:00"), ("2024-01-31", "2024-02-29")]
    assert [r[1] for r in rows(api, dated_id)] == ["2024-02-29T00:00:00.000", "2024-03-01T10:30:00.000"]
    response = edit(api, dated_id, row=0, column=1, mode="edit", text="31/01/2024")
    assert error(response) == (422, "invalid_value")
    assert response.json()["detail"]["details"]["category"] == "datetime"


def test_consecutive_edits_become_one_step(api, dataset_id):
    edit(api, dataset_id, row=0, column=2, mode="edit", text="1")
    edit(api, dataset_id, row=0, column=2, mode="edit", text="2")
    state = edit(api, dataset_id, row=2, column=1, mode="edit", text="Eve").json()
    [step] = steps(state)
    assert step["kwargs"]["edits"] == [{"row": 0, "column": "amount", "old": 10.5, "new": 2.0},
                                       {"row": 2, "column": "name", "old": "Eva", "new": "Eve"}]
    # undo goes back one edit at a time
    state = api.post(f"/api/datasets/{dataset_id}/undo").json()
    assert steps(state)[0]["kwargs"]["edits"] == [{"row": 0, "column": "amount", "old": 10.5, "new": 2.0}]
    assert rows(api, dataset_id)[2][1] == "Eva"


def test_editing_back_to_the_old_value_removes_the_step(api, dataset_id):
    edit(api, dataset_id, row=0, column=1, mode="edit", text="Zoe")
    state = edit(api, dataset_id, row=0, column=1, mode="edit", text="Ana").json()
    assert steps(state) == []
    assert rows(api, dataset_id)[0][1] == "Ana"


def test_unchanged_value_records_nothing(api, dataset_id):
    state = edit(api, dataset_id, row=0, column=2, mode="edit", text="10.5").json()
    assert steps(state) == []


def test_an_edit_after_another_step_is_a_new_step(api, dataset_id):
    edit(api, dataset_id, row=0, column=1, mode="edit", text="Zoe")
    api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "sort_rows", "kwargs": {"by": ["id"]}})
    state = edit(api, dataset_id, row=0, column=1, mode="edit", text="Ana").json()
    assert [s["function"] for s in steps(state)] == ["edit_cells", "sort_rows", "edit_cells"]


def test_paste_a_block(api, dataset_id):
    state = edit(api, dataset_id, row=1, column=1, mode="paste", text="Lu\t3\r\nEv\t\r\n").json()
    edits = steps(state)[0]["kwargs"]["edits"]
    assert [(e["row"], e["column"], e["new"]) for e in edits] == [
        (1, "name", "Lu"), (1, "amount", 3.0), (2, "name", "Ev"), (2, "amount", None)]
    data = rows(api, dataset_id)
    assert [data[1][1], data[1][2], data[2][1], data[2][2]] == ["Lu", 3.0, "Ev", None]


def test_paste_one_value_fills_the_selection(api, dataset_id):
    state = edit(api, dataset_id, row=0, column=2, height=3, width=1, mode="paste", text="5\n").json()
    assert [e["new"] for e in steps(state)[0]["kwargs"]["edits"]] == [5.0, 5.0, 5.0]


def test_paste_quoted_cells(api, dataset_id):
    state = edit(api, dataset_id, row=0, column=1, mode="paste", text='"two\nlines"\n"say ""hi"""\n').json()
    assert [e["new"] for e in steps(state)[0]["kwargs"]["edits"]] == ["two\nlines", 'say "hi"']
    assert rows(api, dataset_id)[0][1] == "two\nlines"


def test_paste_never_adds_rows_or_columns(api, dataset_id):
    response = edit(api, dataset_id, row=2, column=0, mode="paste", text="1\n2")
    assert error(response) == (422, "paste_out_of_bounds")
    assert response.json()["detail"]["details"] == {"rows": 2, "columns": 1, "available_rows": 1,
                                                    "available_columns": 5}
    response = edit(api, dataset_id, row=0, column=4, mode="paste", text="2024-01-01\tx")
    assert error(response) == (422, "paste_out_of_bounds")
    assert steps(api.get("/api/project").json()) == []


def test_invalid_paste_is_rejected_whole(api, dataset_id):
    response = edit(api, dataset_id, row=0, column=0, mode="paste", text="5\tBob\nx\tAl\ny\tZed")
    assert error(response) == (422, "invalid_value")
    assert response.json()["detail"]["details"] == {"row": 1, "column": "id", "value": "x", "category": "integer",
                                                    "count": 2}
    assert rows(api, dataset_id)[0][:2] == [1, "Ana"]
    assert steps(api.get("/api/project").json()) == []


@pytest.mark.parametrize("column,text,category", [(0, "1.5", "integer"), (2, "3,5", "float"),
                                                  (3, "maybe", "boolean")])
def test_invalid_edit(api, dataset_id, column, text, category):
    response = edit(api, dataset_id, row=0, column=column, mode="edit", text=text)
    assert error(response) == (422, "invalid_value")
    assert response.json()["detail"]["details"]["category"] == category


def test_clear_a_selection(api, dataset_id):
    state = edit(api, dataset_id, row=0, column=1, height=2, width=2, mode="clear").json()
    edits = steps(state)[0]["kwargs"]["edits"]
    assert [(e["row"], e["column"], e["old"]) for e in edits] == [(0, "name", "Ana"), (0, "amount", 10.5),
                                                                  (1, "name", "Luis")]  # amount 1 was empty
    assert all(e["new"] is None for e in edits)


@pytest.mark.parametrize("body", [
    {"row": 3, "column": 0, "mode": "edit", "text": "1"},
    {"row": 0, "column": 5, "mode": "edit", "text": "1"},
    {"row": 2, "column": 0, "height": 2, "mode": "clear"},
    {"row": 0, "column": 0, "mode": "paste", "text": ""},
])
def test_invalid_requests(api, dataset_id, body):
    assert error(edit(api, dataset_id, **body)) == (422, "invalid_request")


def test_bad_mode_is_a_validation_error(api, dataset_id):
    assert edit(api, dataset_id, row=0, column=0, mode="fill", text="1").status_code == 422


def test_too_many_cells(api, dataset_id, monkeypatch):
    monkeypatch.setattr(session_module, "MAX_EDIT_CELLS", 3)
    response = edit(api, dataset_id, row=0, column=0, height=2, width=2, mode="clear")
    assert error(response) == (413, "edit_too_large")
    assert response.json()["detail"]["details"] == {"cells": 4, "limit": 3}


def test_blocked_while_a_step_fails(api, dataset_id):
    api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "rename_columns",
                                                         "kwargs": {"mapping": {"name": "client"}}})
    state = api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "drop_columns",
                                                                 "kwargs": {"columns": ["client"]}}).json()
    first = steps(state)[0]["id"]
    api.patch(f"/api/datasets/{dataset_id}/steps/{first}", json={"enabled": False})
    assert error(edit(api, dataset_id, row=0, column=0, mode="edit", text="5")) == (409, "step_failing")


def test_an_earlier_change_marks_the_edit_as_failing(api, dataset_id):
    edit(api, dataset_id, row=0, column=1, mode="edit", text="Zoe")
    state = api.post(f"/api/datasets/{dataset_id}/steps", json={"function": "sort_rows", "index": 0,
                                                                 "kwargs": {"by": ["id"], "descending": True}}).json()
    assert [s["function"] for s in steps(state)] == ["sort_rows", "edit_cells"]
    preview = api.get(f"/api/datasets/{dataset_id}/preview").json()
    assert preview["issue"]["index"] == 1 and preview["issue"]["function"] == "edit_cells"
    assert "expected 'Ana'" in preview["issue"]["message"]
    # nothing can be edited after the failing step
    assert error(edit(api, dataset_id, row=0, column=0, mode="edit", text="5")) == (409, "step_failing")


def _reopen(api, engine=None):
    project = Path(api.get("/api/project").json()["path"])
    api.post("/api/project/save")
    manifest_file = project / "project.broom.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    if engine:
        manifest.setdefault("settings", {})["engine"] = engine
        manifest_file.write_text(json.dumps(manifest), encoding="utf-8")
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    return manifest


def test_saved_and_reopened(api, dataset_id):
    edit(api, dataset_id, row=1, column=2, mode="edit", text="4")
    manifest = _reopen(api)
    assert manifest["datasets"][0]["steps"][0]["source"] == "grid"
    assert rows(api, dataset_id)[1][2] == 4.0
    # still merged with the next edit after reopening
    state = edit(api, dataset_id, row=0, column=2, mode="edit", text="1").json()
    assert len(steps(state)) == 1 and len(steps(state)[0]["kwargs"]["edits"]) == 2


def test_polars_engine(api, dated_id):
    _reopen(api, "polars")
    assert api.get(f"/api/datasets/{dated_id}/preview").json()["engine"] == "polars"
    edit(api, dated_id, row=0, column=0, height=2, width=1, mode="paste", text="7")
    state = edit(api, dated_id, row=1, column=1, mode="edit", text="2024-05-05").json()
    edits = steps(state)[0]["kwargs"]["edits"]
    assert [(e["old"], e["new"]) for e in edits] == [(1, 7), (2, 7), (None, "2024-05-05")]
    assert rows(api, dated_id) == [[7, "2024-01-31T00:00:00.000"], [7, "2024-05-05T00:00:00.000"]]
