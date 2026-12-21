"""GUI-042-005: pickle files can run code when they are read. They are opened once, in another process, and only after
the user says they trust them; the project keeps a Parquet copy. And the engine chosen for each dataset."""

import json
import os
import pickle
import tempfile
import threading
import time
from pathlib import Path

import pandas as pd
import polars as pl
import pytest
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.pickles import OpenedPickle
from databroom_gui.services import core_adapter
from databroom_gui.services.function_runner import Cancellation, functions

FRAME = pd.DataFrame({"n": [1, 2, 3], "text": ["a", None, "c"]}, index=pd.Index(["x", "y", "z"], name="key"))
COLUMNS = ["n", "text", "key"]


class Runs:
    """A pickle that runs code when it is read, like any one can, and gives a table."""

    def __init__(self, code, frame=None):
        self.code, self.frame = code, frame

    def __reduce__(self):
        return eval, (f"[exec({self.code!r}), table][1]", {"table": self.frame})


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response):
    return response.status_code, response.json()["detail"]["code"]


@pytest.fixture(autouse=True)
def temporary(tmp_path, monkeypatch):
    """The temporary folder of the app, only for this test."""
    folder = tmp_path / "temporary"
    folder.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(folder))


def temporary_files():
    return {path.name for path in Path(tempfile.gettempdir()).glob("databroom-*")}


@pytest.fixture
def project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}))["path"])


@pytest.fixture
def opened(tmp_path):
    """Where a pickle writes the process that read it, once per time."""
    return tmp_path / "opened.txt"


@pytest.fixture
def sales(tmp_path, opened):
    path = tmp_path / "sales.pkl"
    code = f"import os\nwith open({str(opened)!r}, 'a') as log: log.write(str(os.getpid()) + ' ')"
    path.write_bytes(pickle.dumps(Runs(code, FRAME)))
    return path


def ask(api, what, path, **options):
    return api.post(f"/api/datasets/{what}", json={"path": str(path), **options})


def test_pickles_are_offered(api, project, sales):
    files = ok(api.get("/api/fs/folders", params={"path": str(sales.parent), "files": "true"}))["files"]
    assert [(file["name"], file["file_type"]) for file in files] == [("sales.pkl", "pickle")]


def test_a_pickle_is_not_read_without_trust(api, project, sales, opened):
    for what in ("import-preview", "count-rows", "import"):
        assert error(ask(api, what, sales)) == (409, "untrusted_pickle")
    assert not opened.exists() and temporary_files() == set()
    assert list((project / "datasets").iterdir()) == []


def test_a_trusted_pickle_is_opened_once_in_another_process(api, project, sales, opened):
    shown = ok(ask(api, "import-preview", sales, trusted=True))
    assert (shown["file_type"], shown["path"]) == ("pickle", str(sales.resolve()))
    assert (shown["columns"], shown["rows"][1], shown["as_text"]) == (COLUMNS, [2, None, "y"], [])
    assert ok(ask(api, "count-rows", sales, trusted=True)) == {"rows": 3, "sample_rows": None}
    state = ok(ask(api, "import", sales, trusted=True))

    readers = opened.read_text().split()
    assert len(readers) == 1 and int(readers[0]) != os.getpid()
    assert temporary_files() == set()
    dataset = state["manifest"]["datasets"][0]
    assert dataset["name"] == "sales"
    assert state["manifest"]["sources"]["sales"] == {
        "path": "datasets/sales.parquet", "storage": "copied", "file_type": "parquet", "read_options": {},
        "converted_from": str(sales.resolve())}
    assert pl.read_parquet(project / "datasets" / "sales.parquet").rows() == [(1, "a", "x"), (2, None, "y"),
                                                                              (3, "c", "z")]


def test_the_project_does_not_need_the_pickle_again(api, project, sales, opened, tmp_path):
    dataset = ok(ask(api, "import", sales, trusted=True))["manifest"]["datasets"][0]["id"]
    ok(api.post(f"/api/datasets/{dataset}/steps", json={"function": "filter_rows", "kwargs": {"where": "n > 1"}}))
    ok(api.post("/api/project/save"))
    sales.unlink()
    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers={"X-Databroom-Client": "1"}) as again:
        ok(again.post("/api/projects/open", json={"path": str(project)}))
        assert ok(again.get(f"/api/datasets/{dataset}/preview"))["total_rows"] == 2
        for language in ("broom", "pandas", "polars", "r"):
            code = ok(again.get(f"/api/datasets/{dataset}/code", params={"language": language}))["code"]
            assert "sales.parquet" in code and "sales.pkl" not in code and "read_pickle" not in code
    assert len(opened.read_text().split()) == 1


def test_a_pickle_that_changed_is_opened_again(api, project, sales, opened):
    ok(ask(api, "import-preview", sales, trusted=True))
    FRAME.head(1).to_pickle(sales)
    assert ok(ask(api, "count-rows", sales, trusted=True))["rows"] == 1
    assert ok(ask(api, "import-preview", sales, trusted=True))["shown_rows"] == 1
    assert len(opened.read_text().split()) == 1


def test_the_preview_says_which_columns_become_text(api, project, tmp_path):
    path = tmp_path / "mixed.pickle"
    pd.DataFrame({"mixed": [1, "a", None], "n": [1, 2, 3]}).to_pickle(path)
    shown = ok(ask(api, "import-preview", path, trusted=True))
    assert shown["as_text"] == ["mixed"] and [row[0] for row in shown["rows"]] == ["1", "a", None]
    dataset = ok(ask(api, "import", path, trusted=True, copy=False))["manifest"]["datasets"][0]["id"]
    assert [row[0] for row in ok(api.get(f"/api/datasets/{dataset}/preview"))["rows"]] == ["1", "a", None]


def test_a_polars_pickle_and_a_second_import(api, project, tmp_path):
    path = tmp_path / "table.pkl"
    path.write_bytes(pickle.dumps(pl.DataFrame({"d": [1, None], "l": [[1], [2, 3]]})))
    ok(ask(api, "import", path, trusted=True))
    state = ok(ask(api, "import", path, trusted=True, name="Second"))
    paths = [source["path"] for source in state["manifest"]["sources"].values()]
    assert paths == ["datasets/table.parquet", "datasets/table (2).parquet"]
    assert [dataset["name"] for dataset in state["manifest"]["datasets"]] == ["table", "Second"]


@pytest.mark.parametrize("content, message", [
    (b"not a pickle", ""),
    (pickle.dumps({"a": 1}), "does not contain a DataFrame (found dict)"),
    (pickle.dumps(Runs("raise RuntimeError('its own problem')")), "its own problem"),
    (pickle.dumps(Runs("import os; os._exit(7)")), "reading the file closed its process (exit code 7)"),
    (pickle.dumps(Runs("import sys; sys.exit(3)")), "reading the file closed its process"),
], ids=["no pickle", "no table", "error", "_exit", "sys.exit"])
def test_a_pickle_that_cannot_be_read(api, project, tmp_path, content, message):
    path = tmp_path / "bad.pkl"
    path.write_bytes(content)
    for what in ("import-preview", "import"):
        response = ask(api, what, path, trusted=True)
        assert error(response) == (422, "load_failed") and message in response.json()["detail"]["message"]
    assert list((project / "datasets").iterdir()) == [] and temporary_files() == set()
    assert ok(api.get("/api/project"))["manifest"]["sources"] == {}


def test_options_of_other_files_do_not_apply(api, project, sales, opened):
    assert error(ask(api, "import", sales, trusted=True, sep=";")) == (400, "invalid_options")
    assert error(ask(api, "import-preview", sales, trusted=True, sheet="A")) == (400, "invalid_options")
    assert not opened.exists()


@pytest.fixture
def endless(tmp_path):
    path = tmp_path / "endless.pkl"
    started = str(tmp_path / "started")
    path.write_bytes(pickle.dumps(Runs(f"import time\nopen({started!r}, 'w').close()\ntime.sleep(60)")))
    return path


def test_reading_a_pickle_has_a_time_limit(api, project, endless):
    response = api.post("/api/datasets/import-preview", json={"path": str(endless), "trusted": True},
                        headers={"X-Databroom-Function-Limit": "2"})
    assert error(response) == (409, "function_timed_out")
    assert response.json()["detail"]["details"] == {"name": "endless.pkl", "seconds": 2}
    assert functions.active() == [] and temporary_files() == set()


def test_reading_a_pickle_can_be_cancelled_and_the_project_still_answers(api, project, endless, tmp_path):
    (reading,), answers = in_background(lambda: ask(api, "import", endless, trusted=True))
    wait_for((tmp_path / "started").exists)
    (run,) = ok(api.get("/api/custom/runs"))
    assert (run["name"], run["kind"]) == ("endless.pkl", "pickle")
    assert ok(api.get("/api/project"))["manifest"]["datasets"] == []  # it does not wait for the file
    ok(api.post("/api/custom/cancel", json={"run_id": run["id"]}))
    reading.join(timeout=20)
    assert error(answers[0]) == (409, "function_cancelled")


def in_background(what, count=1):
    """Threads that run ``what`` and the list of what they return."""
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(what()), daemon=True) for _ in range(count)]
    for thread in threads:
        thread.start()
    return threads, answers


def wait_for(condition, seconds=20):
    deadline = time.monotonic() + seconds
    while not condition():
        assert time.monotonic() < deadline, "it did not happen in time"
        time.sleep(0.05)


@pytest.mark.parametrize("leave", ["import", "close"])
def test_the_table_is_not_taken_from_a_preview_still_reading_it(api, project, sales, monkeypatch, leave):
    """The preview, the row count and the import share the pickle's table. An import that ends first (or the project
    closing) must not delete it under a preview still reading it: it is deleted when that one ends. Found by the
    end-to-end tests (1.0): the dialog had closed, so nobody saw the failed preview."""
    held, release = threading.Event(), threading.Event()
    preview_file = core_adapter.preview_file

    def held_preview(*args, **kwargs):
        held.set()
        assert release.wait(20)
        return preview_file(*args, **kwargs)

    ok(ask(api, "count-rows", sales, trusted=True))
    monkeypatch.setattr(core_adapter, "preview_file", held_preview)
    (preview,), answers = in_background(lambda: ask(api, "import-preview", sales, trusted=True))
    try:
        assert held.wait(20)
        if leave == "import":
            ok(ask(api, "import", sales, trusted=True))
            assert pl.read_parquet(project / "datasets" / "sales.parquet").height == 3
        else:
            ok(api.post("/api/project/close", json={}))
        assert len(temporary_files()) == 1  # still read
    finally:
        release.set()
        preview.join(timeout=20)
    assert ok(answers[0])["rows"][1] == [2, None, "y"]
    assert temporary_files() == set()


def test_who_waits_for_a_pickle_shares_its_cancellation(api, project, endless, tmp_path):
    """The preview and the row count ask together: the count must not open again what the user cancelled."""
    started = tmp_path / "started"
    first, answers = in_background(lambda: ask(api, "import-preview", endless, trusted=True))
    wait_for(started.exists)
    second, others = in_background(lambda: ask(api, "count-rows", endless, trusted=True))
    time.sleep(0.5)
    started.unlink()
    functions.cancel()
    for thread in (*first, *second):
        thread.join(timeout=20)
    assert [error(answer) for answer in answers + others] == [(409, "function_cancelled")] * 2
    assert not started.exists()
    again, answers = in_background(lambda: ask(api, "import-preview", endless, trusted=True))  # asked later: it opens
    wait_for(started.exists)
    functions.cancel()
    again[0].join(timeout=20)


def test_who_waits_for_a_pickle_opens_it_when_the_first_request_leaves(api, endless, tmp_path):
    started, pickle_file = tmp_path / "started", OpenedPickle()
    left = Cancellation()

    def table(cancellation=None):
        try:
            return pickle_file.table(endless, True, cancellation)
        except ProjectError as exc:
            return exc.code

    first, answers = in_background(lambda: table(left))
    wait_for(started.exists)
    second, others = in_background(table)
    time.sleep(0.5)
    started.unlink()
    functions.give_up(left)  # the dialog asks again with the same file
    wait_for(started.exists)
    assert answers == ["function_cancelled"] and others == []
    functions.cancel()
    second[0].join(timeout=20)
    assert others == ["function_cancelled"]


def test_a_pickle_is_not_added_to_another_project(api, project, tmp_path, opened):
    path = tmp_path / "slow.pkl"
    path.write_bytes(pickle.dumps(Runs(f"import time\nopen({str(opened)!r}, 'w').close()\ntime.sleep(1.5)", FRAME)))
    (reading,), answers = in_background(lambda: ask(api, "import", path, trusted=True))
    wait_for(opened.exists)
    other = Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Other"}))["path"])
    reading.join(timeout=20)
    assert error(answers[0]) == (409, "no_project")
    assert [list((folder / "datasets").iterdir()) for folder in (project, other)] == [[], []]


@pytest.mark.parametrize("leave", ["close", "exit"])
def test_the_converted_file_is_deleted_when_it_is_not_imported(sales, tmp_path, leave):
    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers={"X-Databroom-Client": "1"}) as other:
        ok(other.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Other"}))
        ok(ask(other, "import-preview", sales, trusted=True))
        assert len(temporary_files()) == 1
        if leave == "close":
            ok(other.post("/api/project/close", json={}))
            assert temporary_files() == set()
    assert temporary_files() == set()


@pytest.mark.parametrize("source", [
    {"file_type": "pickle", "read_options": {}},
    {"file_type": "pickle", "read_options": {"trust_pickle": True}},
    {"file_type": None, "read_options": {"trust_pickle": True}},
    {"file_type": "auto", "read_options": {"trust_pickle": True}},
    {"file_type": "Pickle", "read_options": {"trust_pickle": True}},
    {"file_type": "pkl", "read_options": {"trust_pickle": True}},
])
def test_a_project_cannot_make_the_app_read_a_pickle(api, project, sales, opened, tmp_path, source):
    (tmp_path / "data.csv").write_text("n\n1\n", encoding="utf-8")
    dataset = ok(ask(api, "import", tmp_path / "data.csv"))["manifest"]["datasets"][0]["id"]
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    file = next(project.glob("*.json"))
    manifest = json.loads(file.read_text(encoding="utf-8"))
    manifest["sources"]["data"] = {"path": str(sales), "storage": "linked", **source}
    file.write_text(json.dumps(manifest), encoding="utf-8")
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert api.get(f"/api/datasets/{dataset}/preview").status_code >= 400
    assert api.get(f"/api/datasets/{dataset}/source-rows").status_code >= 400 or not opened.exists()
    assert not opened.exists()


# -- the engine ------------------------------------------------------------------------------------

@pytest.fixture
def numbers(tmp_path):
    path = tmp_path / "numbers.csv"
    path.write_text("n,t\n" + "".join(f"{i},a{i}\n" for i in range(10)), encoding="utf-8")
    return path


def shown_engine(api, dataset, **params):
    return ok(api.get(f"/api/datasets/{dataset}/preview", params=params))["engine"]


def test_each_dataset_keeps_the_engine_chosen_when_importing(api, project, numbers, tmp_path):
    states = [ok(ask(api, "import", numbers, name=name, **options)) for name, options in (
        ("any", {}), ("auto", {"engine": "auto"}), ("pandas", {"engine": "pandas"}), ("polars", {"engine": "polars"}))]
    datasets = {dataset["name"]: dataset for dataset in states[-1]["manifest"]["datasets"]}
    assert {name: dataset.get("engine") for name, dataset in datasets.items()} == {
        "any": None, "auto": None, "pandas": "pandas", "polars": "polars"}
    expected = {"any": "pandas", "auto": "pandas", "pandas": "pandas", "polars": "polars"}
    assert {name: shown_engine(api, dataset["id"]) for name, dataset in datasets.items()} == expected

    chosen = datasets["polars"]["id"]
    ok(api.post(f"/api/datasets/{chosen}/steps", json={"function": "filter_rows", "kwargs": {"where": "n > 3"}}))
    ok(api.post(f"/api/datasets/{chosen}/steps", json={"function": "sort_rows", "kwargs": {"by": ["n"]}}))
    branch = ok(api.post(f"/api/datasets/{chosen}/branch", json={"at": 1}))
    copy = next(item for item in branch["manifest"]["datasets"] if item["id"] == branch["dataset_id"])
    assert copy["engine"] == "polars" and shown_engine(api, copy["id"]) == "polars"
    ok(api.post("/api/project/save"))
    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers={"X-Databroom-Client": "1"}) as again:
        ok(again.post("/api/projects/open", json={"path": str(project)}))
        assert {name: shown_engine(again, dataset["id"]) for name, dataset in datasets.items()} == expected
        assert shown_engine(again, chosen, at=0) == shown_engine(again, copy["id"]) == "polars"


def test_the_engine_of_a_sample_is_also_the_one_of_all_its_rows(api, project, numbers, tmp_path):
    dataset = ok(ask(api, "import", numbers, engine="polars",
                     sample={"rows": 4, "take": "last"}))["manifest"]["datasets"][0]["id"]
    ok(api.post(f"/api/datasets/{dataset}/steps", json={"function": "filter_rows", "kwargs": {"where": "n > 1"}}))
    ok(api.put(f"/api/datasets/{dataset}/sample", json={"rows": 5}))
    assert shown_engine(api, dataset) == "polars"
    session = api.app.state.session
    entry = session.manifest["datasets"][0]
    assert session._full_inputs(entry, entry["steps"])["engine"] == "polars"
    assert ok(api.post(f"/api/datasets/{dataset}/process-all"))["samples"][dataset]["full"]["rows"] == 8


def test_automatic_can_be_chosen_in_a_project_with_another_engine(api, project, numbers):
    api.app.state.session.manifest["settings"]["engine"] = "polars"
    first = ok(ask(api, "import", numbers))["manifest"]["datasets"][0]
    second = ok(ask(api, "import", numbers, engine="auto"))["manifest"]["datasets"][1]
    assert "engine" not in first and shown_engine(api, first["id"]) == "polars"
    assert second["engine"] == "auto" and shown_engine(api, second["id"]) == "pandas"


def test_unknown_engines_are_refused(api, project, numbers):
    assert ask(api, "import", numbers, engine="spark").status_code == 422


def test_a_pickle_with_an_engine(api, project, sales):
    dataset = ok(ask(api, "import", sales, trusted=True, engine="polars"))["manifest"]["datasets"][0]
    assert dataset["engine"] == "polars" and shown_engine(api, dataset["id"]) == "polars"
