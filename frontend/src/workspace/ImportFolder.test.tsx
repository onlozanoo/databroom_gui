import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FolderFile } from "../api/types";
import { useCodeWorkspace } from "../code/store";
import i18n from "../i18n";
import { useCleaningTab } from "../modules/data-cleaning/ModuleTabs";
import { installFakeApi, makeProject, type FakeFile } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { choiceOptions, defaultChoice, defaultNames, importRequest, otherSeparator } from "./folderImport";
import { useHistoryView } from "./historyView";
import { useWorkspaceDialogs } from "./store";

const FILES: FakeFile[] = [
  { relative_path: "enero.csv", file_type: "csv", sep: ";" },
  { relative_path: "febrero.csv", file_type: "csv", sep: ";" },
  { relative_path: "marzo.csv", file_type: "csv", sep: "," },
  { relative_path: "libro.xlsx", file_type: "excel" },
  { relative_path: "modelo.pkl", file_type: "pickle" },
  { relative_path: "2025/enero.csv", file_type: "csv", sep: ";" },
];
const at = (name: string) => `C:\\Data\\${name}`;

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("es");
  useCleaningTab.setState({ tab: "data" });
  useHistoryView.setState({ view: null });
  useCodeWorkspace.setState(useCodeWorkspace.getInitialState(), true);
  useWorkspaceDialogs.setState({ dialog: { kind: "import" }, importFolder: "C:\\Data", defaultEngine: "auto" });
});

afterEach(() => vi.unstubAllGlobals());

async function open(extra: Parameters<typeof installFakeApi>[0] = {}) {
  const api = installFakeApi({ project: makeProject("Ventas"), folderFiles: { "C:\\Data": FILES }, ...extra });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  await screen.findByRole("button", { name: /ventas\.csv/ }); // the folder is listed
  await user.click(screen.getByRole("button", { name: "Importar toda la carpeta…" }));
  const dialog = await screen.findByRole("dialog", { name: "Importar una carpeta" });
  await within(dialog).findByRole("region", { name: "Archivos encontrados" });
  const sent = (what: string) =>
    api.calls.filter((call) => call.url === `/api/datasets/${what}`).map((call) => call.body as Record<string, unknown>);
  return { api, user, dialog, sent };
}

const box = (dialog: HTMLElement, name: string) => within(dialog).getByRole("checkbox", { name });

async function next(user: ReturnType<typeof userEvent.setup>, files: number) {
  await user.click(screen.getByRole("button", { name: "Siguiente" }));
  return screen.findByRole("dialog", { name: `Importar ${files} archivo${files === 1 ? "" : "s"}` });
}

const tree = (dialog: HTMLElement) => within(within(dialog).getByRole("list", { name: "Archivos para importar" }));

describe("choosing the files of a folder", () => {
  it("starts with all of them but the pickles, and those already in the project", async () => {
    const project = makeProject("Ventas");
    project.manifest.sources.marzo = { path: at("marzo.csv"), storage: "linked", file_type: "csv" };
    const { dialog } = await open({ project });
    expect(box(dialog, "enero.csv")).toBeChecked();
    expect(box(dialog, "libro.xlsx")).toBeChecked();
    expect(box(dialog, "modelo.pkl")).not.toBeChecked();
    expect(box(dialog, "marzo.csv")).not.toBeChecked();
    expect(within(dialog).getByText("En el proyecto")).toBeInTheDocument();
    expect(within(dialog).getByText(/^3 de 5 archivos elegidos · /)).toBeInTheDocument();
    expect(within(dialog).getByText(/^Los archivos pickle pueden ejecutar código/)).toBeInTheDocument();
  });

  it("looks in the subfolders when asked, and filters by name and type", async () => {
    const { user, dialog } = await open();
    expect(within(dialog).queryByRole("checkbox", { name: "2025/enero.csv" })).not.toBeInTheDocument();
    await user.click(box(dialog, "marzo.csv")); // a choice is kept when the list changes
    await user.click(box(dialog, "Incluir subcarpetas"));
    expect(await within(dialog).findByRole("checkbox", { name: "2025/enero.csv" })).toBeChecked();
    expect(box(dialog, "marzo.csv")).not.toBeChecked();

    await user.type(within(dialog).getByRole("searchbox", { name: "Filtrar por nombre" }), "ENERO");
    expect(within(dialog).getAllByRole("row")).toHaveLength(3); // with the header
    await user.click(box(dialog, "Elegir todos los archivos mostrados")); // only the ones shown
    expect(box(dialog, "enero.csv")).not.toBeChecked();
    await user.clear(within(dialog).getByRole("searchbox"));
    expect(box(dialog, "febrero.csv")).toBeChecked();
    expect(box(dialog, "Elegir todos los archivos mostrados")).toBePartiallyChecked();
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Tipo de archivo" }), "Excel (1)");
    expect(within(dialog).getAllByRole("row")).toHaveLength(2);
    await user.click(box(dialog, "libro.xlsx"));
    expect(within(dialog).getByText(/^1 de 6 archivos elegidos/)).toBeInTheDocument();
  });

  it("goes back to the file browser, and says when there is nothing to import", async () => {
    const { user, dialog } = await open({ folderFiles: { "C:\\Data": FILES.slice(0, 1) } });
    await user.click(box(dialog, "enero.csv"));
    expect(within(dialog).getByRole("button", { name: "Siguiente" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Atrás" }));
    expect(await screen.findByRole("dialog", { name: "Importar datos" })).toBeInTheDocument();
    vi.unstubAllGlobals();
    installFakeApi({ project: makeProject("Ventas") });
    await user.click(await screen.findByRole("button", { name: "Importar toda la carpeta…" }));
    expect(await screen.findByText(/^Aquí no hay archivos que se puedan importar/)).toBeInTheDocument();
  });
});

describe("how the files of a folder are read", () => {
  it("one configuration for all the files of a type", async () => {
    const { api, user, dialog, sent } = await open();
    await user.click(box(dialog, "marzo.csv"));
    const configure = await next(user, 3);
    expect(within(configure).getByRole("heading", { name: "Todos los archivos de texto delimitado" })).toBeInTheDocument();
    // the two are separated by ";": the preview offers it for all of them
    await user.click(await within(configure).findByRole("button", { name: "Usar" }));
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toHaveValue(";");
    expect(await within(configure).findByRole("columnheader", { name: "amount" })).toBeInTheDocument();
    await user.selectOptions(within(configure).getByRole("combobox", { name: "Codificación" }), "latin-1");
    await user.click(tree(configure).getByRole("button", { name: /^Excel/ }));
    await user.selectOptions(await within(configure).findByRole("combobox", { name: "Hoja" }), "Notas");

    await user.click(within(configure).getByRole("button", { name: "Importar 3 archivos" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const text = { copy: false, engine: "auto", sep: ";", encoding: "latin-1" };
    expect(sent("import")).toEqual([
      { ...text, path: at("enero.csv"), name: "enero", activate: true },
      { ...text, path: at("febrero.csv"), name: "febrero", activate: false },
      { path: at("libro.xlsx"), name: "libro", copy: false, engine: "auto", sheet: "Notas", activate: false },
    ]);
    expect(api.project!.manifest.datasets.map((dataset) => dataset.name)).toEqual(["enero", "febrero", "libro"]);
    expect(api.project!.manifest.ui.active_dataset).toBe("ds_1"); // the first one is shown
    expect(sent("count-rows")).toEqual([]); // the rows of a shared configuration are not of one file
  });

  it("and any file with its own", async () => {
    const { user, dialog, sent } = await open();
    await user.click(box(dialog, "libro.xlsx"));
    const configure = await next(user, 3);
    await user.selectOptions(within(configure).getByRole("combobox", { name: "Separador" }), ";");
    // now it is marzo.csv that does not fit
    expect(await tree(configure).findByRole("button", { name: "marzo.csv Parece separado de otra forma" })).toBeInTheDocument();
    await user.click(tree(configure).getByRole("button", { name: /^marzo\.csv/ }));
    expect(within(configure).getByRole("radio", { name: "Como todos los de texto delimitado" })).toBeChecked();
    expect(within(configure).queryByRole("combobox", { name: "Separador" })).not.toBeInTheDocument();
    await user.click(within(configure).getByRole("button", { name: "Usarlo solo en este archivo" }));
    expect(within(configure).getByRole("radio", { name: "Con opciones propias" })).toBeChecked();
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toHaveValue(",");
    await user.selectOptions(within(configure).getByRole("combobox", { name: "Motor" }), "polars");
    await user.type(within(configure).getByRole("textbox", { name: "Nombre del dataset" }), "Marzo 2025");
    expect(tree(configure).getByRole("button", { name: "marzo.csv propias" })).toBeInTheDocument();

    await user.click(tree(configure).getByRole("button", { name: /^Texto delimitado/ }));
    expect(within(configure).getByText("Estas opciones se usan para todos menos 1 archivo, que tiene las suyas.")).toBeInTheDocument();
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toHaveValue(";"); // the shared ones did not change
    await user.click(within(configure).getByRole("button", { name: "Importar 3 archivos" }));
    await waitFor(() => expect(sent("import")).toHaveLength(3));
    expect(sent("import").map(({ name, sep, engine }) => [name, sep, engine])).toEqual([
      ["enero", ";", "auto"], ["febrero", ";", "auto"], ["Marzo 2025", ",", "polars"]]);
  });

  it("gives each file its separator when they are mixed, and takes its options back", async () => {
    const { user } = await open();
    const configure = await next(user, 4);
    expect(await within(configure).findByText("2 archivos parecen separados de otra forma: enero.csv, febrero.csv.")).toBeInTheDocument();
    await user.click(within(configure).getByRole("button", { name: "Usar en cada uno el separador detectado" }));
    expect(tree(configure).getByRole("button", { name: "enero.csv propias" })).toBeInTheDocument();
    expect(tree(configure).getByRole("button", { name: "febrero.csv propias" })).toBeInTheDocument();
    expect(within(configure).queryByText(/parecen separados/)).not.toBeInTheDocument();
    await user.click(tree(configure).getByRole("button", { name: /^enero/ }));
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toHaveValue(";");
    const shared = within(configure).getByRole("radio", { name: "Como todos los de texto delimitado" });
    await user.click(shared);
    expect(tree(configure).getByRole("button", { name: "enero.csv Parece separado de otra forma" })).toBeInTheDocument();
    expect(shared).toHaveFocus(); // the keyboard goes on from there
    await user.keyboard("{ArrowDown}");
    expect(within(configure).getByRole("radio", { name: "Con opciones propias" })).toHaveFocus();
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toHaveValue(""); // the shared ones, to start
  });

  it("says which files have options left to complete", async () => {
    const { user, dialog } = await open();
    await user.click(box(dialog, "libro.xlsx"));
    const configure = await next(user, 3);
    await user.click(tree(configure).getByRole("button", { name: /^marzo/ }));
    await user.click(within(configure).getByRole("radio", { name: "Con opciones propias" }));
    await user.selectOptions(within(configure).getByRole("combobox", { name: "Separador" }), "custom");
    await user.click(tree(configure).getByRole("button", { name: /^Texto delimitado/ }));
    expect(within(configure).getByText("Faltan opciones por completar.")).toBeInTheDocument();
    expect(within(configure).getByRole("button", { name: "Importar 3 archivos" })).toBeDisabled();
    await user.click(tree(configure).getByRole("button", { name: "marzo.csv propias Le faltan opciones por completar" }));
    await user.type(within(configure).getByRole("textbox", { name: "Separador personalizado" }), "~");
    expect(within(configure).getByRole("button", { name: "Importar 3 archivos" })).toBeEnabled();
  });

  it("rows of every file, chosen once", async () => {
    const { user, dialog, sent } = await open({ folderFiles: { "C:\\Data": FILES.slice(2, 3) } });
    expect(box(dialog, "marzo.csv")).toBeChecked();
    const configure = await next(user, 1);
    expect(within(configure).getByText(/^Todas\. Un archivo con más de 1\.000\.000 de filas/)).toBeInTheDocument();
    await user.selectOptions(within(configure).getByRole("combobox", { name: "Filas de cada archivo" }), "Elegir…");
    const rows = within(configure).getByRole("textbox", { name: "Número de filas" });
    await user.clear(rows);
    expect(within(configure).getByRole("button", { name: "Importar 1 archivo" })).toBeDisabled();
    await user.type(rows, "500");
    await user.click(within(configure).getByRole("radio", { name: "Últimas" }));
    await user.click(within(configure).getByRole("button", { name: "Importar 1 archivo" }));
    await waitFor(() => expect(sent("import")).toEqual([expect.objectContaining({ sample: { rows: 500, take: "last" } })]));
  });

  it("does not read a pickle until it is trusted", async () => {
    const { user, dialog, sent } = await open({ folderFiles: { "C:\\Data": FILES.slice(3, 5) } });
    await user.click(box(dialog, "modelo.pkl"));
    const configure = await next(user, 2);
    expect(within(configure).getByText("Falta confirmar que confías en un archivo pickle. Para dejarlo fuera, vuelve atrás.")).toBeInTheDocument();
    expect(within(configure).getByRole("button", { name: "Importar 2 archivos" })).toBeDisabled();
    await user.click(tree(configure).getByRole("button", { name: /^Pickle/ }));
    await new Promise((resolve) => setTimeout(resolve, 400)); // longer than the delay of a preview
    expect(sent("import-preview").filter((body) => String(body.path).endsWith(".pkl"))).toEqual([]);
    await user.click(within(configure).getByRole("checkbox", { name: "Confío en este archivo" }));
    expect(await within(configure).findByRole("columnheader", { name: "clave" })).toBeInTheDocument();
    await user.click(within(configure).getByRole("button", { name: "Importar 2 archivos" }));
    await waitFor(() => expect(sent("import")).toHaveLength(2));
    expect(sent("import")[1]).toEqual({ path: at("modelo.pkl"), name: "modelo", copy: false, engine: "auto", trusted: true, activate: false });
  });
});

describe("importing the files of a folder", () => {
  it("one that fails does not stop the others, and can be tried again", async () => {
    const { api, user, dialog, sent } = await open({ importErrors: { [at("febrero.csv")]: "Error tokenizing data" } });
    await user.click(box(dialog, "libro.xlsx"));
    const configure = await next(user, 3);
    await user.click(within(configure).getByRole("button", { name: "Importar 3 archivos" }));
    expect(await within(configure).findByText(/^Un archivo no se pudo importar/)).toBeInTheDocument();
    expect(within(configure).getByRole("alert")).toHaveTextContent("Error tokenizing data"); // the file that failed is shown
    expect(within(configure).getByRole("heading", { name: "febrero.csv" })).toBeInTheDocument();
    expect(tree(configure).getByRole("button", { name: "enero.csv Importado" })).toBeDisabled();
    expect(tree(configure).getByRole("button", { name: "febrero.csv No se pudo importar" })).toBeEnabled();
    expect(api.project!.manifest.datasets).toHaveLength(2);

    api.importErrors = {};
    await user.click(within(configure).getByRole("radio", { name: "Con opciones propias" }));
    await user.click(within(configure).getByRole("button", { name: "Importar 1 archivo" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent("import").map((body) => [body.name, body.activate])).toEqual([
      ["enero", true], ["febrero", false], ["marzo", false], ["febrero", false]]);
  });

  it("can be stopped between two files, and go on", async () => {
    let finish = () => undefined as void;
    const importing = new Promise<void>((resolve) => { finish = resolve; });
    const { api, user, dialog, sent } = await open({ importing });
    await user.click(box(dialog, "libro.xlsx"));
    const configure = await next(user, 3);
    await user.click(within(configure).getByRole("checkbox", { name: "Copiar los archivos al proyecto" }));
    await user.click(within(configure).getByRole("button", { name: "Importar 3 archivos" }));
    expect(await within(configure).findByText("Importando 1 de 3: enero.csv")).toBeInTheDocument();
    expect(within(configure).getByRole("combobox", { name: "Separador" })).toBeDisabled();
    await user.click(within(configure).getByRole("button", { name: "Detener" }));
    finish();
    const rest = await within(configure).findByRole("button", { name: "Importar 2 archivos" });
    expect(sent("import")).toHaveLength(1);
    expect(api.project!.manifest.datasets).toHaveLength(1);
    await user.click(rest);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent("import").map((body) => [body.name, body.copy])).toEqual([["enero", true], ["febrero", true], ["marzo", true]]);
  });
});

describe("the request of each file", () => {
  const file = (relative: string, type = "csv"): FolderFile => ({
    name: relative.split("/").pop()!, path: `/d/${relative}`, relative_path: relative, file_type: type, size: 1, modified: 0,
  });

  it("names files that share it by their subfolder, then by their extension", () => {
    const files = [file("a.csv"), file("sub/a.csv"), file("b.csv"), file("b.xlsx", "excel"), file("sin.punto.csv"), file("x/A.csv")];
    expect(Object.values(defaultNames(files))).toEqual(["a", "sub - a", "b (csv)", "b (xlsx)", "sin.punto", "x - A"]);
  });

  it("is not made with options that are not valid", () => {
    const choice = defaultChoice("auto");
    const rest = { name: "a", copy: false, activate: true };
    expect(importRequest(file("a.csv"), choice, false, rest)).toEqual({ path: "/d/a.csv", ...rest, engine: "auto" });
    expect(importRequest(file("a.csv"), { ...choice, sep: "ab" }, false, rest)).toBeNull();
    expect(choiceOptions("csv", { ...choice, sep: "\\t" }, false)).toEqual({ sep: "\t" });
    expect(choiceOptions("csv", { ...choice, request: null }, false)).toBeNull();
    expect(choiceOptions("pickle", choice, false)).toBeNull();
    // options of another type do not reach a file
    expect(choiceOptions("parquet", { ...choice, sep: ";", sheet: "x" }, false)).toEqual({});
  });

  it("knows when a file has another separator", () => {
    const choice = defaultChoice("auto");
    expect(otherSeparator(choice, { separator: ",", detected: ";" })).toBe(";");
    expect(otherSeparator({ ...choice, sep: ";" }, { separator: ",", detected: ";" })).toBeNull();
    expect(otherSeparator({ ...choice, sep: ";" }, { separator: ",", detected: null })).toBeNull();
    expect(otherSeparator({ ...choice, sep: "ab" }, { separator: ",", detected: ";" })).toBeNull();
    expect(otherSeparator(choice, undefined)).toBeNull();
  });
});
