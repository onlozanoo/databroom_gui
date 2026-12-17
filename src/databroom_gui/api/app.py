"""FastAPI application: JSON API under /api and the compiled React app everywhere else."""

from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from databroom_gui import __version__
from databroom_gui.api.routes import health, operations

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

_NOT_BUILT = """<!doctype html><html><body style="font-family:sans-serif;padding:24px">
<h1>databroom</h1><p>The frontend is not built. Run <code>npm run build</code> in
<code>frontend/</code>, or use <code>npm run dev</code> during development.</p></body></html>"""


def create_app(static_dir: Optional[Path] = None) -> FastAPI:
    static_dir = STATIC_DIR if static_dir is None else static_dir
    app = FastAPI(title="Databroom GUI", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.include_router(health.router, prefix="/api")
    app.include_router(operations.router, prefix="/api")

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
            return FileResponse(candidate)
        index = static_dir / "index.html"
        if index.is_file():
            return FileResponse(index)
        return HTMLResponse(_NOT_BUILT)

    return app
