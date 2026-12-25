"""The code of a project's workflows: the script that gives the same as a run, with the names people see, its order, the
notebook, and what stops it from being written."""

import contextlib
import io
import json
import threading
import time
from pathlib import Path

import pandas as pd
import pytest
from databroom.workflow import trace

from databroom_gui.projects import workflow_runs
from databroom_gui.services import tasks as task_service
from tests.test_workflow_loops import BY_CLIENT, body, each, looping  # noqa: F401 (fixtures)
from tests.test_workflow_runs import (  # noqa: F401 (fixtures)
    TASK, build, data_dir, datasets, edge, failed, get, node, ok, out_dir, put, run, runs, totals, totals_of)
from tests.test_workflow_snapshots import changed, freeze, project_folder

PYTHON = ("broom", "pandas", "polars")
DOUBLE = ("import pandas as pd\n\n\ndef double(df: pd.DataFrame):\n"
          "    return df.assign(balance=df['balance'] * 2)\n")


def code(api, workflow, language="pandas", headers=None, **asked):
    return api.post(f"/api/workflows/{workflow['id']}/code", headers=headers or {},
                    json={"revision": workflow["revision"], "language": language, **asked})


def notebook(api, workflow, language="pandas", name="totals", **asked):
    return api.post(f"/api/workflows/{workflow['id']}/notebook",
                    json={"revision": workflow["revision"], "language": language, "name": name, **asked})


def order(api, document, **asked):
    return api.post("/api/workflows/order", json={"document": document, **asked})


def preferring(document, mode, *nodes):
    return {**document, "export_preferences": {"order_mode": mode, "preferred_order": list(nodes)}}


def executed(text):
    """The variables a script ends with."""
    space = {"__name__": "script"}
    with contextlib.redirect_stdout(io.StringIO()):
        exec(compile(text, "script.py", "exec"), space)
    return space


def given(made, node_id, port="result"):
    """What a node gives in the script."""
    return executed(made["code"])[made["variables"][node_id][port]]


def records(table):
    table = table.to_pandas() if hasattr(table, "to_pandas") else table
    return sorted(table.astype(object).where(table.notna(), None).values.tolist())


# -- the script ------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("language", PYTHON)
def test_the_script_gives_the_same_as_the_run(api, totals, language):  # noqa: F811
    made = ok(code(api, totals, language))
    assert (made["workflow"], made["revision"], made["language"]) == (totals["id"], totals["revision"], language)
    assert made["extension"] == ".py" and made["problems"] == [] and made["order"]["mode"] == "automatic"
    assert records(executed(made["code"])["totals"]) == totals_of(api, totals, ok(run(api, totals)))


def test_the_script_calls_each_node_as_people_do(api, totals, datasets):  # noqa: F811
    renamed = changed(api, totals, "by_segment", label="Balance by segment")
    made = ok(code(api, renamed))
    assert made["names"] == {"s_loans": "loans", "s_clients": "clients", "joined": "join",
                             "by_segment": "Balance by segment", "out": "totals"}
    assert [name for ports in made["variables"].values() for name in ports.values()] == [
        "clients", "loans_2", "join_2", "balance_by_segment", "totals"]  # there is a function "join", and the file
    assert "loans" in executed(made["code"])  # of the loans before its history
    assert datasets["loans"] not in made["code"]


def test_every_kind_of_node_has_a_name(api, datasets):  # noqa: F811
    nodes = [node("s_1", "source", source="loans"), node("s_2", "source", source=datasets["loans"]),
             node("n_1", "value", measure="max", column="balance", type="float"),
             node("n_2", "if", condition="high > 100"), node("n_3", "select"),
             node("n_4", "output", name="All"),
             {**node("n_5", "operation", operation="drop_duplicates"), "label": "  "}]
    nodes[3]["bindings"] = {"high": {"node": "n_1"}}
    edges = [edge("s_1", "n_1"), edge("s_1", "n_2"), edge("s_2", "n_5")]
    for place, port in enumerate(("true", "false")):
        edges.append({"id": f"b_{port}", "from": {"node": "n_2", "port": port},
                      "to": {"node": "n_3", "port": "inputs"}, "order": place})
    edges.append(edge("n_3", "n_4"))
    document = build(api, nodes, edges)
    made = ok(code(api, document))
    assert made["names"] == {"s_1": "loans", "s_2": "loans 2", "n_1": "max balance", "n_2": "condition",
                             "n_3": "chosen", "n_4": "All", "n_5": "drop_duplicates"}
    assert "n_1" not in made["code"] and len(given(made, "n_4", "input")) == 2


def test_what_is_inside_a_loop_has_its_lines(api, each):  # noqa: F811
    made = ok(code(api, each))
    inside = {span["node"]: span for span in made["spans"] if span["inside"] == "each"}
    assert set(inside) == {"tag", "o"}
    lines = made["code"].split("\n")
    assert lines[inside["tag"]["first"] - 1].strip() == "# derive"
    assert len(given(made, "out", "input")) == 3


def test_a_part_has_all_it_needs(api, totals):  # noqa: F811
    until = ok(code(api, totals, scope="until", targets=["joined"]))
    assert until["order"]["nodes"] == ["s_clients", "s_loans", "joined"] and len(given(until, "joined")) == 2
    both = ok(code(api, totals, scope="selection", targets=["s_loans", "s_clients"]))
    assert sorted(both["order"]["nodes"]) == ["s_clients", "s_loans"]
    after = ok(code(api, totals, scope="branch", targets=["by_segment"]))
    assert after["order"]["nodes"][-1] == "out"
    assert failed(code(api, totals, scope="until", targets=["gone"]))[0] == 422


def test_the_general_engine_is_that_of_a_project_that_sets_none(api, totals):  # noqa: F811
    assert "polars" in ok(code(api, totals, "broom", engine="polars"))["code"]
    ok(api.patch("/api/project", json={"engine": "pandas"}))
    assert "polars" not in ok(code(api, totals, "broom", engine="polars"))["code"]


def test_a_frozen_node_is_read_from_the_project(api, totals):  # noqa: F811
    frozen = freeze(api, totals, "joined")
    made = ok(code(api, frozen))
    note = next(item for item in made["notes"] if item["code"] == "frozen")
    assert note["values"] == {"node": "joined"} and "'join'" in note["text"]
    assert "s_loans" not in made["order"]["nodes"]
    assert records(executed(made["code"])["totals"]) == [["Commercial", 200], ["Retail", 300]]


def test_what_a_language_cannot_do_is_said_with_its_node(api, each):  # noqa: F811
    made = ok(code(api, each, "tsql"))
    assert made["extension"] == ".sql" and "THROW" in made["code"]
    [problem] = [item for item in made["problems"] if item["node"] == "each"]
    assert problem["inside"] is None and problem["code"] == "loop" and "loop" in problem["reason"]


def test_nothing_is_changed_by_asking(api, totals):  # noqa: F811
    ok(code(api, totals))
    ok(order(api, totals["document"]))
    assert get(api, totals["id"])["revision"] == totals["revision"] and runs(api, totals) == []


# -- what stops it ---------------------------------------------------------------------------------------------

def test_what_cannot_be_asked(api, totals):  # noqa: F811
    assert failed(code(api, totals, "cobol")) == (400, "invalid_language")
    assert failed(code(api, {**totals, "revision": "old"})) == (409, "revision_conflict")
    assert failed(code(api, {**totals, "id": "wf_gone"}))[0] == 404
    broken = changed(api, totals, "by_segment", config={"operation": "aggregate", "kwargs": {}})
    status, wrong = failed(code(api, broken))
    assert status == 422 and wrong.startswith("workflow_")
    assert code(api, broken).json()["detail"]["details"]["node_id"] == "by_segment"
    assert ok(code(api, broken, scope="until", targets=["joined"]))["code"]  # the rest is right


def test_a_file_that_is_not_there(api, totals, data_dir):  # noqa: F811
    (data_dir / "loans.csv").unlink()
    assert failed(code(api, totals)) == (409, "source_missing")
    assert "loans.csv" in ok(code(api, totals, "broom"))["code"]  # it does not look at the data


def test_code_that_is_not_trusted_is_not_run(api, totals, datasets, each, monkeypatch):  # noqa: F811
    ok(api.post("/api/custom", json={"source": DOUBLE}))
    ok(api.post(f"/api/datasets/{datasets['loans']}/steps",
                json={"function": "custom_function", "kwargs": {"name": "double", "params": {}}}))
    inner = node("own", "custom", operation="custom_function", kwargs={"name": "double", "source": DOUBLE,
                                                                       "params": {}})
    looped = looping(api, datasets, body(inner, node("o", "output", name="Twice")), over=BY_CLIENT, variable="client")
    with monkeypatch.context() as context:
        context.setattr("databroom_gui.projects.trust.is_function_trusted", lambda digest: False)
        for workflow in (totals, looped):  # in the history of a dataset, and inside a loop
            answer = code(api, workflow)
            assert failed(answer) == (409, "untrusted_code")
            assert [item["name"] for item in answer.json()["detail"]["details"]["functions"]] == ["double"]
            assert "def double" in ok(code(api, workflow, "broom"))["code"]  # writing it runs nothing
        assert ok(code(api, totals, scope="until", targets=["s_clients"]))["problems"] == []
        assert ok(code(api, each))["problems"] == []
    assert records(executed(ok(code(api, totals))["code"])["totals"]) == [["Commercial", 400], ["Retail", 600]]


def test_what_nobody_asked_for_does_not_read_large_files(api, totals, monkeypatch):  # noqa: F811
    monkeypatch.setattr(workflow_runs, "AUTOMATIC_FULL_BYTES", 10)
    assert failed(code(api, totals, automatic=True)) == (409, "automatic_limit")
    assert ok(code(api, totals, "broom", automatic=True))["code"] and ok(code(api, totals))["code"]


def test_it_is_a_task_that_can_be_cancelled(api, totals, monkeypatch):  # noqa: F811
    monkeypatch.setattr(task_service, "QUICK_SECONDS", 0.2)
    entered, release = threading.Event(), threading.Event()
    original = trace.load_source

    def held(*args, **kwargs):
        entered.set()
        assert release.wait(10)
        return original(*args, **kwargs)

    monkeypatch.setattr(trace, "load_source", held)
    response = code(api, totals, headers=TASK)
    assert response.status_code == 202 and entered.wait(10)
    task = response.json()["task"]
    assert (task["kind"], task["name"]) == ("code", "Totals")
    ok(api.get("/api/project"))  # the app keeps working meanwhile
    ok(api.post(f"/api/tasks/{task['id']}/cancel"))
    release.set()
    deadline = time.time() + 10
    while ok(api.get(f"/api/tasks/{task['id']}"))["status"] in ("running", "cancelling"):
        assert time.time() < deadline
        time.sleep(0.05)
    ended = ok(api.get(f"/api/tasks/{task['id']}"))
    assert ended["status"] == "cancelled" and ended["error"]["detail"]["code"] == "task_cancelled"


# -- the order -------------------------------------------------------------------------------------------------

def test_the_order_of_a_document_that_is_not_saved(api, totals):  # noqa: F811
    document = totals["document"]
    found = ok(order(api, document))
    assert found["nodes"] == ["s_clients", "s_loans", "joined", "by_segment", "out"]
    assert found["choices"] == {"s_clients": ["s_loans"]} and found["needs"]["joined"] == ["s_clients", "s_loans"]
    other = preferring(document, "assisted", "s_loans")
    assert ok(order(api, other))["nodes"][:2] == ["s_loans", "s_clients"]
    assert ok(order(api, other, scope="until", targets=["s_loans"]))["nodes"] == ["s_loans"]
    old = ok(order(api, preferring(document, "manual", "gone", "joined", "s_loans", "s_clients", "by_segment")))
    assert (old["removed"], old["added"], old["moved"], old["changed"]) == (["gone"], ["out"], ["joined"], True)
    assert failed(order(api, preferring(document, "by hand"))) == (422, "workflow_invalid_order")


def test_a_graph_that_is_not_finished_has_an_order(api, datasets):  # noqa: F811
    nodes = [node("s_1", "source"), node("n_1", "operation"), node("n_2", "for_each"), node("n_3", "if"),
             node("n_4", "select"), node("n_5", "output")]
    document = build(api, [], [])["document"]
    document["definition"] = {**document["definition"], "nodes": nodes, "edges": [edge("s_1", "n_1")]}
    found = ok(order(api, document))
    assert sorted(found["nodes"]) == ["n_1", "n_2", "n_3", "n_4", "n_5", "s_1"] and found["needs"] == {"n_1": ["s_1"]}


def test_the_script_has_the_order_that_was_chosen(api, totals):  # noqa: F811
    chosen = ["s_loans", "s_clients", "joined", "by_segment", "out"]
    ordered = put(api, totals, preferring(totals["document"], "manual", *chosen))
    made = ok(code(api, ordered))
    assert made["order"]["nodes"] == chosen == [span["node"] for span in made["spans"]]
    result = ok(run(api, ordered))
    assert records(executed(made["code"])["totals"]) == totals_of(api, ordered, result)
    assert ok(api.post(f"/api/workflows/{ordered['id']}/undo", json={"revision": ordered["revision"]}))


# -- files -----------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("language,kernel", [("broom", "python3"), ("pandas", "python3"), ("r", "ir")])
def test_the_notebook_is_a_file_of_the_project(api, totals, out_dir, language, kernel):  # noqa: F811
    written = Path(ok(notebook(api, totals, language))["written"])
    assert written == project_folder(api) / "scripts" / "totals.ipynb"
    found = json.loads(written.read_text(encoding="utf-8"))
    assert found["metadata"]["kernelspec"]["name"] == kernel
    headings = ["".join(cell["source"]) for cell in found["cells"] if cell["cell_type"] == "markdown"]
    assert headings[0].startswith("# Totals\n") and "## `loans`: source" in headings
    assert ok(api.get("/api/project"))["manifest"]["scripts"] == []
    assert failed(notebook(api, totals, language)) == (409, "file_exists")
    ok(notebook(api, totals, language, overwrite=True))
    outside = ok(notebook(api, totals, language, folder=str(out_dir), scope="until", targets=["joined"]))
    text = Path(outside["written"]).read_text(encoding="utf-8")
    assert Path(outside["written"]).parent == out_dir and "`join`" in text and "aggregate" not in text


def test_sql_server_has_no_notebook(api, totals):  # noqa: F811
    assert failed(notebook(api, totals, "tsql")) == (400, "notebook_unavailable")
    assert failed(notebook(api, totals, "cobol")) == (400, "invalid_language")


def test_the_script_is_saved_as_any_other(api, totals):  # noqa: F811
    made = ok(code(api, totals, "polars"))
    state = ok(api.post("/api/scripts", json={"name": "Totals", "language": "polars", "code": made["code"]}))
    [entry] = state["manifest"]["scripts"]
    assert (entry["path"], entry["dataset"], entry["language"]) == ("scripts/Totals.py", None, "polars")
    assert pd.api.types.is_list_like(executed(Path(state["written"]).read_text(encoding="utf-8"))["totals"])
