"""GUI-101-009: rows removed by hand in the table are a Core remove_rows step, by position. Consecutive removals are one
step, and the interface learns when something before the step changed since its rows were chosen."""

import json
import os
import random
from pathlib import Path

import jsonschema
import pytest
from test_code import generate
from test_edit_cells import _reopen, edit, error, steps
from test_project_format import SCHEMA
from test_samples import dataset, import_file, new_project, ok, orders, step, write_source

from databroom_gui.projects import rows as positions

LETTERS = "id;name\n" + "".join(f"{i};{letter}\n" for i, letter in enumerate("abcdefghij"))


@pytest.fixture
def dataset_id(api, tmp_path):
    new_project(api, tmp_path)
    (tmp_path / "letters.csv").write_text(LETTERS, encoding="utf-8")
    return import_file(api, tmp_path / "letters.csv")[0]


def remove(api, dataset_id, *rows):
    return api.post(f"/api/datasets/{dataset_id}/remove-rows",
                    json={"rows": [[row, row] if isinstance(row, int) else row for row in rows]})


def patch(api, dataset_id, step_id, **body):
    return api.patch(f"/api/datasets/{dataset_id}/steps/{step_id}", json=body)


# ---------------------------------------------------------------------------
# Positions
# ---------------------------------------------------------------------------

def test_ranges_and_count():
    assert positions.ranges([5, [1, 2], 3, [8, 9], 9]) == [[1, 3], [5, 5], [8, 9]]
    assert positions.count([5, [1, 2], 3, 5]) == 4


def test_positions_after_a_removal_are_those_of_the_data_before_it():
    assert positions.before_removal([0, [3, 4]], [[0, 3]]) == [[1, 2], [5, 6]]
    assert positions.before_removal([[2, 3]], [5]) == [[7, 7]]
    chance = random.Random(3)
    for _ in range(300):  # the same as doing it with a list
        data = list(range(chance.randint(2, 30)))
        removed = chance.sample(data, chance.randint(1, len(data) - 1))
        left = [value for value in data if value not in removed]
        chosen = sorted(chance.sample(range(len(left)), chance.randint(1, len(left))))
        found = [value for first, last in positions.before_removal(removed, chosen) for value in range(first, last + 1)]
        assert found == [left[position] for position in chosen]


# ---------------------------------------------------------------------------
# Removing
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_rows_one_by_one_and_in_groups(api, dataset_id, engine):
    _reopen(api, engine)
    assert ok(api.get(f"/api/datasets/{dataset_id}/preview"))["engine"] == engine
    state = ok(remove(api, dataset_id, 0, [3, 5], 9))
    [made] = steps(state)
    assert made["function"] == "remove_rows" and made["source"] == "grid" and made["enabled"] is True
    assert made["kwargs"] == {"rows": [0, [3, 5], 9]}
    assert state["dirty"] is True and state["rows_to_check"] == {}
    assert orders(api, dataset_id) == [1, 2, 6, 7, 8]


def test_consecutive_removals_are_one_step(api, dataset_id):
    first = steps(ok(remove(api, dataset_id, 2)))[0]
    ok(patch(api, dataset_id, first["id"], comment="Test records"))
    ok(remove(api, dataset_id, [1, 2]))  # b and d: positions 1 and 3 of the data
    state = ok(remove(api, dataset_id, 6))
    [made] = steps(state)
    assert made["kwargs"] == {"rows": [[1, 3], 9]}
    assert made["id"] == first["id"] and made["comment"] == "Test records"
    assert orders(api, dataset_id) == [0, 4, 5, 6, 7, 8]
    assert state["undo"][dataset_id] == 4
    # each one is undone apart
    ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert orders(api, dataset_id) == [0, 4, 5, 6, 7, 8, 9]
    for _ in range(3):
        ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert orders(api, dataset_id) == list(range(10))
    for _ in range(4):
        ok(api.post(f"/api/datasets/{dataset_id}/redo"))
    assert orders(api, dataset_id) == [0, 4, 5, 6, 7, 8]


def test_a_removal_after_another_step_is_a_new_step(api, dataset_id):
    ok(remove(api, dataset_id, 0))
    ok(edit(api, dataset_id, row=0, column=1, mode="edit", text="B"))
    ok(remove(api, dataset_id, 0))
    state = ok(remove(api, dataset_id, 0))
    assert [item["function"] for item in steps(state)] == ["remove_rows", "edit_cells", "remove_rows"]
    assert steps(state)[2]["kwargs"] == {"rows": [[0, 1]]}
    # a disabled removal, or one that was not made in the table, is left alone
    ok(patch(api, dataset_id, steps(state)[2]["id"], enabled=False))
    state = ok(remove(api, dataset_id, 0))
    assert len(steps(state)) == 4
    step(api, dataset_id, "remove_rows", rows=[0])
    assert len(steps(ok(remove(api, dataset_id, 0)))) == 6


def test_every_row_can_be_removed(api, dataset_id):
    ok(remove(api, dataset_id, [0, 9]))
    assert orders(api, dataset_id) == []
    assert error(remove(api, dataset_id, 0)) == (422, "invalid_request")


@pytest.mark.parametrize("rows", [[[10, 10]], [[5, 4]], [[0, 0], [8, 12]]])
def test_rows_outside_the_data(api, dataset_id, rows):
    assert error(api.post(f"/api/datasets/{dataset_id}/remove-rows", json={"rows": rows})) == (422, "invalid_request")
    assert steps(ok(api.get("/api/project"))) == []


@pytest.mark.parametrize("rows", [[], [[-1, 2]], [[1]], [1], None, [["a", 1]]])
def test_rows_that_are_not_ranges(api, dataset_id, rows):
    assert api.post(f"/api/datasets/{dataset_id}/remove-rows", json={"rows": rows}).status_code == 422


def test_blocked_while_a_step_fails(api, dataset_id):
    ok(edit(api, dataset_id, row=0, column=1, mode="edit", text="A"))
    ok(api.post(f"/api/datasets/{dataset_id}/steps",
                json={"function": "filter_rows", "kwargs": {"where": "id > 0"}, "index": 0}))
    assert error(remove(api, dataset_id, 0)) == (409, "step_failing")


# ---------------------------------------------------------------------------
# When something before the step changes
# ---------------------------------------------------------------------------

def test_a_change_before_the_step_asks_to_check_its_rows(api, dataset_id):
    step(api, dataset_id, "sort_rows", by=["id"])
    state = ok(remove(api, dataset_id, [0, 1]))
    sort, made = steps(state)
    assert state["rows_to_check"] == {}
    step(api, dataset_id, "rename_columns", mapping={"name": "letter"})  # after it: nothing to check
    assert ok(api.get("/api/project"))["rows_to_check"] == {}

    state = ok(api.put(f"/api/datasets/{dataset_id}/steps/{sort['id']}",
                       json={"function": "sort_rows", "kwargs": {"by": ["id"], "descending": True}}))
    assert state["rows_to_check"] == {dataset_id: [made["id"]]} and state["issues"][dataset_id] is None
    assert orders(api, dataset_id) == [7, 6, 5, 4, 3, 2, 1, 0]  # the positions, whatever they hold
    # it is as it was: nothing to check
    assert ok(api.post(f"/api/datasets/{dataset_id}/undo"))["rows_to_check"] == {}

    state = ok(patch(api, dataset_id, sort["id"], enabled=False))
    assert state["rows_to_check"] == {dataset_id: [made["id"]]}
    state = ok(patch(api, dataset_id, made["id"], rows_checked=True))
    assert state["rows_to_check"] == {} and state["dirty"] is True
    assert ok(patch(api, dataset_id, sort["id"], enabled=True))["rows_to_check"] == {dataset_id: [made["id"]]}
    # a step that does not run removes nothing
    assert ok(patch(api, dataset_id, made["id"], enabled=False))["rows_to_check"] == {}


def test_a_disabled_or_described_step_before_it_changes_nothing(api, dataset_id):
    step(api, dataset_id, "sort_rows", by=["id"])
    state = step(api, dataset_id, "filter_rows", where="id > 100")
    sort, dropped = steps(state)
    ok(patch(api, dataset_id, dropped["id"], enabled=False))
    ok(remove(api, dataset_id, 1))
    ok(patch(api, dataset_id, sort["id"], comment="By number"))
    state = ok(api.delete(f"/api/datasets/{dataset_id}/steps/{dropped['id']}"))
    assert state["rows_to_check"] == {}


def test_a_removal_to_check_is_not_joined_with_the_next_one(api, dataset_id):
    step(api, dataset_id, "sort_rows", by=["id"])
    state = ok(remove(api, dataset_id, 0))
    ok(patch(api, dataset_id, steps(state)[0]["id"], enabled=False))
    state = ok(remove(api, dataset_id, 0))
    assert [item["function"] for item in steps(state)] == ["sort_rows", "remove_rows", "remove_rows"]
    assert state["rows_to_check"] == {dataset_id: [steps(state)[1]["id"]]}


def test_a_file_that_changes_asks_to_check_the_rows(api, dataset_id, tmp_path):
    made = steps(ok(remove(api, dataset_id, 0)))[0]
    _reopen(api)
    assert ok(api.get("/api/project"))["rows_to_check"] == {}
    source = tmp_path / "letters.csv"
    source.write_text(LETTERS.replace("0;a", "77;z\n0;a"), encoding="utf-8")
    os.utime(source, (1, 1))
    _reopen(api)
    assert ok(api.get("/api/project"))["rows_to_check"] == {dataset_id: [made["id"]]}


def test_a_branch_keeps_the_rows_and_the_comment(api, dataset_id):
    made = steps(ok(remove(api, dataset_id, 0)))[0]
    ok(patch(api, dataset_id, made["id"], comment="Header"))
    state = ok(api.post(f"/api/datasets/{dataset_id}/branch", json={"at": 1}))
    copied = dataset(state, state["dataset_id"])["steps"][0]
    assert copied["comment"] == "Header" and copied["id"] != made["id"] and state["rows_to_check"] == {}


# ---------------------------------------------------------------------------
# Samples, code and pipelines
# ---------------------------------------------------------------------------

@pytest.fixture
def big(api, tmp_path):
    new_project(api, tmp_path)
    return write_source(tmp_path / "big.csv")


def test_on_the_first_rows_the_positions_are_those_of_the_whole_data(api, big, tmp_path):
    dataset_id, _ = import_file(api, big, rows=1000)
    ok(remove(api, dataset_id, [0, 4]))
    state = ok(remove(api, dataset_id, 0))
    assert state["samples"][dataset_id]["editable"] is True
    assert orders(api, dataset_id) == list(range(6, 1000))
    written = ok(api.post(f"/api/datasets/{dataset_id}/export",
                          json={"folder": str(tmp_path), "name": "out", "format": "csv"}))["written"]
    lines = Path(written).read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1 + 3000 - 6 and lines[1].split(",")[0] == "6"


def test_rows_of_another_sample_cannot_be_removed(api, big):
    dataset_id, _ = import_file(api, big, rows=1000, take="random", seed=4)
    assert error(remove(api, dataset_id, 0)) == (409, "sample_positions")
    first, _ = import_file(api, big, rows=1000)
    step(api, first, "sort_rows", by=["Amount"])
    assert error(remove(api, first, 0)) == (409, "sample_positions")


def test_reading_other_rows_asks_to_check_them(api, big):
    dataset_id, _ = import_file(api, big, rows=1000)
    made = steps(ok(remove(api, dataset_id, 0)))[0]
    state = ok(api.put(f"/api/datasets/{dataset_id}/source", json={"sep": ";", "sample": {"rows": 0}}))
    assert state["rows_to_check"] == {}  # the first rows, or all of them: the same positions
    ok(patch(api, dataset_id, made["id"], rows_checked=True))
    state = ok(api.put(f"/api/datasets/{dataset_id}/source",
                       json={"sep": ";", "sample": {"rows": 500, "take": "last"}}))
    assert state["rows_to_check"] == {dataset_id: [made["id"]]}


def test_the_code_and_the_pipeline_have_the_step(api, dataset_id, tmp_path):
    ok(remove(api, dataset_id, 0, [3, 5]))
    for language in ("broom", "pandas", "polars", "r", "tsql"):
        body = ok(generate(api, dataset_id, language))
        assert body["problems"] == [] and "remove_rows" in body["code"]
    state = ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "rows"}))
    assert state["warnings"] == [{"code": "remove_rows", "count": 1}]
    saved = json.loads(Path(state["written"]).read_text(encoding="utf-8"))
    assert saved["steps"] == [{"function": "remove_rows", "args": [], "kwargs": {"rows": [0, [3, 5]]}}]
    other, _ = import_file(api, tmp_path / "letters.csv")
    ok(api.post("/api/pipelines/apply",
                json={"dataset_id": other, "pipeline_id": state["manifest"]["pipelines"][0]["id"]}))
    assert orders(api, other) == [1, 2, 6, 7, 8, 9]


def test_a_saved_project_follows_the_schema(api, dataset_id):
    made = steps(ok(remove(api, dataset_id, 0)))[0]
    ok(patch(api, dataset_id, made["id"], comment="A *test*"))
    manifest = _reopen(api)
    jsonschema.validate(manifest, SCHEMA)
    saved = manifest["datasets"][0]["steps"][0]
    assert saved["comment"] == "A *test*" and saved["rows_state"]
    # and the next removal still joins it
    assert len(steps(ok(remove(api, dataset_id, 0)))) == 1
