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
├── api/routes/               # health, operations, projects, fs (folder browser)
├── api/security.py           # loopback-only host check + client header on writes
├── projects/                 # manifest.py (project.broom.json v1), session.py, recent.py
├── services/core_adapter.py  # the only module that imports `databroom`
├── services/filesystem.py    # folder listing for the in-app folder browser
└── static/                   # compiled frontend (generated, git-ignored, shipped in the wheel)

frontend/src/
├── app/        # providers and routes: / (Home), /modules, /settings, /m/<module-id>
├── home/       # Home: projects (new / open / quick session / recent), modules, settings
├── projects/   # project actions + dialogs (new, open, save as, rename, unsaved changes), FolderBrowser
├── ui/         # shared Dialog (Radix), buttons and form styles
├── shell/      # Application Shell: TopBar, SidePanel (fixed workspace panel), StatusBar, SettingsMenu
├── modules/    # internal module registry; data-cleaning/ (placeholder: lists Core operations)
├── api/        # fetch client, response types, TanStack Query hooks
├── theme/      # DESIGN_GUIDE tokens (tokens.css), light / dark / system theme
└── i18n/       # es / en (react-i18next); a test enforces identical keys
```

- Modules never import each other. A module declares `Main` (central area) and optionally `Context`
  (contextual section of the side panel) in `frontend/src/modules/registry.ts`.
- The backend only exposes plain JSON; engine logic stays in Databroom Core.

### Projects

A project is a folder with a `project.broom.json` manifest (format `databroom-project`, version 1):

```text
<project>/
├── project.broom.json
├── datasets/  pipelines/  scripts/  snapshots/
└── .databroom/cache/          # regenerable
```

- The manifest holds references and metadata, never data: `sources` (path, `storage`: `linked` by default or
  `copied` into `datasets/`, file type, read options, fingerprint), `datasets` (each with a linear list of
  `steps` `{id, enabled, function, args, kwargs}`, validated with Core's pipeline v2 step format), `pipelines`
  (Core pipeline v2 files), `scripts`, `snapshots`, `settings`, `ui`. Unknown keys are preserved.
- Writes are atomic (temporary file + replace). Changes are kept in memory until **Save** (Ctrl+S);
  switching or closing a project with unsaved changes asks first (the API answers 409 `unsaved_changes`
  unless `discard` is sent).
- A **quick session** uses the same model in a temporary folder (deleted when closed or when the server
  stops) and becomes a project with **Save as project**.
- Recent projects live in the user config dir (`%APPDATA%\databroom\recent.json`, `~/Library/Application
  Support/databroom`, `~/.config/databroom`), never inside a project.

Environment overrides (useful for tests): `DATABROOM_GUI_CONFIG_DIR`, `DATABROOM_GUI_PROJECTS_DIR`
(default `Documents/Databroom`).

### API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | status, GUI and Core versions, languages |
| `GET /api/operations?lang=es` | Core operation registry (`OperationSpec.describe()`), category labels translated by Core |
| `GET /api/project` | open project (path, temporary, dirty, summary, manifest) or `null` |
| `POST /api/projects` · `/api/projects/open` · `/api/projects/quick-session` | create / open / start (body may include `discard`) |
| `PATCH /api/project` · `POST /api/project/save` · `/save-as` · `/close` | rename, save, save quick session as project, close |
| `GET /api/projects/recent` · `POST /api/projects/recent/remove` | recent projects |
| `GET /api/fs/folders?path=` | subfolders (projects flagged), roots, shortcuts |
| `GET /api/docs` | OpenAPI UI |

Errors are `{"detail": {"code", "message", "path"}}`; the frontend translates `code` (`errors.<code>`).

### Local-only protections

The server binds to `127.0.0.1`, accepts only loopback `Host` headers (blocks DNS rebinding) and requires
the `X-Databroom-Client: 1` header on writes (other origins cannot send it without a CORS preflight, and no
origin is allowed). The folder browser lists directories only, never file contents.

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

Run in two terminals (step-by-step guide in Spanish: [TESTING.md](TESTING.md)):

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
