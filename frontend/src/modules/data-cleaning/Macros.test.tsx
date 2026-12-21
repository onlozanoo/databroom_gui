import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MacroDefinition, Step } from "../../api/types";
import { useCodeWorkspace } from "../../code/store";
import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { source, type FakeOwn } from "../../test/fakeOwn";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useStepEditor } from "./history";
import { useHistoryView } from "../../workspace/historyView";

const step = (id: string, operation: string, kwargs: Record<string, unknown>): Step => ({
  id, enabled: true, function: operation, args: [], kwargs,
});
const FILTER = step("st_1", "filter_rows", { where: "amount > 0" });
const SORT = step("st_2", "sort_rows", { by: ["order_id"] });
const SELECT = step("st_3", "select_columns", { columns: ["order_id"] });
const JOIN = step("st_4", "join", { other: "clientes" });

/** Asks for the column of two steps once, and for the condition. */
const CLEAN: MacroDefinition = {
  name: "limpiar_ventas", title: "Limpiar ventas", description: "Solo las válidas",
  steps: [{ function: "filter_rows", kwargs: { where: "amount > 0" } }, { function: "sort_rows", kwargs: { by: ["order_id"] } }],
  fields: [
    { name: "where", label: "Filas válidas", default: "amount > 0", targets: [{ step: 0, param: "where" }] },
    { name: "by", label: "Ordenar por", targets: [{ step: 1, param: "by" }] },
  ],
};
const macroStep = (definition = CLEAN, id = "st_1"): Step =>
  step(id, "macro", { definition, params: { where: "amount > 5", by: ["order_id"] } });

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null });
  useHistoryView.setState({ view: null });
  useStepEditor.setState({ editing: null });
  useCodeWorkspace.setState({ functions: [], scripts: [], active: "generated" });
});

afterEach(() => vi.unstubAllGlobals());

function setup(steps: Step[] = [], own: Partial<FakeOwn> = {}, path = "/m/data-cleaning") {
  const api = installFakeApi({
    project: makeProjectWithDataset("Ventas", steps), previews: { ds_1: makePreview("ds_1") }, nextStep: 10, issues: { ds_1: null },
    own: { project: {}, library: {}, trusted: new Set(), runs: [], running: null, ...own },
  });
  const user = userEvent.setup();
  renderAt(path);
  return { api, user };
}

const sent = (api: ReturnType<typeof installFakeApi>, method: string, url: string) =>
  api.calls.filter((call) => call.method === method && call.url === url).map((call) => call.body as any);

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Crear macro…" }));
  const dialog = await screen.findByRole("dialog", { name: "Crear una macro" });
  await within(dialog).findByRole("region", { name: /^1\./ });
  return dialog;
}
const row = (dialog: HTMLElement, stepNumber: number, param: string) =>
  within(within(dialog).getByRole("region", { name: new RegExp(`^${stepNumber}\\.`) })).getByRole("group", { name: `Campo ${param}` });

describe("Making a macro", () => {
  it("proposes the steps and asks for the columns only, each one once", async () => {
    const { api, user } = setup([FILTER, SORT, SELECT, JOIN]);
    const dialog = await openCreate(user);
    const choices = within(dialog).getByRole("group", { name: "Pasos que incluye" });
    expect(within(choices).getByRole("checkbox", { name: /^1\./ })).toBeChecked();
    const join = within(choices).getByRole("checkbox", { name: /^4\..*usa otro dataset/ });
    expect(join).toBeDisabled();
    expect(join).not.toBeChecked();

    const ask = { name: "Preguntar cada vez" };
    expect(within(row(dialog, 1, "where")).getByRole("checkbox", ask)).not.toBeChecked();
    const by = row(dialog, 2, "by");
    expect(within(by).getByRole("checkbox", ask)).toBeChecked();
    expect(by).toHaveTextContent("También se usa en el paso 3");
    expect(within(row(dialog, 2, "descending")).getByRole("checkbox", ask)).not.toBeChecked(); // behind "2 opciones más"

    const create = within(dialog).getByRole("button", { name: "Crear macro" });
    expect(create).toBeDisabled(); // it needs a name
    await user.type(within(dialog).getByRole("textbox", { name: "Nombre" }), "Limpiar ventas");
    await user.clear(within(by).getByRole("textbox", { name: "Nombre del campo" }));
    await user.type(within(by).getByRole("textbox", { name: "Nombre del campo" }), "Clave");
    await user.click(create);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const [body] = sent(api, "POST", "/api/custom/macros");
    expect(body).toMatchObject({ title: "Limpiar ventas", description: "", scope: "project" });
    expect(body.steps).toHaveLength(3);
    expect(body.fields.filter((field: any) => field.ask)).toEqual([{
      name: "by", label: "Clave", ask: true, value: ["order_id"], targets: [{ step: 1, param: "by" }, { step: 2, param: "columns" }],
    }]);
    // it is in the project, and the steps of the dataset are the same
    expect(await screen.findByRole("button", { name: "Editar la macro Limpiar ventas" })).toBeInTheDocument();
    expect(api.project!.manifest.datasets[0].steps).toHaveLength(4);
  });

  it("takes other steps, other values and the library, from the menu", async () => {
    const { api, user } = setup([FILTER, SORT]);
    const menu = await screen.findByRole("button", { name: "Mis operaciones" });
    await waitFor(() => expect(menu).toBeEnabled());
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Crear macro…" }));
    const dialog = await screen.findByRole("dialog", { name: "Crear una macro" });
    await within(dialog).findByRole("region", { name: /^2\./ });
    await user.click(within(dialog).getByRole("checkbox", { name: /^2\./ }));
    await waitFor(() => expect(within(dialog).queryByRole("region", { name: /^2\./ })).not.toBeInTheDocument());

    const where = row(dialog, 1, "where");
    await user.clear(within(where).getByRole("textbox", { name: /where/ }));
    await user.type(within(dialog).getByRole("textbox", { name: "Nombre" }), "Filtrar");
    await user.click(within(dialog).getByRole("button", { name: "Crear macro" }));
    expect(await within(dialog).findByText("Obligatorio.")).toBeInTheDocument(); // fixed, so it needs a value
    expect(sent(api, "POST", "/api/custom/macros")).toEqual([]);

    await user.click(within(where).getByRole("checkbox", { name: "Preguntar cada vez" })); // asked: it can start empty
    expect(where).toHaveTextContent("Empezará vacío");
    await user.type(within(where).getByRole("textbox", { name: /where/ }), "amount > 9");
    expect(where).toHaveTextContent("Empezará con este valor");
    await user.click(within(dialog).getByRole("radio", { name: /A mi biblioteca/ }));
    await user.click(within(dialog).getByRole("button", { name: "Crear macro" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(api, "POST", "/api/custom/macros")[0]).toMatchObject({ scope: "library", title: "Filtrar" });
    expect(api.own.macros!.library.filtrar.fields).toEqual([
      { name: "where", label: "where", default: "amount > 9", targets: [{ step: 0, param: "where" }] },
    ]);
  });

  it("leaves fixed the columns the macro makes, and keeps the numbers of the steps", async () => {
    const made = step("st_5", "sort_rows", { by: ["nueva"] });
    const { user } = setup([FILTER, SELECT, made]);
    const dialog = await openCreate(user);
    await user.click(within(dialog).getByRole("checkbox", { name: /^1\./ }));
    await waitFor(() => expect(within(dialog).queryByRole("region", { name: /^1\./ })).not.toBeInTheDocument());
    const by = row(dialog, 3, "by"); // the third step of the dataset, the second of the macro
    expect(within(by).getByRole("checkbox", { name: "nueva" })).toBeChecked();
    expect(within(by).getByRole("checkbox", { name: "Preguntar cada vez" })).not.toBeChecked();
    await user.click(within(by).getByRole("checkbox", { name: "Preguntar cada vez" }));
    expect(by).toHaveTextContent("Esta columna no está en la tabla antes de estos pasos");
  });

  it("needs steps, and asks before replacing another one", async () => {
    const { api, user } = setup([FILTER], { macros: { project: { limpiar_ventas: CLEAN }, library: {} } });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Nombre" }), "Limpiar ventas");
    await user.click(within(dialog).getByRole("button", { name: "Crear macro" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("El proyecto ya tiene otra operación llamada «Limpiar ventas»");
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.own.macros!.project.limpiar_ventas.steps).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Crear macro…" }));
    await user.click(await screen.findByRole("button", { name: "Ninguno" }));
    expect(await screen.findByText("Elige al menos un paso.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Crear macro" })).toBeDisabled();
  });

  it("is not offered without steps", async () => {
    const { user } = setup();
    const button = await screen.findByRole("button", { name: "Crear macro…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", expect.stringContaining("aún no tiene"));
    const menu = screen.getByRole("button", { name: "Mis operaciones" });
    await waitFor(() => expect(menu).toBeEnabled());
    await user.click(menu);
    expect(await screen.findByRole("menuitem", { name: "Crear macro…" })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("Using a macro", () => {
  const macros = { project: {}, library: { limpiar_ventas: CLEAN } };

  it("is one step with the fields of its author, without confirming anything", async () => {
    const { api, user } = setup([], { macros });
    const menu = await screen.findByRole("button", { name: "Mis operaciones" });
    await waitFor(() => expect(menu).toBeEnabled());
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Limpiar ventas…" }));
    const dialog = await screen.findByRole("dialog", { name: "Limpiar ventas" });
    const where = within(dialog).getByRole("textbox", { name: /Filas válidas/ });
    expect(where).toHaveValue("amount > 0");
    expect(where).toHaveAttribute("placeholder", "Si queda vacío: amount > 0");
    // the column it was made with is chosen because this table has it; the help is the one of its parameter
    const by = within(dialog).getByRole("group", { name: /Ordenar por/ });
    expect(within(by).getByRole("checkbox", { name: "order_id" })).toBeChecked();
    expect(within(dialog).getByText("Columnas de ordenamiento, en orden de prioridad")).toBeInTheDocument();
    // what it does follows the form: the chosen column, or the name of the field while it has none
    const does = within(dialog).getByText("Qué hace (2 pasos)").closest("details")!;
    expect(does).toHaveTextContent("order_id");
    await user.click(within(by).getByRole("checkbox", { name: "order_id" }));
    expect(does).toHaveTextContent("[Ordenar por]");
    await user.click(within(by).getByRole("checkbox", { name: "order_id" }));
    expect(within(dialog).queryByText(/proceso aparte/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(api, "POST", "/api/datasets/ds_1/steps")).toEqual([
      { function: "macro", kwargs: { name: "limpiar_ventas", params: { by: ["order_id"] } } },
    ]);
    const steps = screen.getByRole("list", { name: "Pasos" });
    expect(await within(steps).findByText("Limpiar ventas")).toBeInTheDocument();
  });

  it("does not choose a column the table does not have", async () => {
    const other = { ...CLEAN, steps: [CLEAN.steps[0], { function: "sort_rows", kwargs: { by: ["fecha"] } }] };
    const { api, user } = setup([], { macros: { project: { limpiar_ventas: other }, library: {} } });
    const menu = await screen.findByRole("button", { name: "Mis operaciones" });
    await waitFor(() => expect(menu).toBeEnabled());
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Limpiar ventas…" }));
    const dialog = await screen.findByRole("dialog", { name: "Limpiar ventas" });
    expect(within(dialog).getByRole("checkbox", { name: "order_id" })).not.toBeChecked();
    expect(within(dialog).queryByRole("checkbox", { name: "fecha" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Aplicar paso" }));
    expect(await within(dialog).findByText("Obligatorio.")).toBeInTheDocument();
    expect(sent(api, "POST", "/api/datasets/ds_1/steps")).toEqual([]);
  });

  it("is edited with the form of its version", async () => {
    const { api, user } = setup([macroStep()]);
    const steps = await screen.findByRole("list", { name: "Pasos" });
    expect(await within(steps).findByText("Filas válidas: amount > 5 · Ordenar por: order_id")).toBeInTheDocument();
    await user.click(within(steps).getByRole("button", { name: /Acciones del paso 1: Limpiar ventas/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Editar…" }));
    const dialog = await screen.findByRole("dialog", { name: /Limpiar ventas/ });
    const where = within(dialog).getByRole("textbox", { name: /Filas válidas/ });
    expect(where).toHaveValue("amount > 5");
    await user.clear(where);
    await user.type(where, "amount > 7");
    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(api, "PUT", "/api/datasets/ds_1/steps/st_1")).toEqual([
      { function: "macro", kwargs: { definition: CLEAN, params: { where: "amount > 7", by: ["order_id"] } } },
    ]);
  });
});

describe("Changing a macro", () => {
  it("keeps its steps, and offers to update where it was used", async () => {
    const { api, user } = setup([macroStep()], { macros: { project: { limpiar_ventas: CLEAN }, library: {} } }, "/m/code");
    // the macros open from any module, because they have no code
    await user.click(await screen.findByRole("button", { name: "Editar la macro Limpiar ventas" }));
    const dialog = await screen.findByRole("dialog", { name: "Editar la macro «Limpiar ventas»" });
    expect(within(dialog).getByRole("textbox", { name: /Descripción/ })).toHaveValue("Solo las válidas");
    expect(within(dialog).queryByRole("group", { name: "Pasos que incluye" })).not.toBeInTheDocument();
    await within(dialog).findByRole("region", { name: /^1\./ });
    const where = row(dialog, 1, "where");
    expect(within(where).getByRole("textbox", { name: "Nombre del campo" })).toHaveValue("Filas válidas");
    await user.click(within(where).getByRole("checkbox", { name: "Preguntar cada vez" })); // fixed from now on
    await user.clear(within(dialog).getByRole("textbox", { name: "Nombre" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Nombre" }), "Limpiar");
    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));

    const update = await screen.findByRole("dialog", { name: "¿Actualizar los pasos que usan «Limpiar»?" });
    const [body] = sent(api, "POST", "/api/custom/macros");
    expect(body).toMatchObject({ name: "limpiar_ventas", title: "Limpiar", base_sha256: `sha:${JSON.stringify(CLEAN)}` });
    expect(api.own.macros!.project.limpiar_ventas.fields.map((field) => field.name)).toEqual(["by"]);
    await user.click(within(update).getByRole("button", { name: "Actualizar 1 paso" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect((api.project!.manifest.datasets[0].steps[0].kwargs.definition as MacroDefinition).title).toBe("Limpiar");
  });

  it("goes to the library and leaves the project like the functions", async () => {
    const { api, user } = setup([], {
      project: { limpiar: source("limpiar") }, macros: { project: { limpiar_ventas: CLEAN }, library: {} },
    });
    const open = async () => user.click(await screen.findByRole("button", { name: "Acciones de Limpiar ventas" }));
    await open();
    expect(await screen.findByRole("menuitem", { name: "Editar macro…" })).not.toHaveAttribute("aria-disabled");
    await user.click(screen.getByRole("menuitem", { name: "Guardar en mi biblioteca" }));
    await waitFor(() => expect(api.own.macros!.library).toHaveProperty("limpiar_ventas"));
    expect(sent(api, "POST", "/api/custom/operations/limpiar_ventas/copy")).toEqual([{ type: "macro", to: "library" }]);
    const project = screen.getByRole("list", { name: "Proyecto" });
    await user.click(within(project).getByRole("button", { name: "Acciones de Limpiar ventas" }));
    await user.click(await screen.findByRole("menuitem", { name: /Quitar del proyecto/ }));
    await waitFor(() => expect(api.own.macros!.project).toEqual({}));
    expect(api.own.project).toHaveProperty("limpiar");
  });
});
