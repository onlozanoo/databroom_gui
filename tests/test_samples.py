"""Large sources open with some of their rows (0.4.1): the first, the last or random ones. Everything that leaves
the app or feeds another dataset (exports, code, notebooks, snapshots) is computed on every row."""

import json
import re
import threading
from pathlib import Path

import pandas as pd
import pytest
from databroom.core import file_io

from databroom_gui import config
from databroom_gui.projects import session as session_module
from databroom_gui.projects.manifest import MANIFEST_NAME
from databroom_gui.services import core_adapter

ROWS = 3000
SAMPLE = 1000
CITIES = ["Cali", "Pasto", "Tunja"]


def write_source(path):
    """What the first 1000 rows do not show: a fourth city, notes and a text among the amounts (``code``)."""
    pd.DataFrame({
        "Order": range(ROWS),
        "City": [CITIES[i % 3] if i < 2000 else "Leticia" for i in range(ROWS)],
        "Amount": [(i * 37) % 101 for i in range(ROWS)],
        "Notes": ["" if i < 2500 else f"note {i}" for i in range(ROWS)],
        "Code": [str(i % 7) if i < 2900 else "n/d" for i in range(ROWS)],
    }).to_csv(path, index=False, sep=";")
    return path


@pytest.fixture
def source(tmp_path):
    return write_source(tmp_path / "big.csv")


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response):
    return response.status_code, response.json()["detail"]["code"]


def new_project(api, tmp_path, name="Demo"):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": name}))["path"])


def import_file(api, path, rows=None, take="first", **seed):
    sample = {} if rows is None else {"sample": {"rows": rows, "take": take, **seed}}
    state = ok(api.post("/api/datasets/import", json={"path": str(path), "sep": ";", **sample}))
    return state["manifest"]["ui"]["active_dataset"], state


def step(api, dataset_id, function, **kwargs):
    return ok(api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs}))


def dataset(state, dataset_id):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == dataset_id)


def orders(api, dataset_id):
    """The values of the first column in the table."""
    values = []
    while True:
        body = ok(api.get(f"/api/datasets/{dataset_id}/rows", params={"offset": len(values), "limit": 1000}))
        values += [int(row[0]) for row in body["rows"]]
        if len(values) >= body["total_rows"]:
            return values


def export(api, dataset_id, folder, name="out", fmt="csv", **extra):
    return api.post(f"/api/datasets/{dataset_id}/export",
                    json={"folder": str(folder), "name": name, "format": fmt, **extra})


# -- opening a file -----------------------------------------------------------------------------
def test_default_sizes():
    assert (config.SAMPLE_THRESHOLD, config.SAMPLE_ROWS) == (1_000_000, 100_000)


@pytest.mark.parametrize("threshold, sampled", [(ROWS - 1, True), (ROWS, False)])
def test_only_a_file_over_the_threshold_opens_as_a_sample(api, tmp_path, source, monkeypatch, threshold, sampled):
    monkeypatch.setattr(session_module, "SAMPLE_THRESHOLD", threshold)
    monkeypatch.setattr(session_module, "SAMPLE_ROWS", 400)
    new_project(api, tmp_path)
    assert ok(api.post("/api/datasets/count-rows", json={"path": str(source), "sep": ";"})) == {
        "rows": ROWS, "sample_rows": 400 if sampled else None}
    dataset_id, state = import_file(api, source)
    assert dataset(state, dataset_id).get("sample") == ({"rows": 400, "take": "first"} if sampled else None)
    assert orders(api, dataset_id) == list(range(400 if sampled else ROWS))
    assert state["samples"] == ({dataset_id: {"rows": 400, "take": "first", "editable": True, "full": None}}
                                if sampled else {})


def test_a_file_whose_rows_are_not_known_opens_whole(api, tmp_path, monkeypatch):
    monkeypatch.setattr(session_module, "SAMPLE_THRESHOLD", 10)
    path = tmp_path / "list.json"
    pd.DataFrame({"a": range(50)}).to_json(path, orient="records")
    new_project(api, tmp_path)
    assert ok(api.post("/api/datasets/count-rows", json={"path": str(path)})) == {"rows": None, "sample_rows": None}
    state = ok(api.post("/api/datasets/import", json={"path": str(path)}))
    assert state["samples"] == {} and "sample" not in state["manifest"]["datasets"][0]
    dataset_id = state["manifest"]["ui"]["active_dataset"]
    assert ok(api.get(f"/api/datasets/{dataset_id}/source-rows"))["rows"] == 50  # it was read whole
    ok(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 10}))
    assert ok(api.get(f"/api/datasets/{dataset_id}/source-rows"))["rows"] == 50


@pytest.mark.parametrize("take, expected", [("first", list(range(137))), ("last", list(range(ROWS - 137, ROWS)))])
def test_chosen_rows(api, tmp_path, source, take, expected):
    new_project(api, tmp_path)
    dataset_id, state = import_file(api, source, 137, take)
    assert orders(api, dataset_id) == expected
    assert state["samples"][dataset_id]["rows"] == 137 and state["samples"][dataset_id]["take"] == take
    assert ok(api.get(f"/api/datasets/{dataset_id}/source-rows"))["rows"] == ROWS


def test_random_rows_are_the_same_when_the_project_opens_again(api, tmp_path, source):
    folder = new_project(api, tmp_path)
    dataset_id, state = import_file(api, source, 200, "random")
    rows = orders(api, dataset_id)
    assert len(set(rows)) == 200 and rows == sorted(rows) and rows[-1] > SAMPLE  # in the order of the file
    assert isinstance(dataset(state, dataset_id)["sample"]["seed"], int)
    ok(api.post("/api/project/save"))
    assert api.post("/api/project/close", json={}).status_code == 200
    ok(api.post("/api/projects/open", json={"path": str(folder)}))
    assert orders(api, dataset_id) == rows
    ok(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 200, "take": "random"}))
    assert orders(api, dataset_id) != rows  # asking again without a seed gives other rows


@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_a_seed_gives_the_same_random_rows(api, tmp_path, source, monkeypatch, engine):
    monkeypatch.setattr(session_module.ProjectSession, "_engine", lambda self, dataset=None: engine)
    new_project(api, tmp_path)
    dataset_id, state = import_file(api, source, 200, "random", seed=42)
    rows = orders(api, dataset_id)
    assert rows == file_io.row_positions(ROWS, 200, "random", 42).tolist()  # the same with both engines
    assert dataset(state, dataset_id)["sample"] == {"rows": 200, "take": "random", "seed": 42}
    assert state["samples"][dataset_id]["seed"] == 42
    assert orders(api, import_file(api, source, 200, "random", seed=42)[0]) == rows
    url = f"/api/datasets/{dataset_id}/sample"
    assert ok(api.put(url, json={"rows": 200, "take": "random", "seed": 7}))["samples"][dataset_id]["seed"] == 7
    assert orders(api, dataset_id) != rows
    ok(api.put(url, json={"rows": 200, "take": "random", "seed": 42}))
    assert orders(api, dataset_id) == rows


def test_a_seed_only_counts_for_random_rows(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, state = import_file(api, source, 200, "first", seed=42)
    assert dataset(state, dataset_id)["sample"] == {"rows": 200, "take": "first"}
    assert "seed" not in state["samples"][dataset_id]


@pytest.mark.parametrize("rows", [0, ROWS, ROWS + 1])
@pytest.mark.parametrize("take", ["first", "last", "random"])
def test_a_sample_with_every_row_is_the_whole_dataset(api, tmp_path, source, rows, take):
    new_project(api, tmp_path)
    ok(api.post("/api/datasets/count-rows", json={"path": str(source), "sep": ";"}))  # as the dialog does
    dataset_id, state = import_file(api, source, rows, take)
    assert "sample" not in dataset(state, dataset_id) and state["samples"] == {}
    assert orders(api, dataset_id) == list(range(ROWS))


@pytest.mark.parametrize("body", [{"rows": -1}, {"rows": 1.5}, {"rows": "x"}, {"rows": 5, "take": "middle"}, {},
                                  {"rows": 5, "take": "random", "seed": -1}, {"rows": 5, "take": "random", "seed": "x"},
                                  {"rows": 5, "take": "random", "seed": 2 ** 53}])
def test_invalid_samples_are_rejected(api, tmp_path, source, body):
    new_project(api, tmp_path)
    answer = api.post("/api/datasets/import", json={"path": str(source), "sample": body})
    assert answer.status_code == 422
    assert api.get("/api/project").json()["manifest"]["datasets"] == []


@pytest.mark.parametrize("sample", [5, {"rows": 0, "take": "first"}, {"rows": True, "take": "first"},
                                    {"rows": 5}, {"rows": 5, "take": "x"}, {"rows": 5, "take": "random"}])
def test_an_invalid_sample_in_a_manifest_is_reported(api, tmp_path, source, sample):
    folder = new_project(api, tmp_path)
    import_file(api, source, 50)
    ok(api.post("/api/project/save"))
    assert api.post("/api/project/close", json={}).status_code == 200
    manifest = folder / MANIFEST_NAME
    document = json.loads(manifest.read_text("utf-8"))
    document["datasets"][0]["sample"] = sample
    manifest.write_text(json.dumps(document), encoding="utf-8")
    answer = api.post("/api/projects/open", json={"path": str(folder)})
    assert answer.status_code >= 400 and "sample" in answer.json()["detail"]["message"]


# -- what comes out is the same as with the whole dataset -----------------------------------------
STEPS = [
    ("clean_columns", {"empty_threshold": 0.1, "snake_case": True, "remove_accents": False}),
    ("filter_rows", {"where": "amount > 20"}),
    ("one_hot", {"columns": ["city"]}),
    ("sort_rows", {"by": ["amount"]}),
]


def written(body):
    """What a code answer says, without the time of the header."""
    return re.sub(r"(?m)^(.*Date).*$", r"\1", body["code"]), body["spans"], body["problems"], body["issue"]


def results(api, tmp_path, source, name, rows, take):
    """Everything the app writes for the same steps, with the dataset opened in one way."""
    folder = new_project(api, tmp_path, name)
    dataset_id, _ = import_file(api, source, rows, take)
    for function, kwargs in STEPS:
        state = step(api, dataset_id, function, **kwargs)
    assert bool(state["samples"]) == bool(rows)
    out = tmp_path / f"out_{name}"
    out.mkdir()
    found = {}
    for fmt in ("csv", "json", "parquet", "xlsx"):
        for at in (None, 2):
            body = ok(export(api, dataset_id, out, f"{fmt}_{at}", fmt, at=at))
            path = Path(body["written"])
            found[f"export {fmt} {at}"] = (body["rows"], path.read_bytes() if fmt in ("csv", "json") else
                                           (pd.read_parquet if fmt == "parquet" else pd.read_excel)(path).to_csv())
    for language in ("broom", "pandas", "polars", "r", "tsql"):
        for at in (None, 0, 3):
            params = {"language": language, **({} if at is None else {"at": at})}
            body = ok(api.get(f"/api/datasets/{dataset_id}/code", params=params))
            found[f"code {language} {at}"] = written(body)
    ok(api.post(f"/api/datasets/{dataset_id}/notebook",
                json={"language": "pandas", "name": "nb", "folder": str(out)}))
    cells = json.loads((out / "nb.ipynb").read_text("utf-8"))["cells"]
    found["notebook"] = [re.sub(r"on \d{4}-[\d-]+ [\d:]+", "", "".join(cell["source"])) for cell in cells]
    state = ok(api.post("/api/pipelines", json={"dataset_id": dataset_id, "name": "p", "overwrite": True}))
    pipeline_id = state["manifest"]["pipelines"][0]["id"]
    for at in (None, 3):
        params = {"dataset": dataset_id, "language": "pandas", **({} if at is None else {"at": at})}
        body = ok(api.get(f"/api/pipelines/{pipeline_id}/code", params=params))
        found[f"pipeline {at}"] = written(body)
    other, _ = import_file(api, source, 0)
    state = step(api, other, "concat", others=[dataset_id], align="union")
    [entry] = state["manifest"]["snapshots"]
    found["snapshot"] = (entry["rows"], entry["columns"], pd.read_parquet(folder / entry["path"]).to_csv())
    assert api.post("/api/project/close", json={"discard": True}).status_code == 200
    return found


@pytest.mark.parametrize("engine, take", [("pandas", "first"), ("pandas", "last"), ("pandas", "random"),
                                          ("polars", "first"), ("polars", "random")])
def test_everything_that_comes_out_has_every_row(api, tmp_path, source, monkeypatch, engine, take):
    monkeypatch.setattr(session_module.ProjectSession, "_engine", lambda self, dataset=None: engine)
    whole = results(api, tmp_path, source, "whole", 0, "first")
    sampled = results(api, tmp_path, source, "sampled", SAMPLE, take)
    assert whole["export csv None"][0] > 2000 and "leticia" in whole["code pandas None"][0].lower()
    assert whole.keys() == sampled.keys()
    for key in whole:
        assert sampled[key] == whole[key], key


# -- process every row ----------------------------------------------------------------------------
def test_process_all_reports_the_result_and_the_differences(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    step(api, dataset_id, "clean_columns", empty_threshold=0.1, snake_case=False, remove_accents=False)
    step(api, dataset_id, "one_hot", columns=["City"])
    before = ok(api.get("/api/project"))
    state = ok(api.post(f"/api/datasets/{dataset_id}/process-all"))
    full = state["samples"][dataset_id]["full"]
    assert (full["rows"], full["source_rows"], full["issue"]) == (ROWS, ROWS, None)
    assert full["differences"]["only_full"] == ["Notes", "City_Leticia"] and not full["differences"]["only_sample"]
    assert [item["name"] for item in full["differences"]["types"]] == ["Code"]
    assert full["columns"] == 8
    assert state["manifest"] == before["manifest"] and state["dirty"] == before["dirty"]
    assert len(orders(api, dataset_id)) == SAMPLE  # it keeps working on the sample


def test_the_result_is_kept_until_the_steps_or_the_file_change(api, tmp_path, source, monkeypatch):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    reads = []
    original = core_adapter.load
    monkeypatch.setattr(core_adapter, "load", lambda *a, **k: reads.append(a) or original(*a, **k))
    ok(api.post(f"/api/datasets/{dataset_id}/process-all"))
    ok(api.post(f"/api/datasets/{dataset_id}/process-all"))
    for language in ("pandas", "r"):
        ok(api.get(f"/api/datasets/{dataset_id}/code", params={"language": language}))
    assert len(reads) == 1
    run = api.app.state.session._full_runs[dataset_id]
    assert not any(hasattr(value, "get_df") for value in run.values())  # no data is kept

    def full():
        return ok(api.get("/api/project"))["samples"][dataset_id]["full"]

    assert full()["rows"] > SAMPLE
    step(api, dataset_id, "sort_rows", by=["Amount"])
    assert full() is None
    ok(api.post(f"/api/datasets/{dataset_id}/undo"))
    assert full()["rows"] > SAMPLE  # the same steps again
    source.write_text(source.read_text("utf-8") + "9999;Cali;90;;1\n", encoding="utf-8")
    assert full() is None
    assert ok(api.get(f"/api/datasets/{dataset_id}/source-rows"))["rows"] == ROWS + 1


def test_a_step_that_fails_on_every_row_writes_nothing(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    state = step(api, dataset_id, "derive", expressions={"double": "Code / 2"})  # numbers in the sample
    assert state["samples"][dataset_id]["full"] is None and state["issues"][dataset_id] is None
    out = tmp_path / "out"
    out.mkdir()
    (out / "kept.csv").write_text("before", encoding="utf-8")
    answer = export(api, dataset_id, out, "kept", overwrite=True)
    assert error(answer) == (409, "step_failing_full")
    details = answer.json()["detail"]["details"]
    assert details["step"] == 2 and details["dataset_id"] == dataset_id
    assert details["sample"]["full"]["issue"]["index"] == 1
    assert [path.name for path in out.iterdir()] == ["kept.csv"]
    assert (out / "kept.csv").read_text("utf-8") == "before"
    state = ok(api.get("/api/project"))
    assert state["samples"][dataset_id]["full"]["issue"]["index"] == 1
    assert state["issues"][dataset_id] is None  # the sample itself is fine
    body = ok(api.get(f"/api/datasets/{dataset_id}/code", params={"language": "pandas"}))
    assert body["sample"]["full"]["issue"] == body["issue"]
    assert body["issue"]["index"] == 1 and "double" not in body["code"] and "Amount" in body["code"]
    assert ok(export(api, dataset_id, out, "before_it", at=1))["rows"] > SAMPLE
    other, _ = import_file(api, source, 0)
    answer = api.post(f"/api/datasets/{other}/steps", json={"function": "concat", "kwargs": {"others": [dataset_id]}})
    assert error(answer) == (409, "step_failing_full")
    assert ok(api.get("/api/project"))["manifest"]["snapshots"] == []


def test_the_app_answers_while_every_row_is_processed(api, tmp_path, source, monkeypatch):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    started, go = threading.Event(), threading.Event()
    original = core_adapter.load

    def slow(*args, **kwargs):
        started.set()
        assert go.wait(20)
        return original(*args, **kwargs)

    monkeypatch.setattr(core_adapter, "load", slow)
    answers = []
    thread = threading.Thread(target=lambda: answers.append(
        api.app.state.session.process_all(dataset_id)))
    thread.start()
    try:
        assert started.wait(20)
        state = step(api, dataset_id, "filter_rows", where="Amount > 50")  # meanwhile the user goes on working
        assert thread.is_alive() and state["samples"][dataset_id]["full"] is None
    finally:
        go.set()
        thread.join(20)
    assert answers and answers[0]["samples"][dataset_id]["full"] is None  # it was the result of the earlier steps


# -- changes that depend on the position of a row --------------------------------------------------
def edit(api, dataset_id, row, value):
    return api.post(f"/api/datasets/{dataset_id}/edit-cells",
                    json={"row": row, "column": 1, "mode": "edit", "text": value})


def test_cells_are_edited_in_the_same_row_of_the_whole_dataset(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    step(api, dataset_id, "filter_rows", where="Amount > 20")
    order = orders(api, dataset_id)[5]
    state = ok(edit(api, dataset_id, 5, "Edited"))
    assert state["samples"][dataset_id]["editable"]
    path = Path(ok(export(api, dataset_id, tmp_path))["written"])
    frame = pd.read_csv(path, sep=None, engine="python")
    assert frame.loc[frame["City"] == "Edited", "Order"].tolist() == [order] and len(frame) > SAMPLE


@pytest.mark.parametrize("take, function", [("first", "sort_rows"), ("last", None), ("random", None)])
def test_cells_of_other_positions_are_not_edited(api, tmp_path, source, take, function):
    new_project(api, tmp_path)
    dataset_id, state = import_file(api, source, SAMPLE, take)
    if function:
        state = step(api, dataset_id, function, by=["Amount"])
    assert not state["samples"][dataset_id]["editable"]
    assert error(edit(api, dataset_id, 5, "Edited")) == (409, "sample_positions")
    ok(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 0}))  # "load every row"
    ok(edit(api, dataset_id, 5, "Edited"))


# -- changing the sample ---------------------------------------------------------------------------
def test_change_the_sample_of_a_dataset(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    step(api, dataset_id, "sort_rows", by=["Order"], descending=True)
    ok(api.post("/api/project/save"))
    state = ok(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 10, "take": "last"}))
    assert orders(api, dataset_id) == list(range(ROWS - 1, ROWS - 11, -1))  # the steps ran on the new rows
    assert state["dirty"] and len(dataset(state, dataset_id)["steps"]) == 1
    state = ok(api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 0}))
    assert state["samples"] == {} and "sample" not in dataset(state, dataset_id)
    assert orders(api, dataset_id) == list(range(ROWS - 1, -1, -1))


def test_a_sample_that_cannot_be_read_changes_nothing(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, SAMPLE)
    source.unlink()
    answer = api.put(f"/api/datasets/{dataset_id}/sample", json={"rows": 10, "take": "last"})
    assert error(answer) == (409, "source_missing")
    state = ok(api.get("/api/project"))
    assert dataset(state, dataset_id)["sample"] == {"rows": SAMPLE, "take": "first"}
    assert len(orders(api, dataset_id)) == SAMPLE
    assert error(api.post(f"/api/datasets/{dataset_id}/process-all")) == (409, "source_missing")


def test_a_new_branch_works_on_the_same_rows(api, tmp_path, source):
    new_project(api, tmp_path)
    dataset_id, _ = import_file(api, source, 50, "random")
    step(api, dataset_id, "filter_rows", where="Amount >= 0")
    state = ok(api.post(f"/api/datasets/{dataset_id}/branch", json={"at": 1}))
    branch = state.get("dataset_id") or state["manifest"]["ui"]["active_dataset"]
    assert branch != dataset_id and orders(api, branch) == orders(api, dataset_id)


def test_step_previews_say_they_ran_on_a_sample(api, tmp_path, source):
    new_project(api, tmp_path)
    whole, _ = import_file(api, source, 0)
    sampled, _ = import_file(api, source, SAMPLE, "last")

    def preview(dataset_id, function, **kwargs):
        body = ok(api.post(f"/api/datasets/{dataset_id}/preview-step", json={"function": function, "kwargs": kwargs}))
        return body["dataset_sample"], body["inputs_sampled"]

    assert preview(whole, "filter_rows", where="Amount > 20") == (None, False)
    assert preview(sampled, "filter_rows", where="Amount > 20") == ({"rows": SAMPLE, "take": "last"}, False)
    assert preview(whole, "concat", others=[sampled]) == (None, True)
