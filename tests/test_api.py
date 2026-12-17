import json

import pytest
from databroom.core import registry
from fastapi.testclient import TestClient

from databroom_gui import __version__
from databroom_gui.api.app import create_app


@pytest.fixture
def client(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("console.log('app')", encoding="utf-8")
    (tmp_path / "index.html").write_text("<!doctype html><div id='root'></div>", encoding="utf-8")
    return TestClient(create_app(static_dir=tmp_path), base_url="http://127.0.0.1")


def test_health_reports_versions(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["gui_version"] == __version__
    assert body["core_version"][0].isdigit()
    assert set(body["languages"]) == {"en", "es"}


def test_operations_come_from_the_core_registry(client):
    body = client.get("/api/operations").json()
    assert [op["name"] for op in body] == [spec.name for spec in registry.all_operations()]
    json.dumps(body)  # serializable
    first = body[0]
    assert {"name", "category", "category_label", "summary", "params"} <= set(first)


def test_operations_are_translated(client):
    en = {op["name"]: op for op in client.get("/api/operations?lang=en").json()}
    es = {op["name"]: op for op in client.get("/api/operations?lang=es").json()}
    assert en.keys() == es.keys()
    assert any(en[name]["category_label"] != es[name]["category_label"] for name in en)


def test_operations_carry_form_metadata(client):
    es = {op["name"]: op for op in client.get("/api/operations?lang=es").json()}
    rename = es["rename_columns"]
    assert rename["title"] == "Renombrar variables"
    assert rename["description"].startswith("Cambia el nombre")
    assert rename["deprecated_by"] is None and rename["row_local"] is True
    mapping = rename["params"][0]
    assert mapping["kind"] == "mapping" and mapping["help"] == "{nombre_actual: nombre_nuevo}"
    assert {"min", "max", "must_exist", "ui", "choices", "default", "required", "nullable"} <= set(mapping)
    assert es["normalize_keys"]["params"][[p["name"] for p in es["normalize_keys"]["params"]].index("zfill")]["min"] == 1
    assert es["standardize_column_names"]["deprecated_by"] == "clean_columns"
    en = {op["name"]: op for op in client.get("/api/operations?lang=en").json()}
    assert en["rename_columns"]["title"] == "Rename variables"


def test_spa_fallback_serves_index(client):
    response = client.get("/m/data-cleaning")
    assert response.status_code == 200
    assert "root" in response.text
    assert client.get("/assets/app.js").status_code == 200


def test_unknown_api_route_is_404(client):
    assert client.get("/api/does-not-exist").status_code == 404


def test_static_files_cannot_escape_the_static_dir(client, tmp_path):
    (tmp_path.parent / "secret.txt").write_text("secret", encoding="utf-8")
    response = client.get("/..%2Fsecret.txt")
    assert "secret" not in response.text


def test_missing_build_shows_instructions(tmp_path):
    response = TestClient(create_app(static_dir=tmp_path / "empty"), base_url="http://127.0.0.1").get("/")
    assert response.status_code == 200
    assert "npm run build" in response.text
