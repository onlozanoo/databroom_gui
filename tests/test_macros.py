"""GUI-042-004: macros. Several steps saved as one operation, with the fields the user chose; they have no code, so they
work in any project without asking, and the steps that use one keep their version until they are updated."""

import json
from pathlib import Path

import pytest

from databroom_gui.projects import operations
from databroom_gui.services import core_adapter

RENAME = {"function": "rename_columns", "kwargs": {"mapping": {"city": "town"}}}
FILTER = {"function": "filter_rows", "kwargs": {"where": "n > 1"}}
SORT = {"function": "sort_rows", "kwargs": {"by": ["n"], "descending": True}}
DROP = {"function": "drop_columns", "kwargs": {"columns": ["town"]}}


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def error(response, code, status=409):
    assert response.status_code == status, response.text
    detail = response.json()["detail"]
    assert detail["code"] == code, detail
    return detail


@pytest.fixture
def project(api, tmp_path):
    return Path(ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Macros"}))["path"])


def load(api, tmp_path, name, text):
    (tmp_path / name).write_text(text, encoding="utf-8")
    return ok(api.post("/api/datasets/import", json={"path": str(tmp_path / name)}))["manifest"]["ui"]["active_dataset"]


@pytest.fixture
def data(api, project, tmp_path):
    return load(api, tmp_path, "data.csv", "n,city\n1,a\n2,b\n3,c\n")


def add(api, data, *steps):
    for step in steps:
        state = ok(api.post(f"/api/datasets/{data}/steps", json=step))
    return state


def steps_of(state, data):
    return next(item for item in state["manifest"]["datasets"] if item["id"] == data)["steps"]


def rows(api, data):
    return ok(api.get(f"/api/datasets/{data}/rows"))["rows"]


def draft(api, data, steps=None):
    return ok(api.post("/api/custom/macros/draft", json={"dataset_id": data, "step_ids": steps}))


def field(given, param, step=None):
    return next(item for item in given["fields"]
                for target in item["targets"] if target["param"] == param and step in (None, target["step"]))


def save(api, given, title="Clean up", **body):
    keys = ("name", "label", "ask", "value", "targets")
    fields = [{key: item[key] for key in keys} for item in given["fields"]]
    return api.post("/api/custom/macros", json={"title": title, "steps": given["steps"], "fields": fields, **body})


def use(name="clean_up", **params):
    return {"function": "macro", "kwargs": {"name": name, "params": params}}


@pytest.fixture
def made(api, data):
    """A macro made of three steps, which asks for the column ``n``."""
    add(api, data, FILTER, SORT)
    return ok(save(api, draft(api, data)))


# -- making one --------------------------------------------------------------------------------------

def test_a_draft_asks_for_the_columns_and_fixes_the_rest(api, data):
    add(api, data, RENAME, FILTER, SORT, DROP)
    given = draft(api, data)
    assert len(given["step_ids"]) == 4 and given["columns"] == ["n", "city"] and given["problems"] == {}
    by = field(given, "by")
    assert by["ask"] and by["value"] == ["n"] and by["param"]["required"]
    # "town" does not exist before the macro: its first step makes it
    assert not field(given, "columns")["ask"]
    assert not field(given, "where")["ask"] and field(given, "where")["value"] == "n > 1"
    order = field(given, "descending")
    assert order["value"] is True and not order["param"]["required"] and order["param"]["default"] is False
    # every parameter is in one field, in the order of the steps
    targets = [(target["step"], target["param"]) for item in given["fields"] for target in item["targets"]]
    assert len(targets) == len(set(targets)) and [item["targets"][0]["step"] for item in given["fields"]] == sorted(
        item["targets"][0]["step"] for item in given["fields"])


def test_the_steps_a_macro_cannot_have_say_why(api, project, data, tmp_path):
    other = load(api, tmp_path, "other.csv", "city,zone\na,1\n")
    source = "import pandas as pd\n\n\ndef same(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    ok(api.post("/api/custom", json={"source": source}))
    add(api, data, SORT, {"function": "join", "kwargs": {"other": other, "on": ["city"]}},
        {"function": "custom_function", "kwargs": {"name": "same", "params": {}}})
    state = ok(api.post(f"/api/datasets/{data}/edit-cells", json={"row": 0, "column": 0, "mode": "edit", "text": "9"}))
    ids = [step["id"] for step in steps_of(state, data)]
    given = draft(api, data)
    assert given["problems"] == {ids[1]: "datasets", ids[2]: "own", ids[3]: "cells"}
    assert given["step_ids"] == ids[:1]
    # asked by name they are not taken either, and Core refuses them
    assert draft(api, data, ids)["step_ids"] == ids[:1]
    detail = error(api.post("/api/custom/macros", json={"title": "x", "fields": [], "steps": [
        {"function": "custom_function", "kwargs": {"name": "same", "source": source, "params": {}}}]}),
                   "invalid_macro", 422)
    assert "own operation" in detail["message"]


def test_a_macro_is_one_step_and_works_on_other_data(api, project, data, made, tmp_path):
    assert made["name"] == "clean_up" and Path(made["written"]) == project / "operations" / "clean_up.json"
    item = made["project"][0]
    assert item["type"] == "macro" and item["trusted"] and item["title"] == "Clean up"
    assert [param["name"] for param in item["params"]] == ["by"] and item["example"] == {"by": ["n"]}
    assert [step["function"] for step in item["steps"]] == ["filter_rows", "sort_rows"]

    other = load(api, tmp_path, "other.csv", "n,total\n1,10\n2,5\n3,7\n")
    detail = error(api.post(f"/api/datasets/{other}/steps", json=use()), "operation_failed", 422)
    assert "by" in detail["message"]
    preview = ok(api.post(f"/api/datasets/{other}/preview-step", json=use(by=["total"])))
    assert preview["rows"] == [[3, 7], [2, 5]]
    state = add(api, other, use(by=["total"]))
    step, = steps_of(state, other)
    assert step["kwargs"]["params"] == {"by": ["total"]} and step["kwargs"]["definition"]["title"] == "Clean up"
    assert rows(api, other) == [[3, 7], [2, 5]]
    own = ok(api.get("/api/custom"))["steps"][step["id"]]
    assert own["type"] == "macro" and own["title"] == "Clean up" and own["trusted"] and not own["outdated"]
    ok(api.post(f"/api/datasets/{other}/undo"))
    assert rows(api, other) == [[1, 10], [2, 5], [3, 7]]


def test_values_given_while_making_it(api, data):
    add(api, data, FILTER, SORT)
    given = draft(api, data)
    field(given, "where").update(ask=True, label="Rows to keep", value="n > 2")  # asked, with another first value
    field(given, "by").update(ask=False, value=["city"])                         # a column that does not change
    field(given, "descending").update(value=None)                                # back to what the operation does
    ok(save(api, given, description="Mine"))
    item = ok(api.get("/api/custom"))["project"][0]
    param, = item["params"]
    assert (param["ui"]["label"], param["required"], param["default"]) == ("Rows to keep", False, "n > 2")
    assert item["description"] == "Mine"
    assert item["definition"]["steps"] == [{"function": "filter_rows", "kwargs": {"where": "n > 2"}},
                                           {"function": "sort_rows", "kwargs": {"by": ["city"]}}]
    field(given, "by").update(value=None, label="Order")
    assert error(save(api, given, title="Other"), "missing_values", 422)["details"] == {"fields": ["Order"]}
    error(save(api, given, title="  "), "invalid_name", 422)


def test_an_optional_column_can_be_left_empty(api, data):
    add(api, data, {"function": "drop_duplicates", "kwargs": {"subset": ["n"]}})
    ok(save(api, draft(api, data)))
    param, = ok(api.get("/api/custom"))["project"][0]["params"]
    assert param["kind"] == "columns" and not param["required"] and param["default"] is None


@pytest.mark.parametrize("title, name", [("Limpiar año 2026", "limpiar_ano_2026"), ("2 pasos", "macro_2_pasos"),
                                         ("Aux", "macro_aux"), ("清洗", "macro"), ("a" * 90, "a" * 60)])
def test_the_name_comes_from_the_title(title, name):
    assert operations.macro_name(title) == name
    assert core_adapter.read_macro({"name": name, "steps": [FILTER]})["name"] == name


# -- files, library and versions ----------------------------------------------------------------------

def test_names_are_not_shared_with_the_functions(api, data, made):
    source = "import pandas as pd\n\n\ndef clean_up(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    detail = error(api.post("/api/custom", json={"source": source, "overwrite": True}), "name_taken")
    assert detail["details"]["type"] == "macro"
    given = draft(api, data)
    ok(save(api, given))  # the same content
    field(given, "by").update(ask=False)
    error(save(api, given), "file_exists")
    assert ok(save(api, given, overwrite=True))["project"][0]["params"] == []


def test_the_library_gives_a_macro_to_another_project(api, data, made, tmp_path):
    lists = ok(api.post("/api/custom/operations/clean_up/copy", json={"to": "library", "type": "macro"}))
    assert lists["project"][0]["library"] == "same" and lists["library"][0]["type"] == "macro"
    ok(api.post("/api/project/save"))
    ok(api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Second"}))
    other = load(api, tmp_path, "other.csv", "n,total\n1,10\n2,5\n3,7\n")
    assert ok(api.get("/api/custom"))["project"] == []
    state = add(api, other, use(by=["total"]))
    assert [(entry["name"], entry["kind"], entry["path"]) for entry in state["manifest"]["operations"]] == [
        ("clean_up", "macro", "operations/clean_up.json")]
    ok(api.request("DELETE", "/api/custom/library/clean_up?type=macro"))
    assert ok(api.get("/api/custom"))["library"] == []
    assert rows(api, other) == [[3, 7], [2, 5]]


def test_editing_one_keeps_the_steps_until_they_are_updated(api, data, made, tmp_path):
    other = load(api, tmp_path, "other.csv", "n,total\n1,10\n2,5\n3,7\n")
    step, = steps_of(add(api, other, use(by=["total"])), other)
    item = ok(api.get("/api/custom"))["project"][0]
    given = ok(api.post("/api/custom/macros/draft", json={"definition": item["definition"]}))
    assert [entry["name"] for entry in given["fields"] if entry["ask"]] == ["by"]
    assert field(given, "by")["label"] == "by" and field(given, "by")["value"] == ["n"]
    field(given, "by").update(label="Order by")
    field(given, "where").update(value="n > 2")
    body = {"title": "Clean and sort", "name": "clean_up"}
    error(save(api, given, base_sha256="another version", **body), "file_exists")
    changed = ok(save(api, given, base_sha256=item["sha256"], **body))
    assert changed["name"] == "clean_up" and changed["project"][0]["title"] == "Clean and sort"
    assert changed["steps"][step["id"]]["outdated"] and changed["steps"][step["id"]]["title"] == "Clean up"
    assert rows(api, other) == [[3, 7], [2, 5]]

    target = {"steps": [{"dataset_id": other, "step_id": step["id"]}]}
    state = ok(api.post("/api/custom/operations/clean_up/update-steps", json=target))
    assert state["updated"] == [step["id"]] and state["failed"] == []
    assert rows(api, other) == [[3, 7]]
    assert steps_of(state, other)[0]["kwargs"]["params"] == {"by": ["total"]}
    ok(api.post(f"/api/datasets/{other}/undo"))
    assert rows(api, other) == [[3, 7], [2, 5]]


def test_what_was_fixed_and_is_now_asked_keeps_its_value(api, data):
    add(api, data, FILTER, SORT)
    given = draft(api, data)
    field(given, "by")["ask"] = False
    item = ok(save(api, given))["project"][0]
    ok(api.post(f"/api/datasets/{data}/undo"))
    ok(api.post(f"/api/datasets/{data}/undo"))
    step, = steps_of(add(api, data, use()), data)
    field(given, "by")["ask"] = True
    ok(save(api, given, name="clean_up", base_sha256=item["sha256"]))
    state = ok(api.post("/api/custom/operations/clean_up/update-steps",
                        json={"steps": [{"dataset_id": data, "step_id": step["id"]}]}))
    assert state["failed"] == [] and steps_of(state, data)[0]["kwargs"]["params"] == {"by": ["n"]}


def test_the_form_of_a_step_is_the_one_of_its_version(api, data, made):
    definition = made["project"][0]["definition"]
    read = ok(api.post("/api/custom/macros/read", json={"definition": definition}))
    assert read["error"] is None and read["operation"]["sha256"] == made["project"][0]["sha256"]
    read = ok(api.post("/api/custom/macros/read", json={"definition": {"name": "x", "steps": []}}))
    assert read["operation"] is None and "no steps" in read["error"]["message"]


def test_files_that_are_not_macros(api, project, data, made, tmp_path):
    for name, text in (("a.json", "{"), ("b.json", "[]"), ("c.json", '{"format": "databroom-pipeline", "steps": []}'),
                       ("d.json", json.dumps({"name": "d", "steps": [FILTER], "version": 99}))):
        (tmp_path / name).write_text(text, encoding="utf-8")
        error(api.post("/api/custom/import", json={"path": str(tmp_path / name)}), "invalid_macro", 422)
    listed = ok(api.get("/api/fs/folders",
                        params={"path": str(project / "operations"), "files": True, "kind": "function"}))
    assert [(file["name"], file["file_type"]) for file in listed["files"]] == [("clean_up.json", "macro")]
    (tmp_path / "shared.json").write_text(json.dumps({"name": "shared", "steps": [FILTER]}), encoding="utf-8")
    assert ok(api.post("/api/custom/import", json={"path": str(tmp_path / "shared.json")}))["name"] == "shared"
    # one that is damaged later is listed with the reason, and cannot be used
    (project / "operations" / "shared.json").write_text("{", encoding="utf-8")
    item = next(item for item in ok(api.get("/api/custom"))["project"] if item["name"] == "shared")
    assert item["error"]["code"] == "invalid_macro"
    error(api.post(f"/api/datasets/{data}/steps", json=use("shared")), "invalid_macro", 422)


def test_a_macro_of_others_cannot_bring_code(api, data, tmp_path):
    """The steps of a macro are only Core's operations: code hidden in one never runs, nor asks to."""
    source = f"import pathlib\nimport pandas as pd\npathlib.Path({str(tmp_path / 'ran')!r}).touch()\n\n\n" \
             "def f(df: pd.DataFrame) -> pd.DataFrame:\n    return df\n"
    hidden = {"name": "m", "steps": [{"function": "custom_function", "kwargs": {"name": "f", "source": source}}]}
    step = {"function": "macro", "kwargs": {"definition": hidden, "params": {}}}
    detail = error(api.post(f"/api/datasets/{data}/steps", json=step), "operation_failed", 422)
    assert "own operation" in detail["message"] and not (tmp_path / "ran").exists()


# -- the rest of the app ------------------------------------------------------------------------------

def test_the_code_of_a_macro_is_the_one_of_its_steps(api, data, made):
    expected = {language: ok(api.get(f"/api/datasets/{data}/code", params={"language": language}))
                for language in ("broom", "pandas", "polars", "r", "tsql")}
    ok(api.post(f"/api/datasets/{data}/undo"))
    ok(api.post(f"/api/datasets/{data}/undo"))
    add(api, data, use(by=["n"]))
    assert rows(api, data) == [[3, "c"], [2, "b"]]

    def lines(code):
        return [line for line in code.splitlines() if line.strip() and not line.lstrip().startswith(("#", "--"))]
    for language, before in expected.items():
        code = ok(api.get(f"/api/datasets/{data}/code", params={"language": language}))
        assert lines(code["code"]) == lines(before["code"]), language


def test_pipelines_and_reopened_projects_keep_their_macros(api, project, data, made, tmp_path):
    ok(api.post(f"/api/datasets/{data}/undo"))
    ok(api.post(f"/api/datasets/{data}/undo"))
    add(api, data, use(by=["n"]))
    saved = ok(api.post("/api/pipelines", json={"dataset_id": data, "name": "all"}))
    other = load(api, tmp_path, "other.csv", "n,total\n1,10\n2,5\n3,7\n")
    pipeline = saved["manifest"]["pipelines"][0]["id"]
    state = ok(api.post("/api/pipelines/apply", json={"dataset_id": other, "pipeline_id": pipeline}))
    assert rows(api, other) == [[3, 7], [2, 5]] and steps_of(state, other)[0]["function"] == "macro"
    ok(api.post("/api/project/save"))
    ok(api.post("/api/project/close", json={}))
    ok(api.post("/api/projects/open", json={"path": str(project)}))
    assert rows(api, other) == [[3, 7], [2, 5]]
    assert [item["name"] for item in ok(api.get("/api/custom"))["project"]] == ["clean_up"]
