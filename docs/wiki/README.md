# The guides of the modules

Each module of Databroom GUI can have a guide. Its pages are here once, and are read in three places: on GitHub, in the panel
that **Guide** opens beside the module, and at `/guide/<module>`.

| Module | Guide |
|---|---|
| Pipeline Builder | [English](pipeline-builder/en/README.md) · [Español](pipeline-builder/es/README.md) |

## What is of all of them and what is of each one

| Of each module (`<id>` is its id in `frontend/src/modules/registry.ts`) | |
|---|---|
| `docs/wiki/<id>/wiki.json` | The order of the pages, the examples, and where each «?» goes |
| `docs/wiki/<id>/{en,es}/*.md` | The pages; `README.md` is the index |
| `docs/wiki/<id>/images/{en,es}/*-{light,dark}.webp` | The pictures |
| `tools/wiki_examples/<id>.py`, with `_` for `-` | Builds the example project |
| `src/databroom_gui/examples/<id>/{en,es}.broomflow` | The example project, as built |
| `frontend/e2e/wiki/<id>.shots.ts` | Takes the pictures |

The rest is common and names no module: the reader and its search (`frontend/src/wiki/`), the request that opens an example
(`POST /api/projects/example`), the builder of examples (`tools/wiki_examples/`) and the tests.

## Adding the guide of a module

1. Create `docs/wiki/<id>/` with `wiki.json` and, in each language, `README.md` and the pages. **Guide** appears in the top bar.
2. Write `tools/wiki_examples/<id>.py` and run `python tools/wiki_examples` from the root of the repository.
3. Write `frontend/e2e/wiki/<id>.shots.ts` and run `npm run wiki:shots -- <id>` from `frontend`.
4. Put `<GuideStart module="<id>" />` where the module has nothing to show yet.
5. Put `<HelpLink topic="<name>" about={title} />` beside what needs explaining, and its name in `topics`. In a dialog, with `apart`, in
   the `help` of `Dialog`: it opens another tab.
6. Run the tests. They find the guide by themselves and check the rules below.

`wiki.json`:

```json
{
  "start": "quick-start",
  "sections": [{"title": {"en": "First steps", "es": "Primeros pasos"}, "pages": ["quick-start"]}],
  "examples": {"<name>": {"section": "workflows", "id": "<id in the manifest>", "state": {}}},
  "topics": {"<name>": "quick-start.md#<part>"}
}
```

`start` is the page for who starts from nothing. An example is a workflow (`"section": "workflows"`), with the id that its recipe gives
it, or a table (`"section": "datasets"`), whose id is `ds_` and the one of its recipe: the table is the one in use when the module
opens. `state` is what the module is opened with to show the example (`useLocation().state`), when it needs something more.
`topics` says where the guide explains what has a «?». What several modules share, such as the dialog of a rule, asks for the
same topic in all of them: it has its «?» only in the ones whose guide has it.

## Rules of writing

The tests check them, so that a guide does not say what the app no longer does.

| Write | For |
|---|---|
| `**Run**` | A text of the interface, exactly as it is in that language. Nothing else goes in bold |
| `` *Join datasets* (`join`) `` | An operation of Core: its title and its id |
| `<a id="join"></a>`, on its own line before a heading | A place that can be linked to. The same ones in both languages |
| `[The canvas](canvas.md#keys)` | Another page of the guide. A link out of it starts with `https://` |
| `![What it shows](../images/en/name-light.webp)` | A picture. The app shows the one of the theme in use |
| `<!-- example: name -->` | The button that opens an example. Without a name, the example project |
| `<!-- result: example/output -->`, before a table | What the example gives: the test runs it and compares |

And these, which nobody checks:

- Speak to the reader, with short sentences and one action in each step.
- Say what the reader sees after each step, with its figures.
- Explain a word the first time that it appears.
- Write both languages at once: each one has the same pages, with the same parts.
