import tempfile

import pytest
from databroom.core import memory
from fastapi.testclient import TestClient

from databroom_gui.api.app import create_app

CLIENT_HEADERS = {"X-Databroom-Client": "1"}


@pytest.fixture(autouse=True)
def isolated_user_dirs(tmp_path, tmp_path_factory, monkeypatch):
    """Recent list and default projects folder live in the test's temp dir."""
    monkeypatch.setenv("DATABROOM_GUI_CONFIG_DIR", str(tmp_path / "config"))
    monkeypatch.setenv("DATABROOM_GUI_PROJECTS_DIR", str(tmp_path / "projects"))
    # temporary files too: the app deletes the leftovers it finds there when it starts
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path_factory.mktemp("temp")))


@pytest.fixture(autouse=True)
def plenty_of_memory(monkeypatch):
    """How many nodes of a workflow run at once does not depend on how busy the computer is."""
    monkeypatch.setattr(memory, "available_memory", lambda: 64 * 2**30)


@pytest.fixture
def api(tmp_path):
    """Client with the frontend's write header, talking to a loopback host."""
    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers=CLIENT_HEADERS) as client:
        yield client
