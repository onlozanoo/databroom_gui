import { EditorView } from "@codemirror/view";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectState } from "../../api/types";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useCodeView } from "./code/store";
import { useHistoryView } from "./history";

type Steps = ProjectState["manifest"]["datasets"][0]["steps"];

const STEPS: Steps = [
  { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} },
  { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
];

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
  useCodeView.setState({ tab: "data", panelOpen: false, language: "broom", drafts: {}, script: null, scriptFolder: null });
});

afterEach(() => vi.unstubAllGlobals());

function setup(steps: Steps = STEPS) {
  const project = makeProjectWithDataset("Ventas", steps);
  const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") }, nextStep: 10 });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
}

/** The text of the CodeMirror editor named ``name``. */
const editorText = (name: string | RegExp) => screen.getByRole("textbox", { name }).textContent ?? "";
const codeCalls = (api: ReturnType<typeof installFakeApi>) => api.calls.filter((call) => call.url.includes("/code?"));

/** Types into a CodeMirror editor the way a keystroke does (a user transaction at the end of the text). */
function typeInEditor(name: string | RegExp, text: string) {
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name }))!;
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });
}

describe("Code panel beside the table", () => {
  it("starts folded on narrow windows and shows the code of the steps when opened", async () => {
    const { api, user } = setup();
    await screen.findByRole("grid");
    expect(screen.queryByRole("region", { name: "Código" })).not.toBeInTheDocument();
    expect(codeCalls(api)).toHaveLength(0); // nothing generated while folded

    await user.click(screen.getByRole("button", { name: "Panel de código" }));
    const panel = await screen.findByRole("region", { name: "Código" });
    await waitFor(() => expect(editorText(/Script Python \(Databroom\) de ventas/)).toContain("df.remove_empty_rows()"));
    expect(screen.getByRole("textbox", { name: /Script Python/ })).toHaveAttribute("aria-readonly", "true");
    expect(localStorage.getItem("databroom.codePanel")).toBe("open");

    await user.selectOptions(within(panel).getByRole("combobox", { name: "Lenguaje" }), "r");
    await waitFor(() => expect(editorText(/Script R \(tidyverse\)/)).toContain("df.clean_columns()"));
    expect(codeCalls(api).at(-1)!.url).toBe("/api/datasets/ds_1/code?language=r");
    expect(localStorage.getItem("databroom.codeLanguage")).toBe("r");

    await user.click(within(panel).getByRole("button", { name: "Ocultar el panel de código" }));
    expect(screen.queryByRole("region", { name: "Código" })).not.toBeInTheDocument();
    expect(localStorage.getItem("databroom.codePanel")).toBe("closed");
  });

  it("follows the history: a new step regenerates the code, an earlier state is read only", async () => {
    useCodeView.setState({ panelOpen: true });
    const { user } = setup();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));

    await user.click(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" }));
    await waitFor(() => expect(editorText(/Script Python/)).not.toContain("df.remove_empty_rows()"));

    useHistoryView.setState({ view: { datasetId: "ds_1", at: 0 } });
    expect(await screen.findByText(/aún no tiene pasos/)).toBeInTheDocument();
  });

  it("says when a step cannot be written in the language", async () => {
    useCodeView.setState({ panelOpen: true, language: "tsql" });
    setup([{ id: "st_1", enabled: true, function: "edit_cells", args: [], kwargs: { edits: [] } }]);
    const notices = await screen.findByRole("list", { name: "Sobre este código" });
    expect(within(notices).getByText(/El paso 1 \(.+\) no se puede escribir en SQL Server/)).toBeInTheDocument();
  });
});

describe("Code tab", () => {
  it("edits the generated code without touching the steps and regenerates it", async () => {
    const { api, user } = setup();
    await screen.findByRole("grid");
    await user.click(screen.getByRole("tab", { name: "Código" }));
    expect(screen.getByRole("tab", { name: "Código" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.remove_empty_rows()"));

    typeInEditor(/Script Python/, "print('hecho')\n");
    expect(await screen.findByText(/Editado a mano/)).toBeInTheDocument();
    expect(editorText(/Script Python/)).toContain("print('hecho')");
    const writes = api.calls.filter((call) => call.method !== "GET");
    expect(writes).toHaveLength(0); // edits are never sent back to the steps

    // a history change after the edit: the draft is kept and marked as outdated
    await user.click(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" }));
    expect(await screen.findByText(/Los pasos cambiaron después de editar/)).toBeInTheDocument();
    expect(editorText(/Script Python/)).toContain("print('hecho')");

    await user.click(screen.getByRole("button", { name: "Regenerar" }));
    await waitFor(() => expect(editorText(/Script Python/)).not.toContain("print('hecho')"));
    expect(screen.queryByText(/Editado a mano/)).not.toBeInTheDocument();
  });

  it("is reached from Export > Code and with the arrow keys", async () => {
    const { user } = setup();
    await screen.findByRole("grid");
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Código…" }));
    expect(screen.getByRole("tab", { name: "Código" })).toHaveAttribute("aria-selected", "true");

    screen.getByRole("tab", { name: "Código" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Datos" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Datos" })).toHaveFocus();
  });

  it("saves the code as a project script, lists it, opens and saves it again", async () => {
    const { api, user } = setup();
    await screen.findByRole("grid");
    await user.click(screen.getByRole("tab", { name: "Código" }));
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.clean_columns()"));
    typeInEditor(/Script Python/, "# mío\n");

    await user.click(screen.getByRole("button", { name: "Guardar como script…" }));
    const dialog = await screen.findByRole("dialog", { name: "Guardar script" });
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("ventas");
    expect(within(dialog).getByText("Se guarda como <nombre>.py.")).toBeInTheDocument();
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
    await user.click(within(list).getByRole("button", { name: "Abrir el script ventas en la pestaña Código" }));
    expect(await screen.findByText("scripts/ventas.py")).toBeInTheDocument();
    expect(editorText("Script scripts/ventas.py")).toContain("# mío");
    expect(screen.getByRole("button", { name: "Guardar script" })).toBeDisabled();

    typeInEditor("Script scripts/ventas.py", "x = 1\n");
    expect(await screen.findByText(/cambios sin guardar/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Guardar script" }));
    await waitFor(() => expect(screen.queryByText(/cambios sin guardar/)).not.toBeInTheDocument());
    const last = api.calls.filter((call) => call.url === "/api/scripts").at(-1)!.body as Record<string, unknown>;
    expect(last).toMatchObject({ name: "ventas", language: "broom", overwrite: true });
    expect(last.code).toContain("x = 1");

    await user.click(screen.getByRole("button", { name: "Volver al código generado" }));
    await waitFor(() => expect(editorText(/Script Python/)).toContain("df.clean_columns()"));

    await user.click(within(list).getByRole("button", { name: "Quitar ventas de la lista (el archivo se conserva)" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Scripts" })).getByText("Sin elementos")));
  });
});
