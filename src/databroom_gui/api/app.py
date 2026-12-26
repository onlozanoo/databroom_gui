"""FastAPI application: JSON API under /api and the compiled React app everywhere else."""

import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Iterable, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from databroom_gui import __version__
from databroom_gui.api.routes import (code, custom, datasets, fs, health, operations, pipelines, projects, runs,
                                      settings, snapshots, tasks, workflows)
from databroom_gui.api.security import LOOPBACK_HOSTS, FunctionLimitMiddleware, LocalOnlyMiddleware
from databroom_gui.projects import pickles, recovery
from databroom_gui.projects.errors import ProjectError
from databroom_gui.projects.session import ProjectSession
from databroom_gui.services import core_adapter
from databroom_gui.services.function_runner import functions
from databroom_gui.services.script_runner import ScriptRunner
from databroom_gui.services.tasks import TaskManager

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
# The page names the files of its version. A browser that is not told to ask for it again may keep it for days, and
# after an update it goes on showing the earlier app. The files in assets/ have another name when they change.
ASK_AGAIN = {"Cache-Control": "no-cache"}

_NOT_BUILT = """<!doctype html><html><body style="font-family:sans-serif;padding:24px">
<h1>databroom</h1><p>The frontend is not built. Run <code>npm run build</code> in
<code>frontend/</code>, or use <code>npm run dev</code> during development.</p></body></html>"""


def create_app(static_dir: Optional[Path] = None, allowed_hosts: Iterable[str] = LOOPBACK_HOSTS) -> FastAPI:
    static_dir = STATIC_DIR if static_dir is None else static_dir
    session = ProjectSession()
    runner = ScriptRunner()
    task_manager = TaskManager()
    started = time.time()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        core_adapter.preload_readers()  # before requests can race to import them
        recovery.clean_sessions()
        pickles.clean_leftovers(started)
        functions.start()
        yield
        task_manager.shutdown()  # long requests still running stop with the app
        functions.shutdown()
        runner.shutdown()  # scripts still running stop with the app
        session.shutdown()  # unsaved changes stay in their recovery copy

    app = FastAPI(title="Databroom GUI", version=__version__, docs_url="/api/docs",
                  openapi_url="/api/openapi.json", lifespan=lifespan)
    app.state.session = session
    app.state.runner = runner
    app.state.tasks = task_manager
    app.add_middleware(FunctionLimitMiddleware)
    app.add_middleware(LocalOnlyMiddleware, allowed_hosts=allowed_hosts)
    for module in (health, operations, projects, datasets, pipelines, snapshots, code, runs, custom, fs, tasks,
                   workflows, settings):
        app.include_router(module.router, prefix="/api")

    @app.exception_handler(ProjectError)
    async def project_error(_: Request, exc: ProjectError):
        return JSONResponse({"detail": exc.to_dict()}, status_code=exc.status_code)

    assets = static_dir / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        # Unknown API routes must stay 404 instead of returning the app
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)
        candidate = (static_dir / path).resolve()
        if path and candidate.is_file() and static_dir.resolve() in candidate.parents:
            return FileResponse(candidate, headers=ASK_AGAIN)
        index = static_dir / "index.html"
        if index.is_file():
            return FileResponse(index, headers=ASK_AGAIN)
        return HTMLResponse(_NOT_BUILT, headers=ASK_AGAIN)

    return app
