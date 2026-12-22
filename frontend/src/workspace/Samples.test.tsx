import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FullRun, ProjectState, SampleStatus } from "../api/types";
import { useCodeWorkspace } from "../code/store";
import i18n from "../i18n";
import { useCleaningTab } from "../modules/data-cleaning/ModuleTabs";
import { useHistoryView } from "./historyView";
import { installFakeApi, makePreview, makeProject, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { nearestStop, newSeed, parseRows, parseSeed, readDraft, sliderStops, type SampleDraft } from "./sampleDraft";
import { SampleRows } from "./SampleRows";
import { useWorkspaceDialogs } from "./store";

const TOTAL = 5_000_000;
const FILE = "C:\\Data\\ventas.csv";
const STEP = { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} };

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useCleaningTab.setState({ tab: "data" });
  useHistoryView.setState({ view: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null, exportFolder: null });
  useCodeWorkspace.setState(useCodeWorkspace.getInitialState(), true);
});

afterEach(() => vi.unstubAllGlobals());

describe("rows written by hand", () => {
  it("accepts whole numbers with or without thousands separators", () => {
    for (const text of ["137500", "137.500", "137,500", "137 500", "137\u00a0500", "137\u202f500", " 137500 "]) {
      expect(parseRows(text), text).toBe(137_500);
    }
    expect(parseRows("1.234.567")).toBe(1_234_567);
    for (const text of ["", "abc", "1.5", "-5", "12.34", "1.234,567", "1e5", "137.50", "99999999999999999999"]) {
      expect(parseRows(text), text).toBeNull();
    }
  });

  it("means every row from the total on, or with the word for all", () => {
    const read = (text: string, total: number | null = TOTAL) => readDraft({ text, take: "last", seed: "" }, total, "Todas");
    expect(read("4.999.999")).toEqual({ rows: 4_999_999, take: "last" });
    for (const text of ["5.000.000", "9000000", "todas"]) expect(read(text)).toEqual({ rows: 0, take: "last" });
    expect(read("0")).toBeNull();
    expect(read("")).toBeNull();
    expect(read("9000000", null)).toEqual({ rows: 9_000_000, take: "last" });
  });

  it("has slider stops under the total and finds the nearest one", () => {
    const stops = sliderStops(TOTAL);
    expect(stops).toEqual([10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000]);
    expect(stops[nearestStop(137_500, stops)]).toBe(100_000);
    expect(nearestStop(0, stops)).toBe(stops.length);
    expect(sliderStops(12_480)).toEqual([100, 1_000, 10_000]);
    expect(sliderStops(40)).toEqual([5, 10, 25]);
    expect(sliderStops(3)).toEqual([]);
  });

  it("needs a valid seed only for random rows", () => {
    for (const [text, seed] of [["42", 42], [" 0 ", 0], ["2147483647", 2_147_483_647]] as const) {
      expect(parseSeed(text), text).toBe(seed);
    }
    for (const text of ["", "abc", "-1", "1.5", "1e3", "99999999999999999999"]) expect(parseSeed(text), text).toBeNull();
    const read = (take: SampleDraft["take"], seed: string, text = "100") => readDraft({ text, take, seed }, TOTAL, "Todas");
    expect(read("random", "42")).toEqual({ rows: 100, take: "random", seed: 42 });
    expect(read("random", "x")).toBeNull();
    expect(read("random", "x", "Todas")).toEqual({ rows: 0, take: "random" });
    expect(read("first", "x")).toEqual({ rows: 100, take: "first" });
    expect(parseSeed(newSeed())).not.toBeNull();
  });
});

describe("SampleRows", () => {
  function Harness({ start, total = TOTAL }: { start: SampleDraft; total?: number | null }) {
    const [value, setValue] = useState(start);
    return <SampleRows total={total} value={value} onChange={setValue} />;
  }
  const setup = (text = "100.000", total: number | null = TOTAL) => {
    render(<Harness start={{ text, take: "first", seed: "42" }} total={total} />);
    return {
      user: userEvent.setup(),
      slider: screen.getByRole("slider", { name: "Número de filas (control deslizante)" }) as HTMLInputElement,
      box: screen.getByRole("textbox", { name: "Número de filas" }) as HTMLInputElement,
    };
  };

  it("moving the slider writes the number in the box, up to all the rows", () => {
    const { slider, box } = setup();
    expect(slider).toHaveValue("2");
    expect(slider).toHaveAttribute("aria-valuetext", "100.000");
    fireEvent.change(slider, { target: { value: "5" } });
    expect(box).toHaveValue("1.000.000");
    fireEvent.change(slider, { target: { value: "7" } });
    expect(box).toHaveValue("5.000.000");
    expect(slider).toHaveAttribute("aria-valuetext", "5.000.000");
    expect(screen.getByText("Se cargan todas las filas del archivo. Con menos, puedes elegir cuáles.")).toBeInTheDocument();
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled(); // it makes no difference
  });

  it("typing moves the slider to the nearest stop and keeps the number as typed", async () => {
    const { user, slider, box } = setup();
    await user.clear(box);
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Escribe un número entero de filas, 1 o más.")).toBeInTheDocument();
    await user.type(box, "137500");
    expect(box).toHaveValue("137500");
    expect(box).toHaveAttribute("aria-invalid", "false");
    expect(slider).toHaveValue("2");
    await user.clear(box);
    await user.type(box, "9000000");
    expect(box).toHaveValue("9000000");
    expect(slider).toHaveValue("7");
  });

  it("chooses the first, the last or random rows, and says what each one is", async () => {
    const { user } = setup();
    const group = screen.getByRole("radiogroup", { name: "Qué filas" });
    expect(within(group).getByRole("radio", { name: "Primeras" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "Al azar" }));
    expect(screen.getByText(/Filas repartidas por todo el archivo/)).toBeInTheDocument();
    await user.keyboard("{ArrowUp}");
    expect(within(group).getByRole("radio", { name: "Últimas" })).toBeChecked();
    expect(screen.getByText(/^Las últimas filas del archivo/)).toBeInTheDocument();
    expect(screen.getByText("Exportar datos o código usa siempre todas las filas.")).toBeInTheDocument();
  });

  it("asks for the seed of random rows only, and can suggest another one", async () => {
    const { user } = setup();
    expect(screen.queryByRole("textbox", { name: "Semilla" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Al azar" }));
    const seed = screen.getByRole("textbox", { name: "Semilla" });
    expect(seed).toHaveValue("42");
    expect(seed).toHaveAccessibleDescription(/salen siempre las mismas filas/);
    await user.clear(seed);
    expect(seed).toHaveAttribute("aria-invalid", "true");
    expect(seed).toHaveAccessibleDescription("Escribe un número entero, 0 o más.");
    await user.click(screen.getByRole("button", { name: "Otra" }));
    expect((seed as HTMLInputElement).value).toMatch(/^\d{1,6}$/);
    await user.click(screen.getByRole("radio", { name: "Primeras" }));
    expect(screen.queryByRole("textbox", { name: "Semilla" })).not.toBeInTheDocument();
  });

  it("a file with very few rows has only the box", async () => {
    const { user, slider, box } = setup("3", 3);
    expect(slider).toBeDisabled();
    await user.clear(box);
    await user.type(box, "2");
    expect(slider).toHaveAttribute("aria-valuetext", "2");
    expect(screen.getByRole("radio", { name: "Primeras" })).toBeEnabled();
  });

  it("works without knowing the total", () => {
    const { slider, box } = setup("10.000", null);
    expect(screen.getByText("total desconocido")).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: slider.max } });
    expect(box).toHaveValue("Todas");
  });
});

describe("choosing the rows when importing", () => {
  const open = async (rows: number | null, sample_rows: number | null, extra: Parameters<typeof installFakeApi>[0] = {}) => {
    const api = installFakeApi({ project: makeProject("Ventas"), rowCounts: { [FILE]: { rows, sample_rows } }, ...extra });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click((await screen.findAllByRole("button", { name: "Importar datos" }))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: /^Data/ }));
    await user.click(await within(dialog).findByRole("button", { name: /ventas\.csv/ }));
    await user.click(within(dialog).getByRole("button", { name: "Siguiente" }));
    const imported = () => api.calls.find((call) => call.url === "/api/datasets/import")?.body as Record<string, unknown>;
    return { api, user, imported, settings: await screen.findByRole("dialog", { name: "Importar ventas.csv" }) };
  };

  it("suggests the sample of the backend and sends the rows chosen", async () => {
    const { user, imported, settings } = await open(TOTAL, 100_000);
    const box = await within(settings).findByRole("textbox", { name: "Número de filas" });
    await waitFor(() => expect(box).toHaveValue("100.000"));
    expect(within(settings).getByText("de 5.000.000 filas")).toBeInTheDocument();
    await user.clear(box);
    expect(within(settings).getByRole("button", { name: "Importar" })).toBeDisabled();
    await user.type(box, "137500");
    await user.click(within(settings).getByRole("radio", { name: "Últimas" }));
    await user.click(within(settings).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(imported()).toMatchObject({ sample: { rows: 137_500, take: "last" } }));
    expect(await screen.findByRole("button", { name: "Muestra: últimas 137.500 de 5.000.000 filas" })).toBeInTheDocument();
  });

  it.each([
    [1_000_000, "1.000.000", "de 1.000.000 filas"],
    [12_480, "12.480", "de 12.480 filas"],
    [40, "40", "de 40 filas"],
    [0, "Todas", "de 0 filas"],
    [null, "Todas", "total desconocido"],
  ])("a file with %s rows shows them all chosen by default", async (rows, text, total) => {
    const { user, imported, settings } = await open(rows, null);
    expect(await within(settings).findByText(total)).toBeInTheDocument();
    expect(within(settings).getByRole("textbox", { name: "Número de filas" })).toHaveValue(text);
    expect(within(settings).getByText("Se cargan todas las filas del archivo. Con menos, puedes elegir cuáles.")).toBeInTheDocument();
    await user.click(within(settings).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(imported()).toBeDefined());
    expect(imported()).not.toHaveProperty("sample"); // not touched: the backend opens what it suggested
    expect(await screen.findByRole("columnheader", { name: /^amount/ })).toBeInTheDocument();
    expect(screen.queryByText(/^Muestra:/)).not.toBeInTheDocument(); // in the status bar
    expect(screen.queryByRole("button", { name: /^Muestra:/ })).not.toBeInTheDocument();
  });

  it("opens a small file with the random rows of a seed", async () => {
    const { user, imported, settings } = await open(12_480, null);
    await within(settings).findByText("de 12.480 filas");
    const box = within(settings).getByRole("textbox", { name: "Número de filas" });
    await user.clear(box);
    await user.type(box, "500");
    await user.click(within(settings).getByRole("radio", { name: "Al azar" }));
    const seed = within(settings).getByRole("textbox", { name: "Semilla" });
    expect((seed as HTMLInputElement).value).toMatch(/^\d+$/); // one is suggested
    await user.clear(seed);
    expect(within(settings).getByRole("button", { name: "Importar" })).toBeDisabled();
    await user.type(seed, "42");
    await user.click(within(settings).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(imported()).toMatchObject({ sample: { rows: 500, take: "random", seed: 42 } }));
    await user.click(await screen.findByRole("button", { name: "Muestra: 500 filas al azar de 12.480" }));
    expect(screen.getByText("Semilla: 42")).toBeInTheDocument();
  });

  it("another sheet starts again with all its rows", async () => {
    const book = "C:\\Data\\libro.xlsx";
    const api = installFakeApi({ project: makeProject("Ventas"), rowCounts: {
      [book]: { rows: 900, sample_rows: null }, [`${book}|Notas`]: { rows: 2000, sample_rows: null } } });
    const user = userEvent.setup();
    useWorkspaceDialogs.setState({ dialog: { kind: "import" }, importFolder: "C:\\Data" });
    renderAt("/m/data-cleaning");
    await user.dblClick(await screen.findByRole("button", { name: /libro\.xlsx/ }));
    const settings = await screen.findByRole("dialog", { name: "Importar libro.xlsx" });
    await within(settings).findByText("de 900 filas");
    const box = within(settings).getByRole("textbox", { name: "Número de filas" });
    await user.clear(box);
    await user.type(box, "900");
    await within(settings).findByRole("option", { name: "Notas" });
    await user.selectOptions(within(settings).getByLabelText("Hoja"), "Notas");
    expect(within(settings).getByText("Contando las filas del archivo…")).toBeInTheDocument(); // not the 900 of the other
    expect(await within(settings).findByText("de 2000 filas")).toBeInTheDocument();
    expect(box).toHaveValue("2000");
    await user.click(within(settings).getByRole("button", { name: "Importar" }));
    const imported = () => api.calls.find((call) => call.url === "/api/datasets/import")?.body;
    await waitFor(() => expect(imported()).toMatchObject({ sheet: "Notas" }));
    expect(imported()).not.toHaveProperty("sample"); // the 900 rows were of the other sheet
  });

  it("shows the choice from the start and can import before the rows are counted", async () => {
    const { user, imported, settings } = await open(TOTAL, 100_000, { counting: new Promise<void>(() => {}) });
    expect(within(settings).getByRole("group", { name: "Filas para trabajar" })).toBeInTheDocument();
    expect(within(settings).getByText("Contando las filas del archivo…")).toBeInTheDocument();
    expect(within(settings).getByRole("slider")).toBeDisabled();
    await user.click(within(settings).getByRole("button", { name: "Importar" }));
    await waitFor(() => expect(imported()).toBeDefined());
    expect(imported()).not.toHaveProperty("sample"); // the app decides when it knows them
  });
});

describe("a dataset that works on a sample", () => {
  const FAILING: FullRun = {
    rows: 4_000_000, columns: 2, source_rows: TOTAL,
    issue: { index: 0, function: "clean_columns", message: "Unable to parse string 'n/d'" },
  };
  const setup = (sample: Partial<SampleStatus> = {}, extra: Parameters<typeof installFakeApi>[0] = {}, path = "/m/data-cleaning") => {
    const status: SampleStatus = { rows: 100_000, take: "first", editable: true, full: null, ...sample };
    const project: ProjectState = makeProjectWithDataset("Ventas", [{ ...STEP }]);
    project.manifest.datasets[0].sample = { rows: status.rows, take: status.take };
    project.samples = { ds_1: status };
    const api = installFakeApi({
      project, previews: { ds_1: { ...makePreview("ds_1"), total_rows: 100_000 } },
      rowCounts: { [FILE]: { rows: TOTAL, sample_rows: 100_000 } }, ...extra,
    });
    renderAt(path);
    return { api, user: userEvent.setup() };
  };
  const noticeTab = () => screen.findByRole("button", { name: /^Muestra: / });
  /** The box of the notice, opened from its tab if it is closed. */
  const notice = async () => {
    const tab = await noticeTab();
    if (tab.getAttribute("aria-expanded") === "false") fireEvent.click(tab);
    return screen.findByRole("region", { name: "Muestra del dataset" });
  };

  it.each([
    ["first", "Muestra: primeras 100.000 de 5.000.000 filas", "Muestra: primeras 100.000 filas"],
    ["last", "Muestra: últimas 100.000 de 5.000.000 filas", "Muestra: últimas 100.000 filas"],
    ["random", "Muestra: 100.000 filas al azar de 5.000.000", "Muestra: 100.000 filas al azar"],
  ] as const)("says which rows are shown (%s)", async (take, full, short) => {
    const { user } = setup({ take, editable: take === "first" });
    expect(await within(await notice()).findByText(full)).toBeInTheDocument();
    expect(screen.getByTestId("sample")).toHaveTextContent(short);
    await user.click(await screen.findByRole("tab", { name: "Perfil" }));
    expect(await screen.findByText(new RegExp(`^Aproximado: calculado con 100.000 filas de la muestra`))).toHaveTextContent(
      short.replace("Muestra: ", ""),
    );
    expect(await notice()).toBeInTheDocument();
  });

  it("processes every row and tells how the result differs", async () => {
    let finish = () => {};
    const { user } = setup({}, {
      processing: new Promise<void>((resolve) => { finish = resolve; }),
      fullRuns: { ds_1: {
        rows: 4_200_000, columns: 3, source_rows: TOTAL, issue: null,
        differences: { only_full: ["city_Leticia"], only_sample: [], types: [{ name: "amount", sample: "Int64", full: "String" }] },
      } },
    });
    const region = await notice();
    const button = within(region).getByRole("button", { name: "Procesar todo" });
    await user.click(button);
    expect(await within(region).findByText("Ejecutando los pasos con todas las filas del archivo…")).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Perfil" })).toBeEnabled(); // the rest goes on working
    finish();
    expect(
      await within(region).findByText("Con las 5.000.000 filas del archivo: resultado de 4.200.000 filas · 3 columnas."),
    ).toBeInTheDocument();
    expect(within(region).getByText("Columnas que no aparecen en la muestra: city_Leticia.")).toBeInTheDocument();
    expect(within(region).getByText("Cambian de tipo: amount (Int64 → String).")).toBeInTheDocument();
    expect(button).toBeDisabled(); // it is up to date
    // with the box closed, the tab says how it ended
    await user.keyboard("{Escape}");
    expect(region).not.toBeInTheDocument();
    expect((await noticeTab()).querySelector("[data-state]")).toHaveAttribute("data-state", "done");
    expect(screen.getByText(/^Con las 5.000.000 filas del archivo: resultado de 4.200.000 filas/)).toHaveAttribute("role", "status");
  });

  it("marks the step that fails on every row, also after an export", async () => {
    const { api, user } = setup({}, { fullRuns: { ds_1: FAILING } });
    await notice();
    await user.click(await screen.findByRole("button", { name: "Exportar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Datos…" }));
    const dialog = await screen.findByRole("dialog", { name: "Exportar datos" });
    expect(within(dialog).getByText(/^El dataset trabaja con una muestra \(primeras 100.000 filas\)/)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Exportar" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Exportar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "El paso 1 de «ventas» funciona en la muestra, pero falla con todas las filas: Unable to parse string 'n/d'.",
    );
    expect(api.written).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect((await noticeTab()).querySelector("[data-state]")).toHaveAttribute("data-state", "failed");
    expect(within(await notice()).getByText(/^Con todas las filas falla el paso 1/)).toBeInTheDocument();
    expect(screen.getByText("Falla con todas las filas:")).toBeInTheDocument(); // steps panel
  });

  it("does not say the sample works when the step fails there too", async () => {
    setup({ full: FAILING }, { issues: { ds_1: { ...FAILING.issue!, message: "in the sample" } } });
    expect(await screen.findByText(/^El paso 1 .* falla y se conserva$/)).toBeInTheDocument();
    const region = await notice();
    expect(within(region).queryByText(/En la muestra funciona/)).not.toBeInTheDocument();
    expect(screen.queryByText("Falla con todas las filas:")).not.toBeInTheDocument();
  });

  it("shows the seed of random rows and repeats it unless another one is written", async () => {
    const { api, user } = setup({ take: "random", seed: 42, editable: false });
    expect(within(await notice()).getByText("Semilla: 42")).toBeInTheDocument();
    await user.click(within(await notice()).getByRole("button", { name: "Cambiar muestra…" }));
    const dialog = await screen.findByRole("dialog", { name: "Filas para trabajar" });
    const seed = await within(dialog).findByRole("textbox", { name: "Semilla" });
    expect(seed).toHaveValue("42");
    await user.clear(seed);
    await user.type(seed, "7");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PUT")?.body).toEqual({ rows: 100_000, take: "random", seed: 7 });
    expect(await within(await notice()).findByText("Semilla: 7")).toBeInTheDocument();
  });

  it("changes the sample", async () => {
    const { api, user } = setup();
    await user.click(within(await notice()).getByRole("button", { name: "Cambiar muestra…" }));
    const dialog = await screen.findByRole("dialog", { name: "Filas para trabajar" });
    const box = await within(dialog).findByRole("textbox", { name: "Número de filas" });
    expect(box).toHaveValue("100.000");
    await user.clear(box);
    await user.type(box, "250000");
    await user.click(within(dialog).getByRole("radio", { name: "Al azar" }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PUT")).toMatchObject({
      url: "/api/datasets/ds_1/sample", body: { rows: 250_000, take: "random" },
    });
    expect(await within(await notice()).findByText("Muestra: 250.000 filas al azar de 5.000.000")).toBeInTheDocument();
    expect(await screen.findByText("Filas: 250.000")).toBeInTheDocument(); // the table was loaded again
  });

  it("does not edit cells whose position differs in the whole dataset, and can load every row", async () => {
    const { api, user } = setup({ take: "random", editable: false });
    const region = await notice();
    expect(within(region).getByText(/^Las celdas no se pueden editar/)).toBeInTheDocument();
    expect(await screen.findByRole("grid")).toHaveAttribute("aria-readonly", "true");
    await user.click(within(region).getByRole("button", { name: "Cargar todas las filas" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Muestra del dataset" })).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PUT")?.body).toEqual({ rows: 0, take: "first" });
    await waitFor(() => expect(screen.getByRole("grid")).not.toHaveAttribute("aria-readonly"));
  });

  it("the code comes from every row and its table says it is a sample", async () => {
    useCodeWorkspace.setState({ previewOpen: true });
    setup({}, { fullRuns: { ds_1: { rows: 4_200_000, columns: 2, source_rows: TOTAL, issue: null } } }, "/m/code");
    expect(await screen.findByText("Generado con todas las filas del archivo, no solo con la muestra.")).toBeInTheDocument();
    expect(await screen.findByText("Tabla aproximada, de la muestra: primeras 100.000 filas.")).toBeInTheDocument();
  });
});
