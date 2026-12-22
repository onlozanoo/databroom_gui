import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useBranchDialog, useStepEditor } from "./history";
import { useHistoryView } from "../../workspace/historyView";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
  useStepEditor.setState({ editing: null });
  useBranchDialog.setState({ branching: null });
});

afterEach(() => vi.unstubAllGlobals());

const panel = () => screen.getByRole("complementary", { name: "Espacio de trabajo" });
const stepList = () => within(panel()).getByRole("list", { name: "Pasos" });

const threeSteps = () =>
  makeProjectWithDataset("Ventas", [
    { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { amount: "total" } } },
    { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
    { id: "st_3", enabled: true, function: "sort_rows", args: [], kwargs: { by: ["order_id"] } },
  ]);

type User = ReturnType<typeof userEvent.setup>;

/** View the state after step 1 and open "Eliminar filas vacías (original)" from the Limpiar menu. */
async function openFromStepOne(user: User) {
  await screen.findByRole("grid");
  await user.click(within(stepList()).getByRole("button", { name: /^Renombrar variables/ }));
  expect(await screen.findByText("Viendo paso 1 de 3")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Limpiar" }));
  await user.click(await screen.findByRole("menuitem", { name: "Eliminar filas vacías (original)…" }));
  return screen.findByRole("dialog", { name: "Eliminar filas vacías (original)" });
}

const posts = (api: ReturnType<typeof installFakeApi>, url: string) =>
  api.calls.filter((call) => call.method === "POST" && call.url === url);

describe("From a historical state", () => {
  it("inserts the step at the viewed state and goes on viewing the state after it", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const dialog = await openFromStepOne(user);

    const choices = within(dialog).getByRole("group", { name: "Aplicar desde el paso 1" });
    expect(within(choices).getByRole("radio", { name: /^Insertar como paso 2/ })).toBeChecked();
    expect(within(choices).getByText("Los 2 pasos siguientes se vuelven a ejecutar después.")).toBeInTheDocument();
    // the preview runs on the viewed state and checks the following steps
    await vi.waitFor(() =>
      expect(posts(api, "/api/datasets/ds_1/preview-step").at(-1)?.body).toMatchObject({ mode: "insert", at: 1 }),
    );

    await user.click(within(dialog).getByRole("button", { name: "Insertar paso" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posts(api, "/api/datasets/ds_1/steps").at(-1)?.body).toEqual({
      function: "remove_empty_rows", kwargs: expect.any(Object), index: 1,
    });
    expect(api.project?.manifest.datasets[0].steps.map((step) => step.function)).toEqual([
      "rename_columns", "remove_empty_rows", "remove_empty_rows", "sort_rows",
    ]);
    expect(await screen.findByText("Viendo paso 2 de 4")).toBeInTheDocument();
  });

  it("replaces the later steps only after confirming", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const dialog = await openFromStepOne(user);

    await user.click(within(dialog).getByRole("radio", { name: /^Reemplazar los 2 pasos siguientes/ }));
    expect(within(dialog).getByText(/^Se quitan los pasos 2 a 3/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar pasos" }));
    // first click: the steps to remove are named, nothing is sent yet
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Se quitarán los pasos 2 a 3: Eliminar filas vacías (original), Ordenar observaciones.",
    );
    expect(posts(api, "/api/datasets/ds_1/steps")).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Sí, reemplazar" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posts(api, "/api/datasets/ds_1/steps").at(-1)?.body).toMatchObject({ index: 1, replace: true });
    expect(api.project?.manifest.datasets[0].steps.map((step) => step.function)).toEqual([
      "rename_columns", "remove_empty_rows",
    ]);
    await vi.waitFor(() => expect(screen.queryByText(/^Viendo/)).not.toBeInTheDocument());
    expect(api.project?.undo).toEqual({ ds_1: 1 }); // one change, undoable
  });

  it("changing the choice cancels a pending replacement", async () => {
    installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const dialog = await openFromStepOne(user);
    await user.click(within(dialog).getByRole("radio", { name: /^Reemplazar/ }));
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar pasos" }));
    expect(within(dialog).getByRole("button", { name: "Sí, reemplazar" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: /^Insertar/ }));
    await user.click(within(dialog).getByRole("radio", { name: /^Reemplazar/ }));
    expect(within(dialog).getByRole("button", { name: "Reemplazar pasos" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("creates a new dataset from the viewed state with the step", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const dialog = await openFromStepOne(user);

    await user.click(within(dialog).getByRole("radio", { name: /^Crear un dataset nuevo/ }));
    expect(within(dialog).getByText("Con la misma fuente, una copia de los pasos 1 a 1 y este paso. «ventas» no cambia.")).toBeInTheDocument();
    const name = within(dialog).getByRole("textbox", { name: "Nombre del dataset nuevo" });
    expect(name).toHaveValue("ventas (paso 2)");
    await user.clear(name);
    expect(within(dialog).getByRole("button", { name: "Crear dataset" })).toBeDisabled();
    await user.type(name, "ventas sin vacías");
    await user.click(within(dialog).getByRole("button", { name: "Crear dataset" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect(posts(api, "/api/datasets/ds_1/branch").at(-1)?.body).toEqual({
      at: 1, name: "ventas sin vacías", step: { function: "remove_empty_rows", kwargs: expect.any(Object) },
    });
    // the new dataset is the active one; the original keeps its three steps
    expect(await screen.findByRole("heading", { name: "ventas sin vacías" })).toBeInTheDocument();
    expect(api.project?.manifest.datasets.map((item) => item.steps.length)).toEqual([3, 2]);
    expect(screen.queryByText(/^Viendo/)).not.toBeInTheDocument();
  });

  it("makes a new dataset from a step's menu and from the viewing banner", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(within(stepList()).getByRole("button", { name: /^Acciones del paso 2/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Nuevo dataset hasta este paso…" }));
    let dialog = await screen.findByRole("dialog", { name: "Nuevo dataset desde el paso 2" });
    expect(within(dialog).getByRole("textbox", { name: "Nombre" })).toHaveValue("ventas (paso 2)");
    expect(within(dialog).getByRole("textbox", { name: "Nombre" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Crear dataset" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posts(api, "/api/datasets/ds_1/branch").at(-1)?.body).toEqual({ at: 2, name: "ventas (paso 2)" });
    expect(await screen.findByRole("heading", { name: "ventas (paso 2)" })).toBeInTheDocument();

    // back to the original, view its source and branch from there
    await user.click(within(panel()).getByRole("button", { name: /^ventas$/ }));
    expect(await screen.findByRole("heading", { name: "ventas" })).toBeInTheDocument();
    await user.click(within(stepList()).getByRole("button", { name: /^Origen/ }));
    await user.click(await screen.findByRole("button", { name: "Nuevo dataset desde aquí…" }));
    dialog = await screen.findByRole("dialog", { name: "Nuevo dataset desde el origen" });
    expect(within(dialog).getByRole("textbox", { name: "Nombre" })).toHaveValue("ventas (origen)");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(posts(api, "/api/datasets/ds_1/branch")).toHaveLength(1);
  });

  it("with a failing step, works from the states before it only", async () => {
    const project = threeSteps();
    const issue = { index: 1, function: "remove_empty_rows", message: "Columns not found: ['amount']" };
    installFakeApi({ project, previews: { ds_1: makePreview("ds_1") }, issues: { ds_1: issue } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeDisabled();

    // the state after step 1 is the one before the failing step: a step can go there
    await user.click(within(stepList()).getByRole("button", { name: /^Renombrar variables/ }));
    expect(await screen.findByText("Viendo paso 1 de 3")).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Limpiar" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Nuevo dataset desde aquí…" })).toBeEnabled();

    // the failing step and the ones after it do not exist yet as states
    await user.click(within(stepList()).getByRole("button", { name: /^Acciones del paso 2/ }));
    expect(await screen.findByRole("menuitem", { name: "Nuevo dataset hasta este paso…" })).toHaveAttribute("data-disabled");
    await user.keyboard("{Escape}");
    await user.click(within(stepList()).getByRole("button", { name: /^Acciones del paso 1/ }));
    expect(await screen.findByRole("menuitem", { name: "Nuevo dataset hasta este paso…" })).not.toHaveAttribute("data-disabled");
  });
});
