import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCodeWorkspace } from "../code/store";
import i18n from "../i18n";
import { useHistoryView } from "./historyView";
import { useCleaningTab } from "../modules/data-cleaning/ModuleTabs";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { ENGINE_KEY, useWorkspaceDialogs } from "./store";

const PICKLE = "C:\\Data\\modelo.pkl";

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("es");
  useCleaningTab.setState({ tab: "data" });
  useHistoryView.setState({ view: null });
  useCodeWorkspace.setState(useCodeWorkspace.getInitialState(), true);
  useWorkspaceDialogs.setState({ dialog: { kind: "import" }, importFolder: "C:\\Data", defaultEngine: "auto" });
});

afterEach(() => vi.unstubAllGlobals());

async function open(file: string, extra: Parameters<typeof installFakeApi>[0] = {}) {
  const api = installFakeApi({ project: makeProject("Ventas"), ...extra });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  await user.dblClick(await screen.findByRole("button", { name: new RegExp(file.replace(".", "\\.")) }));
  const dialog = await screen.findByRole("dialog", { name: `Importar ${file}` });
  const sent = (what: string) => api.calls.filter((call) => call.url === `/api/datasets/${what}`).map((call) => call.body);
  return { api, user, dialog, sent };
}

describe("importing a pickle file", () => {
  it("reads nothing until the user trusts it", async () => {
    const { api, user, dialog, sent } = await open("modelo.pkl", { rowCounts: { [PICKLE]: { rows: 2, sample_rows: null } } });
    expect(within(dialog).getByText(/^Un archivo pickle puede ejecutar código al abrirse/)).toBeInTheDocument();
    expect(within(dialog).getByText("Se lee cuando confirmes que confías en él.")).toBeInTheDocument();
    const trust = within(dialog).getByRole("checkbox", { name: "Confío en este archivo" });
    expect(trust).not.toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Importar" })).toBeDisabled();
    // it is always copied, as Parquet, and it has no options of text or Excel files
    expect(within(dialog).queryByRole("checkbox", { name: /Copiar el archivo/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Separador")).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400)); // longer than the delay of a preview
    expect([...sent("import-preview"), ...sent("count-rows"), ...sent("import")]).toEqual([]);

    await user.click(trust);
    expect(await within(dialog).findByRole("columnheader", { name: "clave" })).toBeInTheDocument();
    expect(within(dialog).getByText("Se guarda como texto, porque mezcla valores de varios tipos: mezcla.")).toBeInTheDocument();
    expect(await within(dialog).findByText("de 2 filas")).toBeInTheDocument();
    expect(sent("import-preview")).toEqual([{ path: PICKLE, trusted: true }]);
    expect(sent("count-rows")).toEqual([{ path: PICKLE, trusted: true }]);

    await user.click(within(dialog).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent("import")).toEqual([{ path: PICKLE, copy: false, name: "modelo", engine: "auto", trusted: true }]);
    expect(api.project!.manifest.datasets[0].name).toBe("modelo");
    expect(await screen.findByText("modelo.parquet · copia de modelo.pkl")).toBeInTheDocument();
  });

  it("can be cancelled while it opens, and opened again", async () => {
    let finish = () => undefined as void;
    const running = new Promise<void>((resolve) => { finish = resolve; });
    const { user, dialog, sent, api } = await open("modelo.pkl", {
      own: { project: {}, library: {}, trusted: new Set(), running, stopNext: true,
             runs: [{ id: "r1", name: "modelo.pkl", kind: "pickle", limit: 600, elapsed: 3.2 }] },
    });
    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este archivo" }));
    expect(await within(dialog).findByText("Abriendo modelo.pkl · 3 s", {}, { timeout: 3000 })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancelar la apertura de modelo.pkl" }));
    expect(api.calls.filter((call) => call.url === "/api/custom/cancel").map((call) => call.body)).toEqual([{ run_id: "r1" }]);
    finish();
    expect(await within(dialog).findByText("«modelo.pkl» se canceló.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Abrir otra vez" }));
    expect(await within(dialog).findByRole("columnheader", { name: "clave" })).toBeInTheDocument();
    expect(within(dialog).queryByText("«modelo.pkl» se canceló.")).not.toBeInTheDocument();
    expect(sent("import-preview")).toHaveLength(2);
  });

  it("asks again for another file, and hides the data when the trust is taken back", async () => {
    const { user, dialog } = await open("modelo.pkl");
    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este archivo" }));
    await within(dialog).findByRole("columnheader", { name: "clave" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este archivo" }));
    expect(within(dialog).queryByRole("columnheader")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Importar" })).toBeDisabled();

    await user.click(within(dialog).getByRole("checkbox", { name: "Confío en este archivo" }));
    await user.click(within(dialog).getByRole("button", { name: "Atrás" }));
    await user.click(await screen.findByRole("button", { name: /ventas\.csv/ }));
    await user.dblClick(screen.getByRole("button", { name: /modelo\.pkl/ }));
    const again = await screen.findByRole("dialog", { name: "Importar modelo.pkl" });
    expect(within(again).getByRole("checkbox", { name: "Confío en este archivo" })).not.toBeChecked();
  });
});

describe("the engine of a dataset", () => {
  it("is chosen when importing and shown with its source", async () => {
    const { api, user, dialog, sent } = await open("ventas.csv");
    const engine = within(dialog).getByRole("combobox", { name: "Motor" });
    expect(engine).toHaveValue("auto");
    expect(
      within(dialog).getByText("Polars para los archivos Excel y para los demás de 50 MB o más; pandas para el resto."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/pickle/)).not.toBeInTheDocument();
    await user.selectOptions(engine, "Polars");
    await user.click(within(dialog).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(sent("import")).toEqual([expect.objectContaining({ engine: "polars" })]));
    expect(api.project!.manifest.datasets[0].engine).toBe("polars");
  });

  it("starts with the one of Home > Settings, which is remembered", async () => {
    installFakeApi();
    const user = userEvent.setup();
    useWorkspaceDialogs.setState({ dialog: null });
    const { unmount } = renderAt("/settings");
    const group = await screen.findByRole("group", { name: "Motor al importar" });
    expect(within(group).getByRole("radio", { name: "Automático" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "Polars" }));
    expect(localStorage.getItem(ENGINE_KEY)).toBe("polars");
    unmount();
    vi.unstubAllGlobals();
    useWorkspaceDialogs.setState({ dialog: { kind: "import" } });
    const { dialog } = await open("ventas.csv");
    expect(within(dialog).getByRole("combobox", { name: "Motor" })).toHaveValue("polars");
  });
});
