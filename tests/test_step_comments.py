"""GUI-101-010: the description of a step, in Markdown. Writing one runs nothing, can be undone, and goes wherever the
step goes: the generated code, notebooks, pipelines and the project file."""

import json
from pathlib import Path

import pytest
from test_code import generate
from test_edit_cells import _reopen, edit, error, steps
from test_remove_rows import LETTERS, patch
from test_samples import dataset, import_file, new_project, ok, step, write_source

from databroom_gui.services import core_adapter

NOTE = "**Why**: the source repeats rows\n\n- agreed with *finance*"


@pytest.fixture
def dataset_id(api, tmp_path):
    new_project(api, tmp_path)
    (tmp_path / "letters.csv").write_text(LETTERS, encoding="utf-8")
    dataset_id = import_file(api, tmp_path / "letters.csv")[0]
    step(api, dataset_id, "filter_rows", where="id > 2")
    step(api, dataset_id, "sort_rows", by=["id"], descending=True)
    return dataset_id


@pytest.fixture
def no_runs(monkeypatch):
    """Nothing may run a step from here on."""
    def fail(*args, **kwargs):
        raise AssertionError("a step ran")

    def arm():
        for name in ("apply_step", "resume", "run_pipeline", "load", "rewind", "state_at"):
            monkeypatch.setattr(core_adapter, name, fail)
    return arm


def current(api, at=0):
    return steps(ok(api.get("/api/project")))[at]


def notebook(api, dataset_id, tmp_path):
    response = api.post(f"/api/datasets/{dataset_id}/notebook",
                        json={"language": "pandas", "name": "nb", "folder": str(tmp_path)})
    return json.loads(Path(ok(response)["written"]).read_text(encoding="utf-8"))["cells"]


def test_describe_a_step_without_running_it(api, dataset_id, no_runs):
    first = current(api)
    no_runs()
    state = ok(patch(api, dataset_id, first["id"], comment=f"\n{NOTE}\r\n"))
    assert steps(state)[0] == {**first, "comment": NOTE}
    assert state["dirty"] is True and state["undo"][dataset_id] == 3
    # the same text is no change
    assert ok(patch(api, dataset_id, first["id"], comment=NOTE))["undo"][dataset_id] == 3
    state = ok(patch(api, dataset_id, first["id"], comment="  \n"))
    assert "comment" not in steps(state)[0]


def test_undo_and_redo(api, dataset_id):
    first = current(api)
    ok(patch(api, dataset_id, first["id"], comment="One"))
    ok(patch(api, dataset_id, first["id"], comment="Two"))
    assert steps(ok(api.post(f"/api/datasets/{dataset_id}/undo")))[0]["comment"] == "One"
    assert "comment" not in steps(ok(api.post(f"/api/datasets/{dataset_id}/undo")))[0]
    assert steps(ok(api.post(f"/api/datasets/{dataset_id}/redo")))[0]["comment"] == "One"
    ok(patch(api, dataset_id, first["id"], comment="Three"))
    assert error(api.post(f"/api/datasets/{dataset_id}/redo")) == (409, "nothing_to_redo")


def test_it_can_be_described_while_a_step_fails(api, dataset_id):
    ok(edit(api, dataset_id, row=0, column=1, mode="edit", text="J"))
    ok(patch(api, dataset_id, current(api, 1)["id"], enabled=False))  # now the edit is on another row
    state = ok(api.get("/api/project"))
    assert state["issues"][dataset_id]["index"] == 2
    state = ok(patch(api, dataset_id, steps(state)[2]["id"], comment="A typo"))
    assert state["issues"][dataset_id]["index"] == 2
    state = ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert state["issues"][dataset_id]["index"] == 2 and "comment" not in steps(state)[2]


def test_changes_to_the_step_keep_it(api, dataset_id):
    first = current(api)
    ok(patch(api, dataset_id, first["id"], comment=NOTE))
    ok(api.put(f"/api/datasets/{dataset_id}/steps/{first['id']}",
               json={"function": "filter_rows", "kwargs": {"where": "id > 5"}}))
    ok(patch(api, dataset_id, first["id"], enabled=False))
    state = ok(api.post(f"/api/datasets/{dataset_id}/steps/{first['id']}/move", json={"to": 1}))
    assert steps(state)[1]["comment"] == NOTE and steps(state)[1]["kwargs"] == {"where": "id > 5"}


def test_the_next_cell_edit_keeps_it(api, dataset_id):
    ok(edit(api, dataset_id, row=0, column=1, mode="edit", text="J"))
    ok(patch(api, dataset_id, current(api, 2)["id"], comment="Typos"))
    state = ok(edit(api, dataset_id, row=1, column=1, mode="edit", text="I"))
    assert len(steps(state)) == 3 and steps(state)[2]["comment"] == "Typos"
    assert len(steps(state)[2]["kwargs"]["edits"]) == 2 and steps(state)[2]["source"] == "grid"


@pytest.mark.parametrize("body, status", [
    ({}, 422), ({"comment": None}, 422), ({"comment": 3}, 422), ({"comment": "a" * 10_001}, 422),
    ({"comment": "a" * 10_000}, 200)])
def test_requests(api, dataset_id, body, status):
    assert patch(api, dataset_id, current(api)["id"], **body).status_code == status


def test_an_unknown_step(api, dataset_id):
    assert error(patch(api, dataset_id, "st_none", comment="a")) == (404, "step_not_found")


@pytest.mark.parametrize("language, mark", [("broom", "#"), ("pandas", "#"), ("r", "#"), ("tsql", "--")])
def test_the_code_has_the_text_at_once(api, dataset_id, language, mark):
    plain = ok(generate(api, dataset_id, language))["code"]
    ok(patch(api, dataset_id, current(api)["id"], comment=NOTE))
    body = ok(generate(api, dataset_id, language))
    assert f"{mark} **Why**: the source repeats rows\n{mark}\n{mark} - agreed with *finance*\n" in body["code"]
    lines = body["code"].split("\n")
    assert [span["index"] for span in body["spans"]] == [0, 1]
    span = body["spans"][0]
    assert any("finance" in line for line in lines[span["first"] - 1:span["last"]])
    ok(patch(api, dataset_id, current(api)["id"], comment=""))
    again = ok(generate(api, dataset_id, language))["code"]
    assert [line for line in again.split("\n") if "Date" not in line] == \
        [line for line in plain.split("\n") if "Date" not in line]


def test_a_disabled_step_does_not_move_the_descriptions(api, dataset_id):
    ok(patch(api, dataset_id, current(api, 0)["id"], comment="First"))
    ok(patch(api, dataset_id, current(api, 1)["id"], comment="Second"))
    ok(patch(api, dataset_id, current(api, 0)["id"], enabled=False))
    code = ok(generate(api, dataset_id, "pandas"))["code"]
    assert "# Step 1: sort_rows\n# Second\n" in code and "First" not in code


def test_the_notebook_has_it_in_its_own_cell(api, dataset_id, tmp_path):
    ok(patch(api, dataset_id, current(api)["id"], comment=NOTE))
    cells = [(cell["cell_type"], "".join(cell["source"])) for cell in notebook(api, dataset_id, tmp_path)]
    at = next(i for i, (_, text) in enumerate(cells) if text.startswith("## Step 1"))
    assert cells[at + 1] == ("markdown", NOTE)
    assert cells[at + 2][0] == "code" and "finance" not in cells[at + 2][1]


def test_a_sample_is_not_processed_again_for_a_text(api, tmp_path, monkeypatch):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, write_source(tmp_path / "big.csv"), rows=1000)
    first = step(api, dataset_id, "filter_rows", where="Order > 10")["manifest"]["datasets"][0]["steps"][0]
    ok(generate(api, dataset_id, "pandas"))  # processes every row once
    monkeypatch.setattr(core_adapter, "load", lambda *a, **k: pytest.fail("the source was read again"))
    for text in ("One", "Two"):
        ok(patch(api, dataset_id, first["id"], comment=text))
        code = ok(generate(api, dataset_id, "pandas"))["code"]
        assert f"# {text}\n" in code
    assert "# One\n" not in code


def test_pipelines_carry_it(api, dataset_id, tmp_path):
    ok(patch(api, dataset_id, current(api)["id"], comment=NOTE))
    state = ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "notes"}))
    saved = json.loads(Path(state["written"]).read_text(encoding="utf-8"))
    assert [item.get("comment") for item in saved["steps"]] == [NOTE, None]
    pipeline_id = state["manifest"]["pipelines"][0]["id"]
    other, _ = import_file(api, tmp_path / "letters.csv")

    def code():
        return ok(api.get(f"/api/pipelines/{pipeline_id}/code", params={"dataset": other, "language": "pandas"}))

    body = code()
    assert "# **Why**" in body["code"] and [item.get("comment") for item in body["pipeline_steps"]] == [NOTE, None]
    state = ok(api.post("/api/pipelines/apply", json={"dataset_id": other, "pipeline_id": pipeline_id}))
    applied = dataset(state, other)
    assert [item.get("comment") for item in applied["steps"]] == [NOTE, None]
    # saved again with another text
    ok(patch(api, dataset_id, current(api)["id"], comment="Changed"))
    ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "notes", "overwrite": True}))
    assert "# Changed" in code()["code"]


def test_it_is_saved_with_the_project(api, dataset_id):
    ok(patch(api, dataset_id, current(api)["id"], comment=NOTE))
    manifest = _reopen(api)
    assert manifest["version"] == 2 and manifest["datasets"][0]["steps"][0]["comment"] == NOTE
    assert current(api)["comment"] == NOTE
    assert "# **Why**" in ok(generate(api, dataset_id, "pandas"))["code"]
