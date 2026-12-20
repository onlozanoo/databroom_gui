import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app
from databroom_gui.projects import manifest as mf
from databroom_gui.projects.recovery import SESSION_PREFIX


def create(api, parent, name="Ventas 2026", **extra):
    return api.post("/api/projects", json={"parent": str(parent), "name": name, **extra})


def read_manifest(folder) -> dict:
    return json.loads((Path(folder) / mf.MANIFEST_NAME).read_text(encoding="utf-8"))


# -- create / open / save ------------------------------------------------------

def test_no_project_at_start(api):
    assert api.get("/api/project").json() is None


def test_create_writes_manifest_and_layout(api, tmp_path):
    body = create(api, tmp_path / "work").json()
    folder = tmp_path / "work" / "Ventas 2026"
    assert body["path"] == str(folder)
    assert body["temporary"] is False and body["dirty"] is False
    for name in mf.PROJECT_DIRS:
        assert (folder / name).is_dir()
    manifest = read_manifest(folder)
    assert manifest["format"] == "databroom-project" and manifest["version"] == 2  # format v2 since GUI 0.3 (D6)
    assert manifest["name"] == "Ventas 2026"
    assert manifest["written_by"]["databroom"][0].isdigit()
    assert {k: manifest[k] for k in ("sources", "datasets", "pipelines", "scripts", "snapshots")} == {
        "sources": {}, "datasets": [], "pipelines": [], "scripts": [], "snapshots": []}
    assert api.get("/api/project").json()["summary"]["name"] == "Ventas 2026"


@pytest.mark.parametrize("name", ["", "   ", "a/b", "con", "bad:name", "dot.", "x" * 101])
def test_create_rejects_invalid_names(api, tmp_path, name):
    response = create(api, tmp_path, name)
    assert response.status_code == 400
    assert response.json()["detail"]["code"] == "invalid_name"


def test_create_refuses_non_empty_folder(api, tmp_path):
    (tmp_path / "Ventas 2026").mkdir()
    (tmp_path / "Ventas 2026" / "keep.txt").write_text("x")
    response = create(api, tmp_path)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "already_exists"


def test_rename_marks_dirty_and_save_persists(api, tmp_path):
    folder = Path(create(api, tmp_path).json()["path"])
    before = read_manifest(folder)
    body = api.patch("/api/project", json={"name": "Ventas Q1"}).json()
    assert body["dirty"] is True
    assert read_manifest(folder)["name"] == "Ventas 2026"  # nothing written before saving
    saved = api.post("/api/project/save").json()
    assert saved["dirty"] is False
    after = read_manifest(folder)
    assert after["name"] == "Ventas Q1" and after["id"] == before["id"]
    assert not list(folder.glob(".project.*.tmp"))  # atomic write leaves no temp file


def test_the_last_module_is_remembered_without_marking_changes(api, tmp_path):
    """GUI-040-003: the module picker preselects the module last used with the project."""
    folder = Path(create(api, tmp_path).json()["path"])
    assert read_manifest(folder)["ui"]["active_module"] == "data-cleaning"
    body = api.post("/api/project/active-module", json={"module_id": "code"}).json()
    assert body["manifest"]["ui"]["active_module"] == "code" and body["dirty"] is False
    api.post("/api/project/save")
    assert read_manifest(folder)["ui"]["active_module"] == "code"
    for bad in ("", "Code", "../x", "a" * 41, "code module"):
        response = api.post("/api/project/active-module", json={"module_id": bad})
        assert (response.status_code, response.json()["detail"]["code"]) == (400, "invalid_module")
    assert api.post("/api/project/close", json={}).status_code == 200
    assert api.post("/api/project/active-module", json={"module_id": "code"}).status_code == 409


def test_open_reads_manifest_and_preserves_unknown_keys(api, tmp_path):
    folder = Path(create(api, tmp_path).json()["path"])
    manifest = read_manifest(folder)
    manifest["future_feature"] = {"kept": True}
    manifest["sources"]["src_1"] = {"path": "datasets/a.csv", "storage": "copied", "file_type": "csv"}
    manifest["datasets"].append({"id": "ds_1", "name": "A", "source": "src_1", "steps": [
        {"id": "st_1", "enabled": False, "function": "rename_column", "args": [], "kwargs": {"old": "a", "new": "b"}},
        {"id": "st_2", "enabled": True, "function": "op_from_the_future", "args": [], "kwargs": {}},
    ]})
    (folder / mf.MANIFEST_NAME).write_text(json.dumps(manifest), encoding="utf-8")
    api.post("/api/project/close", json={})

    body = api.post("/api/projects/open", json={"path": str(folder)}).json()
    assert body["summary"]["datasets"] == 1
    api.patch("/api/project", json={"name": "Otro"})
    api.post("/api/project/save")
    saved = read_manifest(folder)
    assert saved["future_feature"] == {"kept": True}
    assert [step["function"] for step in saved["datasets"][0]["steps"]] == ["rename_column", "op_from_the_future"]


def test_open_accepts_the_manifest_file_path(api, tmp_path):
    folder = Path(create(api, tmp_path).json()["path"])
    api.post("/api/project/close", json={})
    assert api.post("/api/projects/open", json={"path": str(folder / mf.MANIFEST_NAME)}).status_code == 200


@pytest.mark.parametrize("content, code", [
    ("not json", "invalid_manifest"),
    (json.dumps({"format": "something-else"}), "not_a_project"),
    (json.dumps({"format": "databroom-project", "version": 99, "name": "x", "id": "1"}), "unsupported_version"),
    (json.dumps({"format": "databroom-project", "version": 1, "name": "x", "id": "1",
                 "datasets": [{"id": "d", "steps": [{"id": "s", "function": 3}]}]}), "invalid_manifest"),
    (json.dumps({"format": "databroom-project", "version": 1, "name": "x", "id": "1",
                 "datasets": [{"id": "d", "source": "missing"}]}), "invalid_manifest"),
])
def test_open_rejects_bad_manifests(api, tmp_path, content, code):
    folder = tmp_path / "bad"
    folder.mkdir()
    (folder / mf.MANIFEST_NAME).write_text(content, encoding="utf-8")
    response = api.post("/api/projects/open", json={"path": str(folder)})
    assert response.status_code == 400
    assert response.json()["detail"]["code"] == code
    assert api.get("/api/project").json() is None


def test_open_folder_without_manifest(api, tmp_path):
    response = api.post("/api/projects/open", json={"path": str(tmp_path)})
    assert response.json()["detail"]["code"] == "not_a_project"
    assert api.post("/api/projects/open", json={"path": str(tmp_path / "nope")}).status_code == 404


# -- unsaved changes guard -------------------------------------------------------

def test_unsaved_changes_block_switching_until_discarded(api, tmp_path):
    first = Path(create(api, tmp_path, "Uno").json()["path"])
    api.patch("/api/project", json={"name": "Uno bis"})
    blocked = create(api, tmp_path, "Dos")
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "unsaved_changes"
    assert not (tmp_path / "Dos").exists()
    assert api.post("/api/project/close", json={}).status_code == 409

    assert create(api, tmp_path, "Dos", discard=True).status_code == 200
    assert read_manifest(first)["name"] == "Uno"  # discarded rename was never written


# -- quick session -----------------------------------------------------------------

def test_quick_session_lives_in_a_temp_folder_and_can_be_saved_as_project(api, tmp_path):
    body = api.post("/api/projects/quick-session", json={}).json()
    temp = Path(body["path"])
    assert body["temporary"] is True and temp.name.startswith(SESSION_PREFIX)
    assert api.post("/api/project/save").json()["detail"]["code"] == "temporary_project"
    assert api.get("/api/projects/recent").json() == []  # quick sessions are not recent projects

    saved = api.post("/api/project/save-as", json={"parent": str(tmp_path), "name": "Desde sesión"}).json()
    assert saved["temporary"] is False and saved["dirty"] is False
    assert read_manifest(tmp_path / "Desde sesión")["name"] == "Desde sesión"
    assert (tmp_path / "Desde sesión" / "datasets").is_dir()
    assert not temp.exists()
    assert api.get("/api/projects/recent").json()[0]["name"] == "Desde sesión"


def test_closing_a_quick_session_deletes_its_folder(api):
    temp = Path(api.post("/api/projects/quick-session", json={}).json()["path"])
    api.post("/api/project/close", json={})
    assert not temp.exists()
    assert api.get("/api/project").json() is None


def test_server_shutdown_deletes_an_open_quick_session(tmp_path):
    with TestClient(create_app(static_dir=tmp_path), base_url="http://127.0.0.1",
                    headers={"X-Databroom-Client": "1"}) as client:
        temp = Path(client.post("/api/projects/quick-session", json={}).json()["path"])
        assert temp.exists()
    assert not temp.exists()


def test_save_as_only_for_quick_sessions(api, tmp_path):
    create(api, tmp_path)
    response = api.post("/api/project/save-as", json={"parent": str(tmp_path), "name": "Copia"})
    assert response.json()["detail"]["code"] == "not_temporary"


# -- recents --------------------------------------------------------------------------

def test_recent_projects_order_availability_and_removal(api, tmp_path):
    one = create(api, tmp_path, "Uno").json()["path"]
    two = create(api, tmp_path, "Dos").json()["path"]
    api.post("/api/projects/open", json={"path": one})
    items = api.get("/api/projects/recent").json()
    assert [item["name"] for item in items] == ["Uno", "Dos"]
    assert all(item["available"] for item in items) and items[0]["datasets"] == 0

    (Path(two) / mf.MANIFEST_NAME).unlink()
    assert api.get("/api/projects/recent").json()[1]["available"] is False
    remaining = api.post("/api/projects/recent/remove", json={"path": two}).json()
    assert [item["name"] for item in remaining] == ["Uno"]


# -- folder browser -----------------------------------------------------------------------

def test_folder_listing_flags_projects_and_hides_dot_folders(api, tmp_path):
    create(api, tmp_path, "Proyecto")
    (tmp_path / "plain").mkdir()
    (tmp_path / ".hidden").mkdir()
    (tmp_path / "file.txt").write_text("x")
    body = api.get("/api/fs/folders", params={"path": str(tmp_path)}).json()
    assert {e["name"]: e["is_project"] for e in body["entries"]} == {
        "config": False, "Proyecto": True, "plain": False}
    assert body["parent"] == str(tmp_path.parent)
    assert body["roots"]


def test_folder_listing_defaults_and_errors(api, tmp_path):
    assert api.get("/api/fs/folders").json()["default_projects_dir"] == str(tmp_path / "projects")
    assert api.get("/api/fs/folders", params={"path": str(tmp_path / "missing")}).status_code == 404


# -- local-only protections -------------------------------------------------------------------

def test_writes_require_the_client_header(tmp_path):
    client = TestClient(create_app(static_dir=tmp_path), base_url="http://127.0.0.1")
    response = client.post("/api/projects/quick-session", json={})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "forbidden_client"
    assert client.get("/api/project").status_code == 200  # reads are allowed


def test_foreign_host_is_rejected(tmp_path):
    client = TestClient(create_app(static_dir=tmp_path), base_url="http://evil.example")
    assert client.get("/api/health").status_code == 403
