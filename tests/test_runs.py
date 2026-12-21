"""GUI-040-005: project scripts run in a child process (user decision 2026-12-18), only once this computer
trusts their content, with a time limit, cancel (the whole process tree) and their output in a log."""

import json
import os
import sys
import time
from pathlib import Path

import pytest

from databroom_gui.services import script_runner

TERMINAL = ("succeeded", "failed", "cancelled", "timed_out")


@pytest.fixture
def folder(api, tmp_path):
    body = api.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Runs"}).json()
    return Path(body["path"])


def save(api, name, code, language="pandas", overwrite=False):
    response = api.post("/api/scripts", json={"name": name, "language": language, "code": code,
                                               "overwrite": overwrite})
    assert response.status_code == 200, response.text
    path = response.json()["written"]
    return next(item["id"] for item in response.json()["manifest"]["scripts"]
                if Path(path).name == Path(item["path"]).name)


def start(api, script_id, **body):
    return api.post(f"/api/scripts/{script_id}/run", json=body)


def trusted_start(api, script_id, **body):
    """Run, confirming trust when asked (what the GUI does after the user confirms)."""
    first = start(api, script_id, **body)
    if first.status_code == 409 and first.json()["detail"]["code"] == "untrusted":
        first = start(api, script_id, trust_sha256=first.json()["detail"]["details"]["sha256"], **body)
    assert first.status_code == 200, first.text
    return first.json()


def wait(api, run_id, until=TERMINAL, seconds=60):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        run = api.get(f"/api/runs/{run_id}").json()
        if run["status"] in until:
            return run
        time.sleep(0.1)
    raise AssertionError(f"run {run_id} is still {run['status']}")


def wait_for_output(api, run_id, text, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        run = api.get(f"/api/runs/{run_id}").json()
        if text in run["output"]:
            return run
        time.sleep(0.1)
    raise AssertionError(f"{text!r} never printed")


def alive(pid: int) -> bool:
    if sys.platform == "win32":
        import ctypes

        kernel = ctypes.windll.kernel32
        handle = kernel.OpenProcess(0x1000 | 0x00100000, False, pid)  # QUERY_LIMITED_INFORMATION | SYNCHRONIZE
        if not handle:
            return False
        try:
            return kernel.WaitForSingleObject(handle, 0) == 0x102  # WAIT_TIMEOUT: still running
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def test_a_script_runs_only_once_trusted_and_its_output_is_kept(api, folder, tmp_path):
    source = 'from pathlib import Path\nprint("hola, mundo")\nPath("salida.txt").write_text("ok")\n'
    script_id = save(api, "hola", source)
    first = start(api, script_id)
    assert first.status_code == 409
    detail = first.json()["detail"]
    assert detail["code"] == "untrusted" and detail["details"]["name"] == "hola.py"
    assert detail["path"] == str(folder / "scripts" / "hola.py")
    assert not (folder / "salida.txt").exists()  # nothing ran

    stale = start(api, script_id, trust_sha256="0" * 64)  # trusting other content trusts nothing
    assert stale.status_code == 409 and stale.json()["detail"]["code"] == "untrusted"

    run = start(api, script_id, trust_sha256=detail["details"]["sha256"]).json()
    assert run["status"] == "running" and run["name"] == "hola.py" and run["timeout"] == 600
    done = wait(api, run["id"])
    assert (done["status"], done["exit_code"]) == ("succeeded", 0)
    assert "hola, mundo" in done["output"] and not done["truncated"]
    assert (folder / "salida.txt").read_text() == "ok"  # the project folder is the working folder
    log = Path(done["log"])
    assert log.parent == folder / ".databroom" / "logs" and "hola, mundo" in log.read_text(encoding="utf-8")
    assert [item["id"] for item in api.get("/api/runs").json()] == [run["id"]]

    # trusted on this computer, never in the project
    again = start(api, script_id)
    assert again.status_code == 200
    wait(api, again.json()["id"])
    assert "sha" not in (folder / "project.broom.json").read_text(encoding="utf-8")
    store = json.loads((tmp_path / "config" / "trusted_scripts.json").read_text(encoding="utf-8"))
    assert list(store["scripts"].values()) == [detail["details"]["sha256"]]


def test_trust_follows_the_content(api, folder):
    script_id = save(api, "cambia", 'print("uno")\n')
    wait(api, trusted_start(api, script_id)["id"])

    # saved from the app's editor: still trusted
    save(api, "cambia", 'print("dos")\n', overwrite=True)
    run = start(api, script_id)
    assert run.status_code == 200
    assert "dos" in wait(api, run.json()["id"])["output"]

    # changed outside the app: asked again
    (folder / "scripts" / "cambia.py").write_text('print("tres")\n', encoding="utf-8")
    changed = start(api, script_id)
    assert changed.status_code == 409 and changed.json()["detail"]["code"] == "untrusted"


def test_a_failing_script_reports_its_error(api, folder):
    script_id = save(api, "falla", 'print("antes")\nraise ValueError("columna inexistente")\n')
    done = wait(api, trusted_start(api, script_id)["id"])
    assert done["status"] == "failed" and done["exit_code"] == 1
    assert "antes" in done["output"] and "ValueError: columna inexistente" in done["output"]  # stderr too


def test_the_time_limit_stops_a_script(api, folder):
    script_id = save(api, "lento", 'import time\nprint("empiezo", flush=True)\ntime.sleep(60)\n')
    run = trusted_start(api, script_id, timeout_seconds=2)
    assert run["timeout"] == 2
    done = wait(api, run["id"], seconds=30)
    assert done["status"] == "timed_out" and done["elapsed"] < 30
    assert "empiezo" in done["output"] and "longer than 2 s" in done["output"]


def test_cancel_stops_the_script_and_what_it_started(api, folder):
    code = ("import subprocess, sys, time\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
            "print('child', child.pid, flush=True)\n"
            "time.sleep(120)\n")
    script_id = save(api, "arbol", code)
    run = trusted_start(api, script_id)
    output = wait_for_output(api, run["id"], "child ")["output"]
    child = int(output.split("child ")[1].split()[0])
    assert alive(child)

    twice = start(api, script_id)
    assert twice.status_code == 409 and twice.json()["detail"]["code"] == "already_running"

    cancelled = api.post(f"/api/runs/{run['id']}/cancel")
    assert cancelled.status_code == 200
    done = wait(api, run["id"], seconds=30)
    assert done["status"] == "cancelled" and "Cancelled" in done["output"]
    deadline = time.monotonic() + 10
    while alive(child) and time.monotonic() < deadline:
        time.sleep(0.1)
    assert not alive(child)
    # cancelling a finished run changes nothing
    assert api.post(f"/api/runs/{run['id']}/cancel").json()["status"] == "cancelled"


def test_scripts_that_cannot_run(api, folder, monkeypatch):
    sql = save(api, "consulta", "SELECT 1;", language="tsql")
    response = start(api, sql)
    assert response.status_code == 400 and response.json()["detail"]["code"] == "not_runnable"

    # what cannot run is said before any trust question
    monkeypatch.setattr(script_runner, "rscript", lambda: None)
    r_script = save(api, "analisis", 'cat("hola\\n")\n', language="r")
    response = start(api, r_script)
    assert response.status_code == 409 and response.json()["detail"]["code"] == "rscript_missing"
    languages = {item["id"]: item["runnable"] for item in api.get("/api/code/languages").json()}
    assert languages == {"broom": True, "pandas": True, "polars": True, "r": False, "tsql": False}

    assert start(api, "sc_nope").status_code == 404
    assert api.get("/api/runs/run_nope").json()["detail"]["code"] == "run_not_found"
    assert start(api, sql, timeout_seconds=0).status_code == 422


def test_a_missing_script_file(api, folder):
    script_id = save(api, "borrado", 'print("x")\n')
    (folder / "scripts" / "borrado.py").unlink()
    response = start(api, script_id)
    assert response.status_code == 404 and response.json()["detail"]["code"] == "not_found"


@pytest.mark.skipif(script_runner.rscript() is None, reason="Rscript not available")
def test_an_r_script_runs_with_rscript(api, folder):
    script_id = save(api, "saludo", 'cat("hola desde R\\n")\nwriteLines("ok", "desde_r.txt")\n', language="r")
    done = wait(api, trusted_start(api, script_id)["id"], seconds=120)
    assert done["status"] == "succeeded", done["output"]
    assert "hola desde R" in done["output"]
    assert (folder / "desde_r.txt").read_text().strip() == "ok"


def test_closing_the_app_stops_running_scripts(tmp_path):
    from fastapi.testclient import TestClient

    from databroom_gui.api.app import create_app

    with TestClient(create_app(static_dir=tmp_path / "static"), base_url="http://127.0.0.1",
                    headers={"X-Databroom-Client": "1"}) as client:
        client.post("/api/projects", json={"parent": str(tmp_path / "work"), "name": "Cierre"})
        script_id = save(client, "eterno", 'import time\nprint("vivo", flush=True)\ntime.sleep(120)\n')
        run = trusted_start(client, script_id)
        wait_for_output(client, run["id"], "vivo")
        runner = client.app.state.runner
    # the app closed: the run was killed
    deadline = time.monotonic() + 15
    while runner.get(run["id"])["status"] == "running" and time.monotonic() < deadline:
        time.sleep(0.1)
    assert runner.get(run["id"])["status"] == "cancelled"
