import { EditorView } from "@codemirror/view";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectState } from "../../api/types";
import { useCodeWorkspace } from "../../code/store";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";

type Steps = ProjectState["manifest"]["datasets"][0]["steps"];

const STEPS: Steps = [
  { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} },
  { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
];

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useCodeWorkspace.setState({
    language: "broom", drafts: {}, at: {}, scripts: [], active: "generated", previewOpen: true, scriptFolder: null,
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

    const modules = screen.getByRole("navigation", { name: "Módulos" });
    await user.click(within(modules).getByRole("link", { name: "Código" }));
    expect(await screen.findByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Generado · ventas" })).toHaveAttribute("aria-selected", "true");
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
    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas" }));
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

    await user.click(screen.getByRole("button", { name: "Cerrar ventas" }));
    expect(screen.queryByRole("tab", { name: "ventas" })).not.toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas" }));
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
    expect(within(list).getByRole("button", { name: "Abrir el script limpieza" })).toBeDisabled();
    expect(screen.getByText("Abre el módulo Código desde Módulos para editar los scripts.")).toBeInTheDocument();
  });
});
