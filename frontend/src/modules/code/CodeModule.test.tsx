import { EditorView } from "@codemirror/view";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectState } from "../../api/types";
import { RUN_TIMEOUT_KEY, useCodeWorkspace } from "../../code/store";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { openModule } from "../../test/openModule";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";

type Steps = ProjectState["manifest"]["datasets"][0]["steps"];

const STEPS: Steps = [
  { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} },
  { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
];

// the first load of the Markdown parser can take longer than a findBy waits when every file runs at once
beforeAll(async () => {
  await import("../../ui/MarkdownText");
});

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useCodeWorkspace.setState({
    language: "broom", drafts: {}, at: {}, scripts: [], active: "generated", previewOpen: true, scriptFolder: null,
    runTimeout: 600, consoleRun: null, consoleOpen: false, codeSource: null, pipelineDataset: {},
  });
});

afterEach(() => vi.unstubAllGlobals());

function setup(steps: Steps = STEPS, path = "/m/code") {
  const project = makeProjectWithDataset("Ventas", steps);
  const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") }, nextStep: 10 });
  const user = userEvent.setup();
  renderAt(path);
  return { api, user };
}

/** The text of the CodeMirror editor named ``name``. */
const editorText = (name: string | RegExp) => screen.getByRole("textbox", { name }).textContent ?? "";
const codeCalls = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.url.includes("/code?"));
const stepButtons = () => within(screen.getByRole("navigation", { name: "Pasos" })).getAllByRole("button");

/** Types into a CodeMirror editor the way a keystroke does (a user transaction at the end of the text). */
function typeInEditor(name: string | RegExp, text: string) {
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name }))!;
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });
}

describe("Code module", () => {
  it("is opened from the modules menu on the loaded project; Data Cleaning has no code", async () => {
    const { api, user } = setup(STEPS, "/m/data-cleaning");
    await screen.findByRole("grid");
    // no code view, tab, menu item or link inside Data Cleaning
    expect(screen.queryByRole("tab", { name: "Código" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Script/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(screen.queryByRole("menuitem", { name: /Código/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(codeCalls(api)).toHaveLength(0);

    await openModule(user, "Código");
    expect(await screen.findByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
    // the module and CodeMirror load when first needed
    expect(await screen.findByRole("tab", { name: "Generado · ventas" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    expect(stepButtons().map((button) => button.textContent)).toHaveLength(3); // source + 2 steps
    expect(stepButtons()[2]).toHaveAttribute("aria-current", "step");
    expect(await screen.findByRole("table", { name: "Primeras filas de ventas" })).toBeInTheDocument();
    // the module in use is remembered with the project for the module picker
    await waitFor(() =>
      expect(api.calls.filter((call) => call.url === "/api/project/active-module").at(-1)?.body).toEqual({
        module_id: "code",
      }),
    );
    // its context section says which file the code reads
    const context = screen.getByTestId("module-context");
    expect(within(context).getByText("C:\\Data\\ventas.csv")).toBeInTheDocument();
  });

  it("shows the code and the data of the step chosen; an earlier state is read only", async () => {
    const { api, user } = setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));

    await user.click(stepButtons()[1]);
    expect(stepButtons()[1]).toHaveAttribute("aria-current", "step");
    await waitFor(() => expect(editorText(/Script Python/)).not.toContain("df.remove_empty_rows()"));
    expect(editorText(/Script Python/)).toContain("df.clean_columns()");
    expect(screen.getByRole("textbox", { name: /Script Python/ })).toHaveAttribute("aria-readonly", "true");
    expect(screen.getByText(/Código del estado tras el paso 1 \(solo lectura\)/)).toBeInTheDocument();
    expect(codeCalls(api).at(-1)!.url).toBe("/api/datasets/ds_1/code?language=broom&at=1");
    await waitFor(() =>
      expect(api.calls.some((call) => call.url.startsWith("/api/datasets/ds_1/preview") && call.url.includes("at=1"))).toBe(true),
    );

    await user.click(stepButtons()[0]);
    expect(await screen.findByText(/aún no tiene pasos/)).toBeInTheDocument();

    await user.click(stepButtons()[2]);
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    expect(screen.getByRole("textbox", { name: /Script Python/ })).not.toHaveAttribute("aria-readonly", "true");
  });

  it("switches the language and says when a step cannot be written in it", async () => {
    const { api, user } = setup([{ id: "st_1", enabled: true, function: "edit_cells", args: [], kwargs: { edits: [] } }]);
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.edit_cells()"));
    await user.selectOptions(screen.getByLabelText("Lenguaje"), "tsql");
    expect(codeCalls(api).at(-1)!.url).toBe("/api/datasets/ds_1/code?language=tsql");
    expect(localStorage.getItem("databroom.codeLanguage")).toBe("tsql");
    const notices = await screen.findByRole("list", { name: "Sobre este código" });
    expect(within(notices).getByText(/El paso 1 \(.+\) no se puede escribir en SQL Server/)).toBeInTheDocument();
  });

  it("edits the generated code without touching the steps and regenerates it", async () => {
    const { api, user } = setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    typeInEditor(/Script Python/, "print('hecho')\n");
    expect(await screen.findByText(/Editado a mano/)).toBeInTheDocument();
    const writes = api.calls.filter((call) => call.method !== "GET" && call.url !== "/api/project/active-module");
    expect(writes).toHaveLength(0); // edits are never sent back to the steps

    await user.click(screen.getByRole("button", { name: "Regenerar" }));
    await waitFor(() => expect(editorText(/Script Python/)).not.toContain("print('hecho')"));
    expect(screen.queryByText(/Editado a mano/)).not.toBeInTheDocument();
  });

  it("folds the preview and remembers it", async () => {
    const { user } = setup();
    expect(await screen.findByRole("table", { name: "Primeras filas de ventas" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ocultar la vista previa" }));
    expect(screen.queryByRole("table", { name: "Primeras filas de ventas" })).not.toBeInTheDocument();
    expect(localStorage.getItem("databroom.codePreview")).toBe("closed");
    await user.click(screen.getByRole("button", { name: "Vista previa" }));
    expect(await screen.findByRole("table", { name: "Primeras filas de ventas" })).toBeInTheDocument();
    expect(localStorage.getItem("databroom.codePreview")).toBe("open");
  });

  it("writes the preview's row count in the app's language, not the computer's", async () => {
    setup();
    expect(await screen.findByText("12.480 filas · 2 columnas (primeras 2)")).toBeInTheDocument();
    await act(() => i18n.changeLanguage("en"));
    expect(await screen.findByText("12,480 rows · 2 columns (first 2)")).toBeInTheDocument();
  });
});

describe("Scripts in the Code module", () => {
  it("saves the code as a script and edits it in its own tab", async () => {
    const { api, user } = setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.clean_columns()"));
    typeInEditor(/Script Python/, "# mío\n");

    await user.click(screen.getByRole("button", { name: "Guardar como script…" }));
    const dialog = await screen.findByRole("dialog", { name: "Guardar script" });
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("ventas");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText("C:\\Docs\\Databroom\\Ventas\\scripts\\ventas.py")).toBeInTheDocument();
    const saved = api.calls.find((call) => call.url === "/api/scripts")!.body as Record<string, unknown>;
    expect(saved).toMatchObject({ name: "ventas", language: "broom", dataset_id: "ds_1" });
    expect(saved.code).toContain("# mío");
    await user.click(within(dialog).getByText("Cerrar"));

    // saved again with the same name: replacing needs a confirmation
    await user.click(screen.getByRole("button", { name: "Guardar como script…" }));
    const again = await screen.findByRole("dialog", { name: "Guardar script" });
    await user.click(within(again).getByRole("button", { name: "Guardar" }));
    expect(await within(again).findByRole("alert")).toHaveTextContent("ya existe");
    await user.click(within(again).getByRole("button", { name: "Reemplazar" }));
    expect(await within(again).findByText("Script guardado en:")).toBeInTheDocument();
    await user.click(within(again).getByText("Cerrar"));

    const list = screen.getByRole("list", { name: "Scripts" });
    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas.py" }));
    const tab = await screen.findByRole("tab", { name: "ventas" });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("scripts/ventas.py")).toBeInTheDocument();
    expect(editorText("Script scripts/ventas.py")).toContain("# mío");
    expect(screen.getByRole("button", { name: "Guardar script" })).toBeDisabled();

    typeInEditor("Script scripts/ventas.py", "x = 1\n");
    expect(await screen.findByRole("tab", { name: "ventas, cambios sin guardar" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Guardar script" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "ventas" })).toBeInTheDocument());
    const last = api.calls.filter((call) => call.url === "/api/scripts").at(-1)!.body as Record<string, unknown>;
    expect(last).toMatchObject({ name: "ventas", language: "broom", overwrite: true });
    expect(last.code).toContain("x = 1");

    // arrow keys move between the tabs
    screen.getByRole("tab", { name: "ventas" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).toHaveAttribute("aria-selected", "true");

    // the X is for the mouse (found by its tooltip): the tablist holds only tabs
    expect(screen.queryByRole("button", { name: "Cerrar ventas" })).not.toBeInTheDocument();
    await user.click(screen.getByTitle("Cerrar ventas"));
    expect(screen.queryByRole("tab", { name: "ventas" })).not.toBeInTheDocument();

    // the keyboard closes the focused tab with Delete, and focus goes to the tab beside it
    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas.py" }));
    const reopened = await screen.findByRole("tab", { name: "ventas" });
    expect(reopened).toHaveAccessibleDescription("Supr la cierra.");
    expect(reopened).toHaveAttribute("aria-keyshortcuts", "Delete");
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).not.toHaveAttribute("aria-keyshortcuts");
    reopened.focus();
    await user.keyboard("{Delete}");
    expect(screen.queryByRole("tab", { name: "ventas" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).toHaveAttribute("aria-selected", "true");

    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas.py" }));
    expect(await screen.findByRole("tab", { name: "ventas" })).toBeInTheDocument();
    await user.click(within(list).getByRole("button", { name: "Quitar ventas de la lista (el archivo se conserva)" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "ventas" })).not.toBeInTheDocument());
  });

  it("lists the scripts outside the Code module without opening them", async () => {
    const project = makeProjectWithDataset("Ventas", STEPS);
    project.manifest.scripts = [{ id: "sc_1", name: "limpieza", path: "scripts/limpieza.py", language: "pandas" }];
    installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    const list = await screen.findByRole("list", { name: "Scripts" });
    expect(within(list).getByRole("button", { name: "Abrir el script limpieza.py" })).toBeDisabled();
    expect(screen.getByText("Abre el módulo Código desde Módulos para editar los scripts.")).toBeInTheDocument();
  });
});

describe("Step lines and notebooks", () => {
  const marked = () => Array.from(document.querySelectorAll(".cm-db-marked")).map((line) => line.textContent);

  it("marks the code of the step chosen and says which lines it is", async () => {
    const { user } = setup([
      { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} },
      { id: "st_2", enabled: false, function: "remove_empty_rows", args: [], kwargs: {} },
      { id: "st_3", enabled: true, function: "rename_columns", args: [], kwargs: {} },
    ]);
    // the current state: its last step is chosen
    expect(await screen.findByText("Paso 3: línea 4 del código, marcada en el editor.")).toBeInTheDocument();
    await waitFor(() => expect(marked()).toEqual(["df.rename_columns()"]));

    await user.click(stepButtons()[1]);
    expect(await screen.findByText("Paso 1: línea 3 del código, marcada en el editor.")).toBeInTheDocument();
    await waitFor(() => expect(marked()).toEqual(["df.clean_columns()"]));

    // a disabled step writes nothing: nothing is marked and the text says why
    await user.click(stepButtons()[2]);
    expect(await screen.findByText("El paso 2 está desactivado: no escribe código.")).toBeInTheDocument();
    await waitFor(() => expect(marked()).toEqual([]));

    await user.click(stepButtons()[0]);
    await screen.findByText(/aún no tiene pasos/);
    expect(screen.queryByTestId("step-lines")).not.toBeInTheDocument();

    // hand edits: the lines no longer follow the steps
    await user.click(stepButtons()[3]);
    await screen.findByText("Paso 3: línea 4 del código, marcada en el editor.");
    typeInEditor(/Script Python/, "print('hecho')\n");
    expect(await screen.findByText(/Editado a mano/)).toBeInTheDocument();
    expect(screen.queryByTestId("step-lines")).not.toBeInTheDocument();
    expect(marked()).toEqual([]);
  });

  it("exports the state shown as a notebook, replacing a file only after confirming", async () => {
    const { api, user } = setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    await user.click(stepButtons()[1]);
    await screen.findByText("Paso 1: línea 3 del código, marcada en el editor.");

    await user.click(screen.getByRole("button", { name: "Exportar notebook…" }));
    let dialog = await screen.findByRole("dialog", { name: "Exportar como notebook de Jupyter" });
    expect(within(dialog).getByText(/no incluye lo que edites a mano/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("ventas");
    expect(within(dialog).getByText("Se guarda como <nombre>.ipynb.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText("Notebook exportado a:")).toBeInTheDocument();
    expect(within(dialog).getByText(/\\scripts\\ventas\.ipynb$/)).toBeInTheDocument();
    const exports = () => api.calls.filter((call) => call.url === "/api/datasets/ds_1/notebook");
    expect(exports()[0].body).toEqual({ name: "ventas", language: "broom", at: 1 });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // the same name again: confirm before replacing
    await user.click(screen.getByRole("button", { name: "Exportar notebook…" }));
    dialog = await screen.findByRole("dialog", { name: "Exportar como notebook de Jupyter" });
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/ventas\.ipynb ya existe/);
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar" }));
    expect(await within(dialog).findByText("Notebook exportado a:")).toBeInTheDocument();
    expect(exports()[2].body).toEqual({ name: "ventas", language: "broom", at: 1, overwrite: true });
    // an export: the project's list of scripts does not change
    expect(api.project!.manifest.scripts).toEqual([]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("Lenguaje"), "tsql");
    const button = screen.getByRole("button", { name: "Exportar notebook…" });
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("title", "SQL Server (T-SQL) no tiene notebooks de Jupyter.");
  });
});

describe("Running scripts", () => {
  const PROJECT = "C:\\Docs\\Databroom\\Ventas";

  function setupScript(file = "limpieza.py", language: "pandas" | "tsql" = "pandas") {
    const project = makeProjectWithDataset("Ventas", STEPS);
    project.manifest.scripts = [{ id: "sc_1", name: "limpieza", path: `scripts/${file}`, language }];
    const api = installFakeApi({
      project,
      previews: { ds_1: makePreview("ds_1") },
      scriptFiles: { [`${PROJECT}\\scripts\\${file}`]: "print('hola')\n" },
    });
    const user = userEvent.setup();
    renderAt("/m/code");
    return { api, user };
  }

  async function openScript(user: ReturnType<typeof userEvent.setup>, file = "limpieza.py") {
    const list = await screen.findByRole("list", { name: "Scripts" });
    await user.click(within(list).getByRole("button", { name: `Abrir el script ${file}` }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "limpieza" })).toHaveAttribute("aria-selected", "true"));
  }

  const runCalls = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.url === "/api/scripts/sc_1/run");
  const statusBar = () => screen.getByTestId("running-scripts");

  it("asks for trust before the first run, then shows the output and how it ended", async () => {
    const { api, user } = setupScript();
    await openScript(user);
    expect(screen.getByText(/Se ejecuta como un programa aparte, en la carpeta del proyecto, con un límite de 10 minutos/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ejecutar" }));
    let dialog = await screen.findByRole("dialog", { name: "¿Ejecutar limpieza?" });
    expect(within(dialog).getByText(`${PROJECT}\\scripts\\limpieza.py`)).toBeInTheDocument();
    expect(within(dialog).getByText(/puede leer, cambiar o borrar archivos/)).toBeInTheDocument();
    // nothing runs without the explicit confirmation
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(api.runs).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Ejecutar" }));
    dialog = await screen.findByRole("dialog", { name: "¿Ejecutar limpieza?" });
    const confirm = within(dialog).getByRole("button", { name: "Ejecutar" });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este script" }));
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(runCalls(api).at(-1)!.body).toEqual({ timeout_seconds: 600, trust_sha256: "sha-14-sc_1" });

    const console = await screen.findByRole("region", { name: "Consola" });
    expect(within(console).getByText("limpieza.py")).toBeInTheDocument();
    expect(within(console).getByText("En ejecución · 0 s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "En ejecución…" })).toBeDisabled();
    await waitFor(() => expect(statusBar()).toHaveTextContent("Ejecutando limpieza.py"));

    // the backend reports the end: the console follows it
    Object.assign(api.runs[0], { status: "succeeded", exit_code: 0, output: "hola\n", elapsed: 1.2 });
    expect(await within(console).findByText("Terminó bien · 1,2 s", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(within(console).getByRole("log", { name: "Salida de limpieza.py" })).toHaveTextContent("hola");
    expect(within(console).getByText(/Registro completo: .*run_1\.log/)).toBeInTheDocument();
    await waitFor(() => expect(statusBar()).toHaveTextContent(""), { timeout: 3000 });

    // trusted now: the next run starts at once
    await user.click(screen.getByRole("button", { name: "Ejecutar" }));
    await waitFor(() => expect(api.runs).toHaveLength(2));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(runCalls(api).at(-1)!.body).toEqual({ timeout_seconds: 600 });
  });

  it("saves the edits before running, uses the time limit preference and cancels", async () => {
    localStorage.setItem(RUN_TIMEOUT_KEY, "60");
    useCodeWorkspace.setState({ runTimeout: 60 });
    const { api, user } = setupScript();
    await openScript(user);
    typeInEditor("Script scripts/limpieza.py", "print('más')\n");
    await user.click(await screen.findByRole("button", { name: "Guardar y ejecutar" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Ejecutar limpieza?" });
    const saved = api.calls.find((call) => call.url === "/api/scripts")!.body as Record<string, unknown>;
    expect(saved.code).toBe("print('hola')\nprint('más')\n");
    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este script" }));
    await user.click(within(dialog).getByRole("button", { name: "Ejecutar" }));
    await waitFor(() => expect(api.runs).toHaveLength(1));
    expect(runCalls(api).at(-1)!.body).toMatchObject({ timeout_seconds: 60 });
    expect(screen.getByText(/con un límite de 1 minuto/)).toBeInTheDocument();

    const console = await screen.findByRole("region", { name: "Consola" });
    await user.click(within(console).getByRole("button", { name: "Cancelar ejecución" }));
    expect(await within(console).findByText(/^Cancelado ·/)).toBeInTheDocument();
    expect(within(console).getByRole("log")).toHaveTextContent("[databroom] Cancelled.");
    expect(within(console).queryByRole("button", { name: "Cancelar ejecución" })).not.toBeInTheDocument();

    // folded, the console still says how the run ended
    await user.click(within(console).getByRole("button", { name: "Ocultar consola" }));
    expect(screen.queryByRole("region", { name: "Consola" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Cancelado ·/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mostrar consola" }));
    expect(screen.getByRole("region", { name: "Consola" })).toBeInTheDocument();
  });

  it("says why a SQL Server script cannot run", async () => {
    const { user } = setupScript("consulta.sql", "tsql");
    await openScript(user, "limpieza.sql"); // the script's name, with its file's extension
    expect(screen.getByRole("button", { name: "Ejecutar" })).toBeDisabled();
    // said once the languages that can run are known (GET /code/languages)
    expect(await screen.findByText("Los scripts de SQL Server se ejecutan en SQL Server, no desde la app.")).toBeInTheDocument();
  });

  it("sets the time limit in Home > Settings", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/settings");
    const group = await screen.findByRole("group", { name: "Límite de tiempo de los scripts" });
    expect(within(group).getByRole("radio", { name: "10 minutos" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "1 hora" }));
    expect(localStorage.getItem(RUN_TIMEOUT_KEY)).toBe("3600");
    expect(useCodeWorkspace.getState().runTimeout).toBe(3600);
  });
});

describe("Code of a project pipeline", () => {
  function setupPipeline() {
    const project = makeProjectWithDataset("Ventas", STEPS);
    project.manifest.sources.clientes = { path: "C:\\Data\\clientes.csv", storage: "linked", file_type: "csv" };
    project.manifest.datasets.push({ id: "ds_2", name: "clientes", source: "clientes", steps: [] });
    project.manifest.pipelines = [{ id: "pl_1", name: "limpieza", path: "pipelines/limpieza.json", steps: 3 }];
    const api = installFakeApi({
      project,
      previews: { ds_1: makePreview("ds_1"), ds_2: makePreview("ds_2", ["client", "region"]) },
      pipelineSteps: { pl_1: ["clean_columns", "remove_empty_rows", "sort_rows"] },
    });
    const user = userEvent.setup();
    renderAt("/m/code");
    return { api, user };
  }

  const pipelineCalls = (api: ReturnType<typeof installFakeApi>, kind: "code" | "preview") =>
    api.calls.filter((call) => call.url.startsWith(`/api/pipelines/pl_1/${kind}?`)).map((call) => call.url);

  it("shows the descriptions of the steps, and the code has a changed one at once", async () => {
    const { api, user } = setupPipeline();
    api.pipelineComments.pl_1 = [undefined, "**Vacías** del ERP"];
    const origin = await screen.findByRole("combobox", { name: "Origen del código" });
    expect(screen.queryByRole("button", { name: /^Descripción de/ })).not.toBeInTheDocument();
    await user.selectOptions(origin, "limpieza");
    const toggle = await screen.findByRole("button", { name: /^Descripción de .*: Vacías del ERP$/ });
    await user.click(toggle);
    expect((await screen.findByText("Vacías")).tagName).toBe("STRONG");
  });

  it("applies a pipeline to the source of the chosen dataset, without changing it", async () => {
    const { api, user } = setupPipeline();
    const origin = await screen.findByRole("combobox", { name: "Origen del código" });
    expect(within(origin).getByRole("option", { name: "Pasos de ventas" })).toBeInTheDocument();
    expect(within(origin).getByRole("group", { name: "Pipelines del proyecto" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Aplicado a" })).not.toBeInTheDocument();

    await user.selectOptions(origin, "limpieza");
    expect(await screen.findByRole("heading", { level: 1, name: "limpieza" })).toBeInTheDocument();
    const appliedTo = screen.getByRole("combobox", { name: "Aplicado a" });
    expect(appliedTo).toHaveValue("ds_1"); // the active dataset at first
    expect(screen.getByText(/Código del pipeline «limpieza» aplicado al archivo de origen de ventas/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Generado · limpieza" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.sort_rows()"));
    expect(editorText(/Script Python/)).toContain("limpieza @ ventas");
    expect(pipelineCalls(api, "code").at(-1)).toBe("/api/pipelines/pl_1/code?dataset=ds_1&language=broom");
    // the steps column lists the pipeline's steps, from the source of the dataset
    await waitFor(() => expect(stepButtons()).toHaveLength(4));
    expect(stepButtons()[0]).toHaveTextContent("Origen de ventas");
    expect(stepButtons()[3]).toHaveAttribute("aria-current", "step");
    expect(await screen.findByText("12.477 filas · 2 columnas (primeras 2)")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Primeras filas de limpieza" })).toBeInTheDocument();
    // the context section shows the file the pipeline reads
    expect(screen.getAllByText("C:\\Data\\ventas.csv").length).toBeGreaterThan(0);

    // another dataset's source
    await user.selectOptions(appliedTo, "clientes");
    await waitFor(() => expect(editorText(/Script Python/)).toContain("limpieza @ clientes"));
    expect(pipelineCalls(api, "code").at(-1)).toBe("/api/pipelines/pl_1/code?dataset=ds_2&language=broom");
    expect(screen.getByText("C:\\Data\\clientes.csv")).toBeInTheDocument();
    expect(await screen.findByRole("columnheader", { name: /region/ })).toBeInTheDocument();
    expect(stepButtons()[0]).toHaveTextContent("Origen de clientes");

    // an earlier state of the pipeline: its code, lines and data
    await user.click(stepButtons()[2]);
    await waitFor(() => expect(pipelineCalls(api, "code").at(-1)).toContain("&at=2"));
    await waitFor(() => expect(editorText(/Script Python/)).not.toContain("df.sort_rows()"));
    expect(screen.getByTestId("step-lines")).toHaveTextContent("Paso 2: línea 4 del código, marcada en el editor.");
    await waitFor(() => expect(pipelineCalls(api, "preview").at(-1)).toContain("dataset=ds_2&limit=50&at=2"));

    // nothing was saved: the datasets keep their steps and the project is not changed
    expect(api.project!.dirty).toBe(false);
    expect(api.project!.manifest.datasets.map((dataset) => dataset.steps.length)).toEqual([2, 0]);
    expect(api.calls.filter((call) => call.method !== "GET" && !call.url.includes("active-"))).toEqual([]);

    // back to the dataset's own steps
    await user.selectOptions(screen.getByRole("combobox", { name: "Origen del código" }), "Pasos de ventas");
    expect(await screen.findByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    expect(editorText(/Script Python/)).not.toContain("limpieza");
    expect(screen.queryByRole("combobox", { name: "Aplicado a" })).not.toBeInTheDocument();
  });

  it("exports a pipeline's notebook and saves its script", async () => {
    const { api, user } = setupPipeline();
    await user.selectOptions(await screen.findByRole("combobox", { name: "Origen del código" }), "limpieza");
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.sort_rows()"));

    await user.click(screen.getByRole("button", { name: "Exportar notebook…" }));
    let dialog = await screen.findByRole("dialog", { name: "Exportar como notebook de Jupyter" });
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("limpieza");
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByText(/\\scripts\\limpieza\.ipynb$/)).toBeInTheDocument();
    const exported = api.calls.find((call) => call.url === "/api/pipelines/pl_1/notebook")!;
    expect(exported.body).toEqual({ dataset_id: "ds_1", language: "broom", name: "limpieza", at: null });
    expect(api.calls.some((call) => call.url.includes("/datasets/ds_1/notebook"))).toBe(false);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Guardar como script…" }));
    dialog = await screen.findByRole("dialog", { name: "Guardar script" });
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("limpieza");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText(/\\scripts\\limpieza\.py$/)).toBeInTheDocument();
    const saved = api.calls.find((call) => call.url === "/api/scripts")!.body as Record<string, unknown>;
    expect(saved).toMatchObject({ name: "limpieza", language: "broom", dataset_id: "ds_1" });
    expect(String(saved.code)).toContain("df.sort_rows()");
  });

  it("offers no source choice when the project has no pipelines", async () => {
    setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));
    expect(screen.queryByRole("combobox", { name: "Origen del código" })).not.toBeInTheDocument();
  });
});
