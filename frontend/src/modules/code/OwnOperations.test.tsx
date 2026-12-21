import { EditorView } from "@codemirror/view";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReview } from "../../api/review";
import type { Step, StepIssue } from "../../api/types";
import { useCodeWorkspace } from "../../code/store";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { digest, source, type FakeOwn } from "../../test/fakeOwn";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useStepEditor } from "../data-cleaning/history";
import { useHistoryView } from "../../workspace/historyView";

const PREFIX = source("prefijar", { title: "Prefijar", params: 'columna: Column, texto: str = "+57"' });
const PREFIX_2 = source("prefijar", { title: "Prefijar", params: 'columna: Column, texto: str = "+57", veces: int = 1' });

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, functionFolder: null });
  useReview.setState({ functions: null });
  useHistoryView.setState({ view: null });
  useStepEditor.setState({ editing: null });
  useCodeWorkspace.setState({
    language: "broom", drafts: {}, at: {}, scripts: [], functions: [], active: "generated", previewOpen: true,
    runTimeout: 600, consoleRun: null, consoleOpen: false, codeSource: null, pipelineDataset: {},
  });
});

afterEach(() => vi.unstubAllGlobals());

const ownStep = (text: string, params: Record<string, unknown> = { columna: "order_id" }, id = "st_1"): Step => ({
  id, enabled: true, function: "custom_function", args: [], kwargs: { name: text.match(/def (\w+)/)![1], source: text, params },
});

function setup(path: string, { steps = [], own = {}, trusted = [], issue = null }: {
  steps?: Step[]; own?: Partial<FakeOwn>; trusted?: string[]; issue?: StepIssue | null;
} = {}) {
  const project = makeProjectWithDataset("Ventas", steps);
  const api = installFakeApi({
    project, previews: { ds_1: makePreview("ds_1") }, nextStep: 10, issues: { ds_1: issue },
    own: { project: {}, library: {}, trusted: new Set(trusted.map(digest)), runs: [], running: null, ...own },
  });
  const user = userEvent.setup();
  renderAt(path);
  return { api, user };
}

type Api = ReturnType<typeof installFakeApi>;
const sent = (api: Api, method: string, url: string) =>
  api.calls.filter((call) => call.method === method && call.url === url).map((call) => call.body);

/** Replaces the text of the editor as if it were typed. */
async function write(name: string | RegExp, text: string) {
  const view = EditorView.findFromDOM(await screen.findByRole("textbox", { name }))!;
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "input.type" }));
}
const editorText = (name: string | RegExp) =>
  EditorView.findFromDOM(screen.getByRole("textbox", { name }))!.state.doc.toString();
const section = () => screen.getByRole("region", { name: "Operaciones" });

describe("A function in the Code module", () => {
  it("is written, shows its fields, is tried and is saved in the project", async () => {
    const { api, user } = setup("/m/code");
    await user.click(await screen.findByRole("button", { name: "Nueva operación" }));
    // the template is written for the engine of the data and does not count as saved (the module and CodeMirror load
    // when first needed)
    expect(await screen.findByRole("tab", { name: /Nueva operación.*cambios sin guardar/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(editorText(/Código de/)).toContain("df: pl.DataFrame"));
    await write(/Código de/, PREFIX);
    expect(await screen.findByText("Prefijar")).toBeInTheDocument(); // the title, read from the text
    const field = screen.getByRole("textbox", { name: /texto/ });
    expect(field).toHaveValue("+57");

    await user.selectOptions(screen.getByRole("combobox", { name: /columna/ }), "order_id");
    await user.clear(field); // an emptied text is an empty text, not the default
    await user.click(screen.getByRole("button", { name: "Probar" }));
    const result = await screen.findByTestId("try-result");
    expect(result).toHaveTextContent("Funciona: 1000 filas · 2 columnas");
    expect(result).toHaveTextContent("Aproximado: probada con las primeras 1000 de 12.480 filas de «ventas»");
    expect(within(result).getByRole("table")).toHaveTextContent("nota");
    expect(sent(api, "POST", "/api/custom/try")).toEqual([
      { source: PREFIX, params: { columna: "order_id", texto: "" }, dataset_id: "ds_1", base_sha256: null },
    ]);

    await user.click(screen.getByRole("button", { name: "Guardar en el proyecto" }));
    expect(await screen.findByText(/Guardada en C:\\project\\operations\\prefijar.py/)).toBeInTheDocument();
    expect(sent(api, "POST", "/api/custom")[0]).toMatchObject({ scope: "project", base_sha256: null, overwrite: false });
    expect(within(section()).getByRole("button", { name: "Abrir la operación Prefijar" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("tab", { name: "prefijar" })).toBeInTheDocument(); // nothing unsaved
    expect(screen.getByRole("button", { name: "Guardar operación" })).toBeDisabled();
    expect(screen.getByTestId("try-result")).toBeInTheDocument(); // saving keeps what was tried
  });

  it("says where it fails, warns about random results and stops claiming a result of other code", async () => {
    const { user } = setup("/m/code", { own: { project: { prefijar: source("prefijar", { body: "boom" }) } },
                                        trusted: [source("prefijar", { body: "boom" })] });
    await user.click(await screen.findByRole("button", { name: "Abrir la operación prefijar" }));
    await user.click(await screen.findByRole("button", { name: "Probar" }));
    expect(await screen.findByText("Falló en la línea 5: KeyError: 'x'")).toBeInTheDocument();
    // marked in the editor, which may still be loading CodeMirror
    await waitFor(() => expect(document.querySelectorAll(".cm-db-marked")).toHaveLength(1));

    await write(/Código de/, source("prefijar", { body: "random print" }));
    expect(await screen.findByText(/El código cambió después/)).toBeInTheDocument();
    expect(document.querySelectorAll(".cm-db-marked")).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole("button", { name: "Probar" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Probar" }));
    expect(await screen.findByText(/dieron resultados distintos/)).toBeInTheDocument();
    expect(screen.getByText("hola")).toBeInTheDocument();

    await write(/Código de/, source("prefijar", { body: "loop" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Probar" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Probar" }));
    expect(await screen.findByText(/tardó más de 30 s/)).toBeInTheDocument();
  });

  it("cannot be tried or saved until its text is an operation", async () => {
    const { user } = setup("/m/code");
    await user.click(await screen.findByRole("button", { name: "Nueva operación" }));
    await write(/Código de/, "x = 1");
    expect(await screen.findByTestId("function-problem")).toHaveTextContent("Línea 1: write one function");
    expect(screen.getByRole("button", { name: "Guardar en el proyecto" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Probar" })).toBeDisabled();
  });

  it("asks before replacing another operation with the same name", async () => {
    const { api, user } = setup("/m/code", { own: { library: { prefijar: source("prefijar") } } });
    await user.click(await screen.findByRole("button", { name: "Nueva operación" }));
    await write(/Código de/, PREFIX);
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar en mi biblioteca" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Guardar en mi biblioteca" }));
    expect(await screen.findByText("Tu biblioteca ya tiene otra operación llamada «prefijar».")).toBeInTheDocument();
    expect(api.own.library.prefijar).not.toBe(PREFIX);
    await user.click(screen.getByRole("button", { name: "Reemplazar" }));
    expect(await screen.findByRole("tab", { name: "prefijar (biblioteca)" })).toBeInTheDocument();
    expect(api.own.library.prefijar).toBe(PREFIX);
  });

  it("offers to update the steps that use the version before the one saved", async () => {
    const { api, user } = setup("/m/code", {
      steps: [ownStep(PREFIX), ownStep(PREFIX, { columna: "amount" }, "st_2")],
      own: { project: { prefijar: PREFIX } }, trusted: [PREFIX],
    });
    await user.click(await screen.findByRole("button", { name: "Abrir la operación Prefijar" }));
    await write(/Código de/, PREFIX_2);
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar operación" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Guardar operación" }));
    const dialog = await screen.findByRole("dialog", { name: "¿Actualizar los pasos que usan «Prefijar»?" });
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes.map((box) => box.closest("label")!.textContent)).toEqual([
      "ventas · paso 1: Prefijar", "ventas · paso 2: Prefijar",
    ]);
    await user.click(boxes[0]);
    await user.click(within(dialog).getByRole("button", { name: "Actualizar 1 paso" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const [first, second] = api.project!.manifest.datasets[0].steps;
    expect([first.kwargs.source, second.kwargs.source]).toEqual([PREFIX, PREFIX_2]);
  });

  it("keeps a dataset where the new version fails and says why", async () => {
    const broken = source("prefijar", { title: "Prefijar", body: "boom" });
    const { user } = setup("/m/code", {
      steps: [ownStep(PREFIX)], own: { project: { prefijar: broken } }, trusted: [PREFIX, broken],
    });
    await user.click(await screen.findByRole("button", { name: "Acciones de Prefijar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Actualizar 1 paso…" }));
    await user.click(await screen.findByRole("button", { name: "Actualizar 1 paso" }));
    const alert = await within(await screen.findByRole("dialog")).findByRole("alert");
    expect(alert).toHaveTextContent("ventas: La función falló en la línea 5: KeyError: 'x'");
  });
});

describe("The generated code of a step that waits", () => {
  it("says so and offers to review the code", async () => {
    const functions = [{ name: "prefijar", source: PREFIX, sha256: digest(PREFIX) }];
    const { api, user } = setup("/m/code", {
      steps: [ownStep(PREFIX)], own: { project: { prefijar: PREFIX } },
      issue: { index: 0, function: "custom_function", message: "x", code: "untrusted_code", details: { functions } },
    });
    const notices = await screen.findByRole("list", { name: "Sobre este código" });
    expect(notices).toHaveTextContent("El paso 1 espera a que revises su código");
    expect(screen.getByText("No hay pasos anteriores que repetir.")).toBeInTheDocument();
    await user.click(within(notices).getByRole("button", { name: "Revisar código" }));
    await user.click(await screen.findByRole("checkbox", { name: /He leído el código/ }));
    await user.click(screen.getByRole("button", { name: "Permitir y ejecutar" }));
    await waitFor(() => expect(screen.queryByText(/espera a que revises/)).not.toBeInTheDocument());
    expect(api.own.trusted.has(digest(PREFIX))).toBe(true);
  });
});

describe("Own operations in the panel", () => {
  it("lists them everywhere and edits them only in the Code module", async () => {
    setup("/m/data-cleaning", { own: { project: { prefijar: PREFIX }, library: { limpiar: source("limpiar"), rota: "x" } } });
    const item = await screen.findByRole("button", { name: "Abrir la operación Prefijar" });
    expect(item).toBeDisabled();
    expect(within(section()).getByRole("button", { name: "Nueva operación" })).toBeDisabled();
    expect(within(item).getByLabelText("Su código no se ha revisado en este equipo")).toBeInTheDocument();
    const library = screen.getByRole("list", { name: "Mi biblioteca" });
    expect(within(library).getAllByRole("listitem")).toHaveLength(2);
    expect(within(library).getByLabelText("No se puede usar")).toBeInTheDocument();
  });

  it("imports a .py file without running it or allowing its code", async () => {
    const { api, user } = setup("/m/data-cleaning");
    await user.click(await screen.findByRole("button", { name: "Importar una operación…" }));
    await user.click(await screen.findByRole("button", { name: /^Data/ }));
    await user.click(await screen.findByRole("button", { name: /imported\.py/ }));
    await user.click(screen.getByRole("button", { name: "Importar" }));
    expect(await screen.findByLabelText("Su código no se ha revisado en este equipo")).toBeInTheDocument();
    expect(sent(api, "POST", "/api/custom/import")).toEqual([{ path: "C:\\Data\\imported.py", scope: "project" }]);
    expect(api.own.trusted.size).toBe(0);
  });

  it("confirms before deleting from the library", async () => {
    const { api, user } = setup("/m/data-cleaning", { own: { library: { limpiar: source("limpiar") } } });
    await user.click(await screen.findByRole("button", { name: "Acciones de limpiar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Eliminar de mi biblioteca…" }));
    expect(api.own.library).toHaveProperty("limpiar");
    await user.click(await screen.findByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(api.own.library).toEqual({}));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Acciones de limpiar" })).not.toBeInTheDocument());
  });
});

async function openFromMenu(user: ReturnType<typeof userEvent.setup>, title: string) {
  const menu = await screen.findByRole("button", { name: "Mis operaciones" });
  await waitFor(() => expect(menu).toBeEnabled());
  await user.click(menu);
  await user.click(await screen.findByRole("menuitem", { name: `${title}…` }));
  return screen.findByRole("dialog", { name: title });
}

describe("Own operations in Data Cleaning", () => {
  it("explains where they come from when there are none", async () => {
    const { user } = setup("/m/data-cleaning");
    const menu = await screen.findByRole("button", { name: "Mis operaciones" });
    await waitFor(() => expect(menu).toBeEnabled());
    await user.click(menu);
    expect(await screen.findByText(/Aún no tienes operaciones propias/)).toBeInTheDocument();
  });

  it("are applied as one step with their form, title and values", async () => {
    const { api, user } = setup("/m/data-cleaning", {
      own: { project: { prefijar: PREFIX }, library: { prefijar: PREFIX_2, limpiar: source("limpiar") } }, trusted: [PREFIX],
    });
    const dialog = await openFromMenu(user, "Prefijar");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /columna/ }), "order_id");
    expect(await within(dialog).findByText(/no puede saber si tu función depende de todas las filas/)).toBeInTheDocument();
    expect(sent(api, "POST", "/api/datasets/ds_1/preview-step").at(-1)).toEqual({
      function: "custom_function", kwargs: { name: "prefijar", params: { columna: "order_id" } },
    });
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(api, "POST", "/api/datasets/ds_1/steps")).toEqual([
      { function: "custom_function", kwargs: { name: "prefijar", params: { columna: "order_id" } } },
    ]);
    const steps = screen.getByRole("list", { name: "Pasos" });
    expect(await within(steps).findByRole("button", { name: /^Prefijar/ })).toHaveTextContent("order_id");
    // the library does not repeat what the project already has
    await user.click(screen.getByRole("button", { name: "Mis operaciones" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["Prefijar…", "limpiar…", "Crear macro…"]);
  });

  it("do not run code of others until the user reviews it", async () => {
    const { api, user } = setup("/m/data-cleaning", { own: { project: { prefijar: PREFIX } } });
    const dialog = await openFromMenu(user, "Prefijar");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /columna/ }), "order_id");
    // the preview says why there is none, without interrupting
    expect(await within(dialog).findByRole("button", { name: "Revisar código" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));

    const review = await screen.findByRole("dialog", { name: "¿Permitir que se ejecute el código de prefijar?" });
    expect(review).toHaveTextContent("no es una jaula");
    await waitFor(() => expect(editorText("Código de prefijar")).toBe(PREFIX)); // CodeMirror may still be loading
    expect(within(review).getByRole("button", { name: "Permitir y ejecutar" })).toBeDisabled();
    await user.click(within(review).getByRole("button", { name: "No ejecutar" }));
    expect((await within(dialog).findAllByText(/antes revisa su código/)).length).toBeGreaterThan(0);
    expect(api.project!.manifest.datasets[0].steps).toHaveLength(0);
    expect(api.own.trusted.size).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    const again = await screen.findByRole("dialog", { name: /Permitir que se ejecute/ });
    await user.click(within(again).getByRole("checkbox"));
    await user.click(within(again).getByRole("button", { name: "Permitir y ejecutar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.project!.manifest.datasets[0].steps).toHaveLength(1);
    expect(sent(api, "POST", "/api/custom/trust")).toEqual([{ sha256: [digest(PREFIX)] }]);
  });

  it("open a project of others up to the step before and offer to review the code", async () => {
    const project = makeProjectWithDataset("Ventas", [ownStep(PREFIX)]);
    const functions = [{ name: "prefijar", source: PREFIX, sha256: digest(PREFIX) }];
    const api = installFakeApi({
      project, previews: { ds_1: makePreview("ds_1") },
      issues: { ds_1: { index: 0, function: "custom_function", message: "not allowed", code: "untrusted_code", details: { functions } } },
      own: { project: { prefijar: PREFIX }, library: {}, trusted: new Set(), runs: [], running: null },
    });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const banner = (await screen.findByText("El paso 1 (Prefijar) espera a que revises su código")).closest<HTMLElement>("[role=alert]")!;
    await user.click(within(banner).getByRole("button", { name: "Revisar código" }));
    await user.click(await screen.findByRole("checkbox", { name: /He leído el código/ }));
    await user.click(screen.getByRole("button", { name: "Permitir y ejecutar" }));
    await waitFor(() => expect(screen.queryByText(/espera a que revises/)).not.toBeInTheDocument());
    expect(api.own.trusted.has(digest(PREFIX))).toBe(true);
  });

  it("run again a step that was stopped", async () => {
    installFakeApi({
      project: makeProjectWithDataset("Ventas", [ownStep(PREFIX)]), previews: { ds_1: makePreview("ds_1") },
      issues: { ds_1: { index: 0, function: "custom_function", message: "x", code: "function_timed_out",
                        details: { name: "prefijar", seconds: 600 } } },
    });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    expect((await screen.findAllByText("«prefijar» se detuvo: tardó más de 600 s.")).length).toBe(2); // banner and step
    await user.click(screen.getByRole("button", { name: "Ejecutar de nuevo" }));
    await waitFor(() => expect(screen.queryByText(/se detuvo/)).not.toBeInTheDocument());
  });

  it("keep the version of a step being edited and let it take the project's", async () => {
    const { api, user } = setup("/m/data-cleaning", {
      steps: [ownStep(PREFIX, { columna: "order_id", texto: "+1" })], own: { project: { prefijar: PREFIX_2 } },
      trusted: [PREFIX, PREFIX_2],
    });
    expect(await screen.findByText("versión anterior")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Acciones del paso 1: Prefijar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Editar…" }));
    let dialog = await screen.findByRole("dialog", { name: "Editar paso 1: Prefijar" });
    expect(within(dialog).getByRole("textbox", { name: /texto/ })).toHaveValue("+1");
    expect(within(dialog).queryByRole("spinbutton", { name: /veces/ })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.project!.manifest.datasets[0].steps[0].kwargs.source).toBe(PREFIX);

    await user.click(screen.getByRole("button", { name: "Acciones del paso 1: Prefijar" }));
    await user.click(await screen.findByRole("menuitem", { name: "Editar…" }));
    dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Usar la versión del proyecto" }));
    expect(await screen.findByRole("spinbutton", { name: /veces/ })).toHaveValue(1);
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(api.project!.manifest.datasets[0].steps[0].kwargs).toMatchObject({
      source: PREFIX_2, params: { columna: "order_id", texto: "+1" },
    }));
    await waitFor(() => expect(screen.queryByText("versión anterior")).not.toBeInTheDocument());
  });

  it("show that a function is running, with Cancel", async () => {
    let finish = () => undefined as void;
    const running = new Promise<void>((resolve) => { finish = resolve; });
    const { api, user } = setup("/m/data-cleaning", {
      own: { project: { prefijar: PREFIX }, running, runs: [{ id: "r1", name: "prefijar", kind: "function", limit: 600, elapsed: 12.4 }] },
      trusted: [PREFIX],
    });
    const dialog = await openFromMenu(user, "Prefijar");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /columna/ }), "order_id");
    const preview = () => vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("preview-step"));
    await waitFor(() => expect(preview()).toBeDefined());
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    expect(preview()![1]!.signal!.aborted).toBe(true); // applying does not wait for the preview
    expect(await within(dialog).findByText("Ejecutando prefijar · 12 s", {}, { timeout: 3000 })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancelar ejecución de prefijar" }));
    expect(sent(api, "POST", "/api/custom/cancel")).toEqual([{ run_id: "r1" }]);
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keep the preview stopped after the user cancels the step, until asked", async () => {
    let finish = () => undefined as void;
    const running = new Promise<void>((resolve) => { finish = resolve; });
    const { api, user } = setup("/m/data-cleaning", { own: { project: { prefijar: PREFIX }, running }, trusted: [PREFIX] });
    const dialog = await openFromMenu(user, "Prefijar");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /columna/ }), "order_id");
    const previews = () => sent(api, "POST", "/api/datasets/ds_1/preview-step").length;
    await waitFor(() => expect(previews()).toBe(1));
    api.own.stopNext = true;
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    expect(within(dialog).queryByText("Vista previa detenida")).not.toBeInTheDocument(); // it is being applied
    finish();
    expect(await within(dialog).findByText("«prefijar» se canceló.")).toBeInTheDocument();
    expect(within(dialog).getByText("Vista previa detenida")).toBeInTheDocument();
    expect(previews()).toBe(1);
    await user.click(within(dialog).getByRole("button", { name: "Volver a calcular" }));
    expect(await within(dialog).findByRole("table")).toBeInTheDocument();
    expect(previews()).toBe(2);
  });

  it("send the time limit chosen for scripts with every request", async () => {
    setup("/m/data-cleaning");
    await screen.findByRole("grid");
    act(() => useCodeWorkspace.getState().setRunTimeout(60));
    await act(async () => { await (await import("../../api/client")).getJson("/health"); });
    const [, init] = vi.mocked(fetch).mock.calls.at(-1)!;
    expect((init!.headers as Record<string, string>)["X-Databroom-Function-Limit"]).toBe("60");
    act(() => useCodeWorkspace.getState().setRunTimeout(600));
  });
});
