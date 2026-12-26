# Modules

Databroom GUI is a shell (top bar, workspace panel, status bar) with modules in its central area: **Data Cleaning**,
**Code** and **Pipeline Builder** today. This page is the contract between the shell and the modules. It is internal, not a plugin API:
modules are part of the app and ship with it. It can change in any version, as long as the app stays as described
in [reference.md](reference.md).

## A module

A module is a folder `frontend/src/modules/<id>/`. Its `index.ts` exports a `ModuleDefinition`
(`frontend/src/modules/types.ts`):

| Field | Content |
|---|---|
| `id` | Stable id, also the folder's name and the URL: `/m/<id>` (`data-cleaning`, `code`). It is kept in the project (`ui.active_module`), so it never changes. |
| `titleKey`, `descriptionKey` | i18n keys of its name and one-line description (`modules.<name>.title`, `.description`), in `en.ts` and `es.ts` |
| `icon` | A `lucide-react` icon |
| `Main` | The component of the central area |
| `Context` | Optional: the module's own section at the bottom of the workspace panel (Data Cleaning: the dataset's steps; Code: the file its code reads, and how) |
| `panelStartsCollapsed` | Optional: the module wants the width (Pipeline Builder). The workspace panel starts collapsed in it, with a button to open it; what the user chooses is remembered per module |

`frontend/src/modules/registry.ts` lists the modules in order (`MODULES`) and names the default one
(`DEFAULT_MODULE_ID`). Everything that lists modules reads it: the menu of the top bar, **Home → Modules** and the window that
asks which module to open with a project.

## Routes

- `/m/<id>` shows the shell with that module (`AppShell`, `findModule`). An unknown id shows "Module … does not exist"
  inside the shell. Without an open project or quick session, any `/m/...` goes to Home.
- The module in use is saved with the project (`POST /api/project/active-module`, with the view of Data Cleaning:
  *Data*, *Profile* or *Schema*). It is a UI state: it does not mark the project as changed. Opening the project
  again offers it first.
- What a module shows depends on the workspace, not on the URL. The active dataset, for example, is the same in
  every module.

## What a module can use: the shell's services

A module builds on what the shell shares. It never imports another module.

| Service | Where | What |
|---|---|---|
| API | `src/api/` | Every request to the server (React Query hooks): the project and its manifest (`projects.ts`), datasets, their tables and steps (`datasets.ts`), samples (`samples.ts`), code (`code.ts`), own operations (`custom.ts`), pipelines, scripts and runs, snapshots, bundles (`bundles.ts`). `client.ts` sends them. `runTask` is for long work, which the status bar lists with Cancel (`tasks.ts`). |
| Workspace | `src/workspace/` | The workspace panel and its sections (datasets, pipelines, operations, scripts, snapshots), the dialogs for importing, read options, rows, exporting and own operations (`useWorkspaceDialogs` in `store.ts`), the state of a dataset being shown (`historyView.ts`: `useHistoryView`, `useViewedStep`) and the text that describes a sample (`sampleDraft.ts`) |
| Parameters | `src/parameters/` | The list and the form of the parameters of a workflow, a project or this computer, and the rules of a value that is typed |
| Operations | `src/operations/` | Forms of Core operations from the registry (`ParamField`, `form.ts`), their translated titles and details, own operations and macros |
| Code | `src/code/` | The code the modules show and run: scripts and drafts (`store.ts`), generated code (`useCode`), running functions (`RunningFunctions`), reviewing code before trusting it |
| Interface | `src/ui/`, `src/theme/` | Dialog, code editor, buttons, forms and menus; the theme tokens of both themes |
| Text | `src/i18n/` | `useTranslation()` for every visible text (English and Spanish), `errorText` / `issueText` for errors from the server |
| Guides | `src/wiki/` | The guide of each module: `GuideStart`, for a module that has nothing to show yet, and `HelpLink`, the «?» that opens the guide where something is explained (nothing in a module without a guide). The rest is of the shell |
| Projects | `src/projects/` | Opening, saving, closing, exporting and importing a project (`useProjectActions`), and what the dialogs of the bundles share: writing a file (`ExportFileDialog`), and choosing one, what goes and what is missing (`bundleParts`) |

The status bar and the workspace panel belong to the shell. They show what the shared state says (rows of the state
shown, sample, tasks, running functions), so a module does not need to tell them.

## Rules

`frontend/src/modules/contract.test.ts` checks them on every source file (tests may render the whole app):

1. A module imports nothing from another module.
2. Code outside the modules imports only `modules/registry` and `modules/types`, never a module's files.
3. The registry imports only each module's `index`.
4. Every folder of `modules/` is registered, under its own name as `id`.
5. Only the canvas of Pipeline Builder (`Canvas.tsx`, `CanvasNodes.tsx`) and its adapter (`graphAdapter.ts`) import
   the graph library.

State that a module and the shell, or two modules, both need goes to a shared service, as `historyView.ts` did in
1.0. A module keeps its own state (Data Cleaning: the step being edited, the "new dataset from here" dialog).

## Adding a module

1. `frontend/src/modules/<id>/index.ts` exporting its `ModuleDefinition`, with `Main` and, if it needs one,
   `Context`. They may be `React.lazy` components, so the module's code loads the first time it is opened (Code
   does): the shell shows them inside `Suspense` ("Loading…" in the central area, nothing in the panel meanwhile).
2. Add it to `MODULES` in `registry.ts`.
3. Its texts in `en.ts` and `es.ts` (`i18n.test.ts` fails when the two languages do not have the same keys and
   placeholders).
4. Tests next to it (`*.test.tsx`, with `test/fakeApi.ts` as the server). The contract test then checks its imports.
5. Its guide, if it has one: a folder `docs/wiki/<id>/`. The **Guide** button of the top bar, the panel beside the module and its
   page at `/guide/<id>` appear with it, and nothing else has to know. [wiki/README.md](wiki/README.md) says how to write it.
