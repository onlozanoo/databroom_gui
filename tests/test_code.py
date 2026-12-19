"""GUI 0.4 (GUI-040-001): generated code of a dataset (Core CodeGenerator) and the project's scripts/."""

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest

from databroom_gui.projects import manifest as mf

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"
CLIENTS = "client_name;region\nAna;North\nLuis;South\nEva;North\n"


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Code"}).json()
    data = tmp_path / "data"
    data.mkdir()
    (data / "sales.csv").write_text(SALES, encoding="utf-8")
    (data / "clients.csv").write_text(CLIENTS, encoding="utf-8")
    return Path(body["path"]), data


def import_file(api, path, **options):
    state = api.post("/api/datasets/import", json={"path": str(path), "sep": ";", **options}).json()
    return state["manifest"]["datasets"][-1]["id"]


def apply(api, dataset_id, function, **kwargs):
    response = api.post(f"/api/datasets/{dataset_id}/steps", json={"function": function, "kwargs": kwargs})
    assert response.status_code == 200, response.text
    return response.json()


def generate(api, dataset_id, language="broom", at=None):
    params = {"language": language, **({"at": at} if at is not None else {})}
    return api.get(f"/api/datasets/{dataset_id}/code", params=params)


def cleaned(api, data):
    dataset_id = import_file(api, data / "sales.csv")
    apply(api, dataset_id, "clean_columns", remove_empty=False, snake_case=True, remove_accents=False)
    apply(api, dataset_id, "remove_empty_rows")
    apply(api, dataset_id, "rename_columns", mapping={"client_name": "client"})
    return dataset_id


def run_script(code, folder: Path) -> pd.DataFrame:
    """Run a generated Python script on its own (a child process) and read the data it ends with."""
    out = folder / "script_result.parquet"
    script = folder / "script.py"
    script.write_text(code + "\n_df = df_cleaned\n"
                      "(_df.to_parquet if hasattr(_df, 'to_parquet') else _df.write_parquet)"
                      f"({str(out)!r})\n", encoding="utf-8")
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}  # polars prints box characters
    done = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, encoding="utf-8",
                          cwd=folder, timeout=120, env=env)
    assert done.returncode == 0, done.stderr
    return pd.read_parquet(out)


def gui_result(api, dataset_id, folder: Path) -> pd.DataFrame:
    response = api.post(f"/api/datasets/{dataset_id}/export",
                        json={"folder": str(folder), "name": "gui_result", "format": "parquet"})
    assert response.status_code == 200, response.text
    return pd.read_parquet(folder / "gui_result.parquet")


def test_languages(api):
    languages = api.get("/api/code/languages").json()
    assert [(item["id"], item["extension"]) for item in languages] == [
        ("broom", ".py"), ("pandas", ".py"), ("polars", ".py"), ("r", ".R"), ("tsql", ".sql")]
    assert all(item["label"] for item in languages)
    # Core 0.9 writes notebooks for every language but T-SQL
    assert [item["id"] for item in languages if item["notebook"]] == ["broom", "pandas", "polars", "r"]


@pytest.mark.parametrize("language", ["broom", "pandas", "polars"])
def test_the_script_rebuilds_the_dataset(api, project, tmp_path, language):
    _, data = project
    dataset_id = cleaned(api, data)
    body = generate(api, dataset_id, language).json()
    assert (body["language"], body["extension"], body["history_steps"], body["steps"]) == (language, ".py", 3, 3)
    assert body["problems"] == [] and body["notes"] == [] and body["issue"] is None and body["at"] is None
    assert json.dumps(str(data / "sales.csv")) in body["code"]  # the source by its absolute path
    expected = gui_result(api, dataset_id, tmp_path)
    pd.testing.assert_frame_equal(run_script(body["code"], tmp_path), expected, check_dtype=False)


def test_earlier_state_and_disabled_steps(api, project):
    _, data = project
    dataset_id = cleaned(api, data)
    earlier = generate(api, dataset_id, at=1).json()
    assert earlier["at"] == 1 and earlier["history_steps"] == 1 and earlier["steps"] == 3
    assert "clean_columns" in earlier["code"] and "rename_columns" not in earlier["code"]

    step = api.get("/api/project").json()["manifest"]["datasets"][0]["steps"][2]
    api.patch(f"/api/datasets/{dataset_id}/steps/{step['id']}", json={"enabled": False})
    body = generate(api, dataset_id).json()
    assert body["history_steps"] == 2 and "rename_columns" not in body["code"]


def test_no_steps_gives_no_code(api, project):
    _, data = project
    dataset_id = import_file(api, data / "sales.csv")
    body = generate(api, dataset_id, "pandas").json()
    assert (body["code"], body["history_steps"], body["problems"]) == ("", 0, [])


def test_untranslatable_steps_are_reported_never_rewritten(api, project):
    _, data = project
    dataset_id = import_file(api, data / "sales.csv")
    api.post(f"/api/datasets/{dataset_id}/edit-cells", json={"row": 0, "column": 1, "mode": "edit", "text": "Ann"})
    body = generate(api, dataset_id, "tsql").json()
    assert body["extension"] == ".sql"
    [problem] = body["problems"]
    assert problem["step"] == 1 and problem["operation"] == "edit_cells" and problem["reason"]
    assert "THROW" in body["code"]  # an explicit stop instead of different code


def test_join_reads_the_snapshot(api, project, tmp_path):
    folder, data = project
    sales = cleaned(api, data)
    clients = import_file(api, data / "clients.csv")
    apply(api, sales, "join", other=clients, left_on=["client"], right_on=["client_name"], how="left")
    body = generate(api, sales, "pandas").json()
    [snapshot] = api.get("/api/project").json()["manifest"]["snapshots"]
    assert json.dumps(str(folder / snapshot["path"])) in body["code"]
    pd.testing.assert_frame_equal(run_script(body["code"], tmp_path), gui_result(api, sales, tmp_path),
                                  check_dtype=False)


def test_read_options_the_script_does_not_repeat(api, project, monkeypatch):
    # Core 0.8 writes only the separator in scripts: the GUI names the other read options
    from databroom_gui.services import core_adapter

    monkeypatch.setattr(core_adapter, "_repeated_read_options", lambda: ("sep",))
    _, data = project
    dataset_id = import_file(api, data / "sales.csv", encoding="latin-1")
    apply(api, dataset_id, "remove_empty_rows")
    body = generate(api, dataset_id).json()
    assert body["notes"] == [{"code": "read_option", "option": "encoding", "value": "latin-1"}]


LATIN = "Código;Ciudad\n1;Bogotá\n2;Medellín\n;\n3;Cúcuta\n"


@pytest.mark.parametrize("language", ["broom", "pandas", "polars"])
@pytest.mark.parametrize("kind", ["latin-1", "sheet"])
def test_the_script_reads_the_source_like_the_gui(api, project, tmp_path, language, kind):
    """CORE-090-001: the encoding and the Excel sheet chosen on import are in the script."""
    _, data = project
    if kind == "latin-1":
        path = data / "ciudades.csv"
        path.write_bytes(LATIN.encode("latin-1"))
        dataset_id = import_file(api, path, encoding="latin-1")
    else:
        path = data / "ciudades.xlsx"
        with pd.ExcelWriter(path) as writer:
            pd.DataFrame({"x": [0]}).to_excel(writer, sheet_name="Portada", index=False)
            pd.read_csv(io.StringIO(LATIN), sep=";").to_excel(writer, sheet_name="Datos", index=False)
        dataset_id = import_file(api, path, sep=None, sheet="Datos")
    apply(api, dataset_id, "clean_columns", remove_empty=False, snake_case=True, remove_accents=True)
    apply(api, dataset_id, "remove_empty_rows")
    body = generate(api, dataset_id, language).json()
    assert body["notes"] == []
    expected = gui_result(api, dataset_id, tmp_path)
    result = run_script(body["code"], tmp_path)
    assert list(result.columns) == list(expected.columns) == ["codigo", "ciudad"]
    assert result["ciudad"].tolist() == expected["ciudad"].tolist() == ["Bogotá", "Medellín", "Cúcuta"]


def test_invalid_requests(api, project):
    _, data = project
    dataset_id = import_file(api, data / "sales.csv")
    response = generate(api, dataset_id, "cobol")
    assert (response.status_code, response.json()["detail"]["code"]) == (400, "invalid_language")
    response = generate(api, "ds_missing")
    assert response.status_code == 404


def test_save_read_and_remove_project_scripts(api, project):
    folder, data = project
    dataset_id = cleaned(api, data)
    api.post("/api/project/save")
    code = generate(api, dataset_id, "r").json()["code"] + "# edited by hand\n"
    state = api.post("/api/scripts", json={"name": "limpieza", "language": "r", "code": code,
                                           "dataset_id": dataset_id}).json()
    file = folder / "scripts" / "limpieza.R"
    assert state["written"] == str(file) and state["dirty"] is True
    assert file.read_text(encoding="utf-8") == code
    [entry] = state["manifest"]["scripts"]
    assert entry["id"].startswith("sc_") and entry["path"] == "scripts/limpieza.R"
    assert (entry["name"], entry["language"], entry["dataset"]) == ("limpieza", "r", dataset_id)
    assert not [path for path in (folder / "scripts").iterdir() if path.name.startswith(".")]  # no temp file left

    again = api.post("/api/scripts", json={"name": "limpieza.R", "language": "r", "code": "x"})
    assert (again.status_code, again.json()["detail"]["code"]) == (409, "file_exists")
    state = api.post("/api/scripts", json={"name": "limpieza", "language": "r", "code": "y <- 1\n",
                                           "overwrite": True}).json()
    assert len(state["manifest"]["scripts"]) == 1
    assert state["manifest"]["scripts"][0]["dataset"] == dataset_id  # kept when saved again without it
    assert api.get(f"/api/scripts/{entry['id']}").json() == {"script": state["manifest"]["scripts"][0],
                                                              "code": "y <- 1\n"}

    api.post("/api/project/save")
    saved = json.loads((folder / mf.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert saved["scripts"][0]["path"] == "scripts/limpieza.R"
    reopened = api.post("/api/projects/open", json={"path": str(folder)}).json()
    assert reopened["manifest"]["scripts"][0]["id"] == entry["id"]

    state = api.delete(f"/api/scripts/{entry['id']}").json()
    assert state["manifest"]["scripts"] == [] and state["dirty"] is True
    assert file.is_file()  # taken out of the list only
    assert api.get(f"/api/scripts/{entry['id']}").status_code == 404


def test_export_a_script_and_invalid_scripts(api, project, tmp_path):
    folder, data = project
    out = tmp_path / "out"
    out.mkdir()
    state = api.post("/api/scripts", json={"name": "clean", "language": "tsql", "code": "SELECT 1;",
                                           "folder": str(out)}).json()
    assert state["written"] == str(out / "clean.sql") and state["manifest"]["scripts"] == []
    assert state["dirty"] is False

    for body, expected in (
        ({"name": "a/b", "language": "broom", "code": ""}, (400, "invalid_name")),
        ({"name": "ok", "language": "java", "code": ""}, (400, "invalid_language")),
        ({"name": "ok", "language": "broom", "code": "", "folder": str(tmp_path / "nope")}, (404, "not_found")),
        ({"name": "ok", "language": "broom", "code": "", "dataset_id": "ds_missing"}, (404, "dataset_not_found")),
    ):
        response = api.post("/api/scripts", json=body)
        assert (response.status_code, response.json()["detail"]["code"]) == expected


# ---------------------------------------------------------------------------
# GUI-040-004: the lines of each step, and notebooks
# ---------------------------------------------------------------------------

def _lines(body, span):
    return "\n".join(body["code"].split("\n")[span["first"] - 1:span["last"]])


@pytest.mark.parametrize("language", ["broom", "pandas", "polars", "r", "tsql"])
def test_each_step_has_its_lines_in_the_script(api, project, language):
    _, data = project
    dataset_id = cleaned(api, data)
    body = generate(api, dataset_id, language).json()
    assert [span["index"] for span in body["spans"]] == [0, 1, 2]
    if language in ("broom", "pandas", "polars", "tsql"):
        mark = {"broom": ".{}(", "tsql": "-- Step {}: "}.get(language, "# Step {}: ")
        for span, function in zip(body["spans"], ["clean_columns", "remove_empty_rows", "rename_columns"]):
            text = _lines(body, span)
            assert (mark.format(function) if language == "broom" else mark.format(span["index"] + 1)) in text
    else:  # R chains the three steps: each verb is the line of its step
        assert "rename(" in _lines(body, body["spans"][2]) and "rename(" not in _lines(body, body["spans"][1])


def test_step_lines_follow_the_dataset_positions(api, project):
    _, data = project
    dataset_id = cleaned(api, data)
    step = api.get("/api/project").json()["manifest"]["datasets"][0]["steps"][1]
    api.patch(f"/api/datasets/{dataset_id}/steps/{step['id']}", json={"enabled": False})
    body = generate(api, dataset_id, "pandas").json()
    # the disabled step writes nothing: the rename (third step) keeps its position
    assert [span["index"] for span in body["spans"]] == [0, 2]
    assert "rename" in _lines(body, body["spans"][1])
    earlier = generate(api, dataset_id, "pandas", at=2).json()
    assert [span["index"] for span in earlier["spans"]] == [0]
    assert generate(api, import_file(api, data / "clients.csv"), "pandas").json()["spans"] == []


def test_no_spans_with_a_core_that_does_not_report_them(api, project, monkeypatch):
    import databroom.generators.base as base

    class Core08(base.CodeGenerator):
        render_notebook = None

        def render_script(self, *args, **kwargs):
            script = super().render_script(*args, **kwargs)
            del self.step_spans
            return script

    monkeypatch.setattr(base, "CodeGenerator", Core08)
    _, data = project
    dataset_id = cleaned(api, data)
    assert generate(api, dataset_id).json()["spans"] is None
    assert not any(item["notebook"] for item in api.get("/api/code/languages").json())
    response = api.post(f"/api/datasets/{dataset_id}/notebook", json={"language": "pandas", "name": "n"})
    assert response.status_code == 400 and response.json()["detail"]["code"] == "notebook_unavailable"


def _code_cells(notebook):
    return "\n\n".join("".join(cell["source"]) for cell in notebook["cells"] if cell["cell_type"] == "code")


@pytest.mark.parametrize("language", ["broom", "pandas"])
def test_export_a_notebook_that_rebuilds_the_dataset(api, project, tmp_path, language):
    folder, data = project
    dataset_id = cleaned(api, data)
    api.post("/api/project/save", json={})
    response = api.post(f"/api/datasets/{dataset_id}/notebook", json={"language": language, "name": "sales"})
    assert response.status_code == 200, response.text
    written = Path(response.json()["written"])
    assert written == folder / "scripts" / "sales.ipynb"
    notebook = json.loads(written.read_text(encoding="utf-8"))
    assert notebook["nbformat"] == 4 and notebook["metadata"]["kernelspec"]["name"] == "python3"
    assert "".join(notebook["cells"][0]["source"]).startswith("# sales")  # titled with the dataset name
    assert sum("".join(cell["source"]).startswith("## Step ") for cell in notebook["cells"]) == 3
    # an export: the project's scripts and its saved state do not change
    project_state = api.get("/api/project").json()
    assert project_state["manifest"]["scripts"] == [] and not project_state["dirty"]
    pd.testing.assert_frame_equal(run_script(_code_cells(notebook), tmp_path), gui_result(api, dataset_id, tmp_path),
                                  check_dtype=False)


def test_notebook_of_an_earlier_state_replace_and_errors(api, project, tmp_path):
    folder, data = project
    dataset_id = cleaned(api, data)
    url = f"/api/datasets/{dataset_id}/notebook"
    first = api.post(url, json={"language": "r", "name": "sales.ipynb", "at": 1})
    assert first.status_code == 200, first.text
    notebook = json.loads((folder / "scripts" / "sales.ipynb").read_text(encoding="utf-8"))
    assert notebook["metadata"]["kernelspec"]["name"] == "ir"
    assert sum("".join(cell["source"]).startswith("## Step ") for cell in notebook["cells"]) == 1

    again = api.post(url, json={"language": "r", "name": "sales"})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "file_exists"
    assert api.post(url, json={"language": "r", "name": "sales", "overwrite": True}).status_code == 200
    exported = api.post(url, json={"language": "polars", "name": "other", "folder": str(tmp_path)})
    assert Path(exported.json()["written"]) == tmp_path / "other.ipynb"

    def code(response):
        return response.status_code, response.json()["detail"]["code"]

    assert code(api.post(url, json={"language": "tsql", "name": "x"})) == (400, "notebook_unavailable")
    assert code(api.post(url, json={"language": "cobol", "name": "x"})) == (400, "invalid_language")
    assert code(api.post(url, json={"language": "pandas", "name": "x", "folder": str(tmp_path / "nope")})) == (
        404, "not_found")
    plain = import_file(api, data / "clients.csv")
    assert code(api.post(f"/api/datasets/{plain}/notebook", json={"language": "pandas", "name": "x"})) == (
        422, "no_steps")
    assert api.post(url, json={"language": "pandas", "name": "x", "at": -1}).status_code == 422
