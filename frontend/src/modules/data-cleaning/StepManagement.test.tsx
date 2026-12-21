import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useStepEditor } from "./history";
import { useHistoryView } from "../../workspace/historyView";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
  useStepEditor.setState({ editing: null });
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

async function openStepMenu(user: ReturnType<typeof userEvent.setup>, label: RegExp) {
  await user.click(within(stepList()).getByRole("button", { name: label }));
  return screen.findByRole("menu");
}

const stepNames = () =>
  within(stepList())
    .getAllByRole("listitem")
    .slice(1)
    .map((item) => item.getAttribute("data-step-id"));

describe("Step management", () => {
  it("edits a step's parameters in its modal, on the state before it", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1", ["order_id", "amount"]) } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    const menu = await openStepMenu(user, /^Acciones del paso 1: Renombrar variables/);
    await user.click(within(menu).getByRole("menuitem", { name: "Editar…" }));
    const dialog = await screen.findByRole("dialog", { name: "Editar paso 1: Renombrar variables" });
    // the form starts with the step's parameters, on the columns of the state before it (the source)
    expect(api.calls.some((call) => call.url === "/api/datasets/ds_1/preview?limit=200&at=0")).toBe(true);
    expect(within(dialog).getByLabelText("Clave 1")).toHaveValue("amount");
    expect(within(dialog).getByLabelText("Valor 1")).toHaveValue("total");

    await user.clear(within(dialog).getByLabelText("Valor 1"));
    await user.type(within(dialog).getByLabelText("Valor 1"), "importe");
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });
    await vi.waitFor(() =>
      expect(api.calls.filter((call) => call.url === "/api/datasets/ds_1/preview-step").at(-1)?.body).toEqual({
        function: "rename_columns", kwargs: { mapping: { amount: "importe" } }, mode: "edit", at: 0,
      }),
    );
    expect(await within(preview).findByText("Los 2 pasos siguientes funcionan con este cambio (comprobado en la muestra).")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const put = api.calls.find((call) => call.method === "PUT");
    expect(put?.url).toBe("/api/datasets/ds_1/steps/st_1");
    expect(put?.body).toEqual({ function: "rename_columns", kwargs: { mapping: { amount: "importe" } } });
    expect(await within(stepList()).findByText("amount → importe")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" })).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(await within(stepList()).findByText("amount → total")).toBeInTheDocument();
  });

  it("warns in the modal when the change breaks a following step, then keeps and marks it", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");

    await user.click(await within(await openStepMenu(user, /^Acciones del paso 1/)).findByRole("menuitem", { name: "Editar…" }));
    const dialog = await screen.findByRole("dialog", { name: /^Editar paso 1/ });
    await user.clear(within(dialog).getByLabelText("Valor 1"));
    await user.type(within(dialog).getByLabelText("Valor 1"), "breaks");
    const preview = within(dialog).getByRole("region", { name: "Vista previa" });
    expect(await within(preview).findByText("Con este cambio fallará el paso 2 (Eliminar filas vacías (original)):")).toBeInTheDocument();
    expect(preview).toHaveTextContent("Columns not found: ['amount']");
    expect(preview).toHaveTextContent("Si guardas, el paso se conserva y queda marcado");

    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const banner = await screen.findByText(/^El paso 2 \(Eliminar filas vacías \(original\)\) falla y se conserva/);
    expect(banner.closest("[role=alert]")).toHaveTextContent("La tabla muestra el estado tras el paso 1.");
    expect(within(stepList()).getByText("Falla:")).toBeInTheDocument();
    expect(within(stepList()).getByText("no ejecutado")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Transformar" })).toBeDisabled();
    expect(api.project?.manifest.datasets[0].steps).toHaveLength(3); // nothing lost

    // a step after the failing one cannot be edited yet
    const later = await openStepMenu(user, /^Acciones del paso 3/);
    expect(within(later).getByRole("menuitem", { name: "Editar…" })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");

    // disabling the failing step clears the issue
    await user.click(within(await openStepMenu(user, /^Acciones del paso 2/)).getByRole("menuitem", { name: "Desactivar" }));
    await vi.waitFor(() => expect(screen.queryByText(/falla y se conserva/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeEnabled();
    expect(within(stepList()).getByText("desactivado")).toBeInTheDocument();
  });

  it("shows a failing step reported when the dataset is first loaded", async () => {
    installFakeApi({
      project: threeSteps(),
      previews: { ds_1: makePreview("ds_1") },
      issues: { ds_1: { index: 0, function: "rename_columns", message: "Columns not found: ['amount']" } },
    });
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    expect(await screen.findByText("El paso 1 (Renombrar variables) falla y se conserva")).toBeInTheDocument();
    expect(screen.getByText("La tabla muestra el estado tras el paso 0. En el panel de pasos, edítalo, desactívalo o elimínalo para continuar; Ctrl+Z deshace el último cambio.")).toBeInTheDocument();
    expect(within(stepList()).getAllByText("no ejecutado")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Limpiar" })).toBeDisabled();
    // the table shows the source (the state before the failing step), so that is the current entry
    expect(within(stepList()).getByRole("button", { name: /^Origen/ })).toHaveAttribute("aria-current", "step");
    expect(within(stepList()).getByRole("button", { name: /^Ordenar observaciones/ })).not.toHaveAttribute("aria-current");
  });

  it("disables, enables, moves and removes steps; every change can be undone", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    expect(stepNames()).toEqual(["st_1", "st_2", "st_3"]);

    // the first step cannot move up, the last one cannot move down
    let menu = await openStepMenu(user, /^Acciones del paso 1/);
    expect(within(menu).getByRole("menuitem", { name: "Subir" })).toHaveAttribute("aria-disabled", "true");
    await user.click(within(menu).getByRole("menuitem", { name: "Bajar" }));
    await vi.waitFor(() => expect(stepNames()).toEqual(["st_2", "st_1", "st_3"]));
    expect(api.calls.find((call) => call.url.endsWith("/move"))?.body).toEqual({ to: 1 });

    menu = await openStepMenu(user, /^Acciones del paso 3/);
    expect(within(menu).getByRole("menuitem", { name: "Bajar" })).toHaveAttribute("aria-disabled", "true");
    await user.click(within(menu).getByRole("menuitem", { name: "Desactivar" }));
    await vi.waitFor(() => expect(within(stepList()).getByText("desactivado")).toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "PATCH")?.body).toEqual({ enabled: false });

    menu = await openStepMenu(user, /^Acciones del paso 3/);
    await user.click(within(menu).getByRole("menuitem", { name: "Activar" }));
    await vi.waitFor(() => expect(within(stepList()).queryByText("desactivado")).not.toBeInTheDocument());

    menu = await openStepMenu(user, /^Acciones del paso 1/);
    await user.click(within(menu).getByRole("menuitem", { name: "Eliminar" }));
    await vi.waitFor(() => expect(stepNames()).toEqual(["st_1", "st_3"]));
    expect(api.calls.find((call) => call.method === "DELETE")?.url).toBe("/api/datasets/ds_1/steps/st_2");

    // undo walks back through remove, enable, disable and move
    const undo = screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" });
    await user.click(undo);
    await vi.waitFor(() => expect(stepNames()).toEqual(["st_2", "st_1", "st_3"]));
    await user.click(undo);
    await user.click(undo);
    await vi.waitFor(() => expect(api.calls.filter((call) => call.url.endsWith("/undo"))).toHaveLength(3));
    await user.click(undo);
    await vi.waitFor(() => expect(stepNames()).toEqual(["st_1", "st_2", "st_3"]));
    await user.keyboard("{Control>}y{/Control}");
    await vi.waitFor(() => expect(stepNames()).toEqual(["st_2", "st_1", "st_3"]));
  });

  it("explains a step change Core rejects and keeps the history", async () => {
    const api = installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    await user.click(within(await openStepMenu(user, /^Acciones del paso 1/)).getByRole("menuitem", { name: "Editar…" }));
    const dialog = await screen.findByRole("dialog", { name: /^Editar paso 1/ });
    await user.clear(within(dialog).getByLabelText("Valor 1"));
    await user.type(within(dialog).getByLabelText("Valor 1"), "fail");
    await user.click(within(dialog).getByRole("button", { name: "Guardar cambios" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No se pudo aplicar la operación: Core said no");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(stepList()).getByText("amount → total")).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === "PUT")).toHaveLength(1);
  });

  it("offers no form for a step recorded with positional arguments", async () => {
    const project = makeProjectWithDataset("Ventas", [
      { id: "st_1", enabled: true, function: "rename_column", args: ["amount", "total"], kwargs: {} },
    ]);
    installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    const menu = await openStepMenu(user, /^Acciones del paso 1/);
    const edit = within(menu).getByRole("menuitem", { name: "Editar…" });
    expect(edit).toHaveAttribute("aria-disabled", "true");
    expect(edit).toHaveAttribute("title", "Este paso no tiene formulario en la aplicación: puedes desactivarlo, moverlo o eliminarlo.");
    expect(within(menu).getByRole("menuitem", { name: "Desactivar" })).not.toHaveAttribute("aria-disabled");
  });

  it("gives every step a drag handle that can be used with the keyboard", async () => {
    installFakeApi({ project: threeSteps(), previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    const handle = within(stepList()).getByRole("button", { name: "Mover el paso 2: Eliminar filas vacías (original)" });
    expect(handle).toHaveAttribute("aria-roledescription", "sortable");
    expect(handle).toHaveAttribute("aria-describedby");
    const instructions = document.getElementById(handle.getAttribute("aria-describedby")!);
    expect(instructions).toHaveTextContent("Para mover un paso, pulsa Espacio o Intro");
  });
});
