"""Running project scripts in a child process (GUI-040-005): start, follow, cancel."""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from databroom_gui.services import script_runner
from databroom_gui.services.script_runner import ScriptRunner

router = APIRouter()


def _runner(request: Request) -> ScriptRunner:
    return request.app.state.runner


class RunBody(BaseModel):
    timeout_seconds: int = Field(script_runner.DEFAULT_TIMEOUT, ge=1, le=script_runner.MAX_TIMEOUT)
    # the SHA-256 the user confirmed trusting (from the ``untrusted`` error of a first attempt)
    trust_sha256: Optional[str] = Field(None, max_length=64)


@router.post("/scripts/{script_id}/run")
def run(script_id: str, body: RunBody, request: Request) -> Dict[str, Any]:
    """Run a project script in its own process (the project folder is its working folder)."""
    prepared = request.app.state.session.prepare_run(script_id, body.trust_sha256)
    return _runner(request).start(script_id, prepared["path"], prepared["cwd"], prepared["log_dir"],
                                  body.timeout_seconds)


@router.get("/runs")
def runs(request: Request) -> List[Dict[str, Any]]:
    """Runs of this app session, the newest first."""
    return _runner(request).list()


@router.get("/runs/{run_id}")
def get(run_id: str, request: Request) -> Dict[str, Any]:
    """A run: status, exit code and the last part of its output (``truncated`` when older output is only in
    the log file)."""
    return _runner(request).get(run_id)


@router.post("/runs/{run_id}/cancel")
def cancel(run_id: str, request: Request) -> Dict[str, Any]:
    """Stop a running script and everything it started."""
    return _runner(request).cancel(run_id)
