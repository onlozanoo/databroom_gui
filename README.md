# Databroom GUI

Local, modular workspace to explore, clean and transform data with
[Databroom](https://github.com/onlozanoo/databroom). React + TypeScript + Vite frontend served by a local
FastAPI backend that consumes Databroom Core through its public Python API.

**Status:** in development toward **v0.1.0 — Application Foundation** (`0.1.0.dev0`). Not published yet.
The planning documents (roadmap, design guide) live outside this repo in `../Base READMEs/`.

## Compatibility

| GUI | Core |
|---|---|
| 0.1.x | `>=0.7,<0.8` (target); `>=0.6` accepted until Core 0.7 is released |

## Architecture

```text
src/databroom_gui/
├── cli.py                    # `databroom-gui` entry point (uvicorn, opens the browser)
├── api/app.py                # create_app(): JSON API under /api, compiled React app elsewhere
├── api/routes/               # health.py, operations.py
├── services/core_adapter.py  # the only module that imports `databroom`
└── static/                   # compiled frontend (generated, git-ignored, shipped in the wheel)

frontend/src/
├── app/        # providers and routes (/m/<module-id>)
├── shell/      # Application Shell: TopBar, SidePanel (fixed workspace panel), StatusBar, SettingsMenu
├── modules/    # internal module registry; data-cleaning/ (placeholder: lists Core operations)
├── api/        # fetch client, response types, TanStack Query hooks
├── theme/      # DESIGN_GUIDE tokens (tokens.css), light / dark / system theme
└── i18n/       # es / en (react-i18next); a test enforces identical keys
```

- Modules never import each other. A module declares `Main` (central area) and optionally `Context`
  (contextual section of the side panel) in `frontend/src/modules/registry.ts`.
- The backend only exposes plain JSON; engine logic stays in Databroom Core.
- The server binds to `127.0.0.1` by default (local-first).

### API

| Endpoint | Returns |
|---|---|
| `GET /api/health` | status, GUI and Core versions, languages |
| `GET /api/operations?lang=es` | Core operation registry (`OperationSpec.describe()`), category labels translated by Core |
| `GET /api/docs` | OpenAPI UI |

## Development

Requirements: Python ≥ 3.10, Node.js ≥ 20 (only for development; end users get the compiled frontend).

```bash
# Python (Core as an editable sibling checkout)
python -m venv .venv
.venv/Scripts/python -m pip install -e ../databroom_core -e ".[dev]"   # Windows
# .venv/bin/python -m pip install -e ../databroom_core -e ".[dev]"     # macOS / Linux

# Frontend
cd frontend
npm install
```

Run in two terminals:

```bash
.venv/Scripts/databroom-gui --no-browser     # API on http://127.0.0.1:8765
cd frontend && npm run dev                    # Vite on http://localhost:5173, proxies /api to 8765
```

Or build the frontend once and use only the Python server:

```bash
cd frontend && npm run build                  # writes src/databroom_gui/static/
.venv/Scripts/databroom-gui                   # opens http://127.0.0.1:8765/
```

### Tests

```bash
.venv/Scripts/python -m pytest                # backend
cd frontend && npm run typecheck && npm test  # frontend (Vitest + Testing Library)
```

## Packaging

The wheel ships the compiled frontend: run `npm run build` before `python -m build`.
Packaging and installation in a clean environment are part of the v0.1.0 closing criteria.

## License

MIT
