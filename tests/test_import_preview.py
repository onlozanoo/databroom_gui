from pathlib import Path

import pandas as pd
import pytest

SALES = "Order ID;Client Name;Amount\n1;Ana;10.5\n2;Luis;\n;;\n3;Eva;7\n"


@pytest.fixture
def data_dir(tmp_path):
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "sales.csv").write_bytes(SALES.encode())
    (folder / "sales.txt").write_bytes(SALES.encode())
    (folder / "tilde.csv").write_bytes("a~b\n1~x\n2~y\n".encode())
    (folder / "latin.csv").write_bytes("ciudad;año\nBogotá;2024\nMedellín;2025\n".encode("cp1252"))
    (folder / "long.csv").write_text("n\n" + "\n".join(str(i) for i in range(200)) + "\n", encoding="utf-8")
    (folder / "model.pkl").write_bytes(b"\x80\x04N.")
    (folder / "broken.json").write_text("{not json", encoding="utf-8")
    pd.DataFrame({"x": [1, 2], "y": ["a", "b"]}).to_json(folder / "rows.json", orient="records")
    pd.DataFrame({"x": range(120)}).to_parquet(folder / "big.parquet")
    with pd.ExcelWriter(folder / "book.xlsx") as writer:
        pd.DataFrame({"a": [1]}).to_excel(writer, sheet_name="First", index=False)
        pd.DataFrame({"b": [2, 3]}).to_excel(writer, sheet_name="Second", index=False)
    return folder


@pytest.fixture
def project(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Demo"}).json()
    return Path(body["path"])


def preview(api, path, **options):
    return api.post("/api/datasets/import-preview", json={"path": str(path), **options})


def test_preview_reads_the_first_rows_and_suggests_the_separator(api, project, data_dir):
    body = preview(api, data_dir / "sales.csv").json()
    assert body["file_type"] == "csv" and body["path"] == str((data_dir / "sales.csv").resolve())
    assert (body["separator"], body["detected_separator"]) == (",", ";")  # .csv uses comma unless told
    assert body["columns"] == ["Order ID;Client Name;Amount"]

    body = preview(api, data_dir / "sales.csv", sep=";").json()
    assert (body["separator"], body["detected_separator"]) == (";", None)
    assert body["columns"] == ["Order ID", "Client Name", "Amount"]
    assert body["rows"][0] == [1.0, "Ana", 10.5] and body["shown_rows"] == 4

    body = preview(api, data_dir / "sales.txt").json()  # .txt: Core detects it
    assert (body["separator"], body["detected_separator"]) == (";", ";")

    state = api.get("/api/project").json()  # nothing added, nothing changed
    assert state["manifest"]["datasets"] == [] and state["dirty"] is False


def test_preview_shows_only_the_first_rows(api, project, data_dir):
    body = preview(api, data_dir / "long.csv").json()
    assert (body["shown_rows"], body["limit"]) == (50, 50)
    assert body["rows"][-1] == [49]
    assert preview(api, data_dir / "big.parquet").json()["shown_rows"] == 50
    body = preview(api, data_dir / "rows.json").json()
    assert body["columns"] == ["x", "y"] and body["rows"] == [[1, "a"], [2, "b"]]


def test_preview_lists_excel_sheets(api, project, data_dir):
    body = preview(api, data_dir / "book.xlsx").json()
    assert (body["sheets"], body["sheet"], body["columns"]) == (["First", "Second"], "First", ["a"])
    body = preview(api, data_dir / "book.xlsx", sheet="Second").json()
    assert (body["sheet"], body["rows"]) == ("Second", [[2], [3]])


def test_preview_with_encoding(api, project, data_dir):
    body = preview(api, data_dir / "latin.csv", sep=";", encoding="cp1252").json()
    assert body["columns"] == ["ciudad", "año"] and body["rows"][0] == ["Bogotá", 2024]
    assert body["encoding"] == "cp1252"


@pytest.mark.parametrize("options, code, status", [
    ({"sep": "x"}, "invalid_options", 400),
    ({"sep": "ab"}, "invalid_options", 400),
    ({"sep": '"'}, "invalid_options", 400),
    ({"encoding": "utf-32"}, "invalid_options", 400),
])
def test_preview_rejects_bad_options(api, project, data_dir, options, code, status):
    response = preview(api, data_dir / "sales.csv", **options)
    assert (response.status_code, response.json()["detail"]["code"]) == (status, code)


@pytest.mark.parametrize("name, options, code, status", [
    ("book.xlsx", {"encoding": "latin-1"}, "invalid_options", 400),
    ("book.xlsx", {"sep": ";"}, "invalid_options", 400),
    ("book.xlsx", {"sheet": "Nope"}, "load_failed", 422),
    ("missing.csv", {}, "not_found", 404),
    ("model.pkl", {}, "untrusted_pickle", 409),
    ("broken.json", {}, "load_failed", 422),
])
def test_preview_errors(api, project, data_dir, name, options, code, status):
    response = preview(api, data_dir / name, **options)
    assert (response.status_code, response.json()["detail"]["code"]) == (status, code)


@pytest.mark.parametrize("engine", ["pandas", "polars"])
def test_import_with_a_custom_separator_and_encoding(api, project, data_dir, engine):
    api.app.state.session.manifest["settings"]["engine"] = engine
    state = api.post("/api/datasets/import", json={"path": str(data_dir / "tilde.csv"), "sep": "~"}).json()
    tilde = state["manifest"]["datasets"][-1]["id"]
    state = api.post("/api/datasets/import",
                     json={"path": str(data_dir / "latin.csv"), "sep": ";", "encoding": "latin-1"}).json()
    latin = state["manifest"]["datasets"][-1]["id"]
    source = state["manifest"]["sources"][state["manifest"]["datasets"][-1]["source"]]
    assert source["read_options"] == {"sep": ";", "encoding": "latin-1"}

    rows = api.get(f"/api/datasets/{tilde}/preview").json()
    assert rows["engine"] == engine and [c["name"] for c in rows["columns"]] == ["a", "b"]
    assert rows["rows"] == [[1, "x"], [2, "y"]]
    rows = api.get(f"/api/datasets/{latin}/preview").json()
    assert [c["name"] for c in rows["columns"]] == ["ciudad", "año"] and rows["rows"][1][0] == "Medellín"

    # saved and reopened: the options are replayed from the manifest
    api.post("/api/project/save")
    api.post("/api/project/close", json={})
    api.post("/api/projects/open", json={"path": str(project)})
    rows = api.get(f"/api/datasets/{latin}/preview").json()
    assert rows["rows"][0] == ["Bogotá", 2024]
    rows = api.get(f"/api/datasets/{tilde}/preview").json()
    assert [c["name"] for c in rows["columns"]] == ["a", "b"]
