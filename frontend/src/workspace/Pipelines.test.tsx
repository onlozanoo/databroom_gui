import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { useHistoryView } from "../modules/data-cleaning/history";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useWorkspaceDialogs } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null, pipelineFolder: null });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

const panel = () => screen.getByRole("complementary", { name: "Espacio de trabajo" });
const stepItems = () => within(within(panel()).getByRole("list", { name: "Pasos" })).getAllByRole("listitem");
const withSteps = () =>
  makeProjectWithDataset("Ventas", [
    { id: "st_1", enabled: true, function: "rename_columns", args: [], kwargs: { mapping: { amount: "total" } } },
    { id: "st_2", enabled: true, function: "remove_empty_rows", args: [], kwargs: {} },
  ]);

async function openMenuItem(user: ReturnType<typeof userEvent.setup>, menu: string, item: string) {
  await user.click(screen.getByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("Pipelines", () => {
  it("saves the steps as a pipeline in the project, asking before replacing it", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    expect(within(panel()).getByRole("region", { name: "Pipelines" })).toHaveTextContent("Sin elementos");

    await openMenuItem(user, "Exportar", "Pasos como pipeline…");
    let dialog = await screen.findByRole("dialog", { name: "Guardar pasos como pipeline" });
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("ventas");
    expect(within(dialog).getByRole("radio", { name: "En el proyecto (carpeta pipelines/)" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText("Pipeline guardado en:")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("C:\\Docs\\Databroom\\Ventas\\pipelines\\ventas.json");
    await user.click(within(dialog).getByText("Cerrar", { selector: "button" }));

    const pipelines = within(panel()).getByRole("list", { name: "Pipelines" });
    expect(within(pipelines).getByRole("button", { name: "Aplicar el pipeline ventas al dataset activo" })).toHaveTextContent(
      "ventas2 pasos",
    );
    expect(screen.getByText("Sin guardar")).toBeInTheDocument();

    // same name again: confirm before replacing
    await user.click(within(panel()).getByRole("button", { name: "Guardar los pasos como pipeline…" }));
    dialog = await screen.findByRole("dialog", { name: "Guardar pasos como pipeline" });
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Ya existe C:\\Docs\\Databroom\\Ventas\\pipelines\\ventas.json. Pulsa Reemplazar para sobrescribirlo.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Reemplazar" }));
    expect(await within(dialog).findByText("Pipeline guardado en:")).toBeInTheDocument();
    const bodies = api.calls.filter((call) => call.url === "/api/pipelines").map((call) => call.body);
    expect(bodies).toEqual([
      { dataset_id: "ds_1", name: "ventas" },
      { dataset_id: "ds_1", name: "ventas" },
      { dataset_id: "ds_1", name: "ventas", overwrite: true },
    ]);
  });

  it("exports the pipeline to another folder without listing it in the project", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    await openMenuItem(user, "Exportar", "Pasos como pipeline…");
    const dialog = await screen.findByRole("dialog", { name: "Guardar pasos como pipeline" });
    await user.clear(within(dialog).getByLabelText("Nombre"));
    await user.type(within(dialog).getByLabelText("Nombre"), "para_otros");
    await user.click(within(dialog).getByRole("radio", { name: "Exportar a otra carpeta" }));
    await within(dialog).findByRole("list", { name: "Carpetas en C:\\Docs\\Databroom" });
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    expect(await within(dialog).findByText("C:\\Docs\\Databroom\\para_otros.json")).toBeInTheDocument();
    expect(api.calls.find((call) => call.url === "/api/pipelines")?.body).toEqual({
      dataset_id: "ds_1", name: "para_otros", folder: "C:\\Docs\\Databroom",
    });
    expect(api.project?.manifest.pipelines).toEqual([]);
  });

  it("applies a pipeline file to the dataset; a failing one adds no step", async () => {
    const api = installFakeApi({ project: withSteps(), previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");

    await openMenuItem(user, "Importar", "Pipeline…");
    let dialog = await screen.findByRole("dialog", { name: "Aplicar pipeline" });
    await user.dblClick(await within(dialog).findByRole("button", { name: /^Data/ }));
    await user.click(await within(dialog).findByRole("button", { name: /^malo\.json/ }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar pipeline" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "No se añadió ningún paso. Step 2 (rename_columns): Columns not found: ['nope']",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(stepItems()).toHaveLength(3);

    await openMenuItem(user, "Importar", "Pipeline…");
    dialog = await screen.findByRole("dialog", { name: "Aplicar pipeline" });
    // the folder is remembered
    await user.click(await within(dialog).findByRole("button", { name: /^limpieza\.json/ }));
    await user.click(within(dialog).getByRole("button", { name: "Aplicar pipeline" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(stepItems()).toHaveLength(5);
    expect(api.calls.filter((call) => call.url === "/api/pipelines/apply").map((call) => call.body)).toEqual([
      { dataset_id: "ds_1", path: "C:\\Data\\malo.json" },
      { dataset_id: "ds_1", path: "C:\\Data\\limpieza.json" },
    ]);
  });

  it("applies a project pipeline from the side panel, but not while viewing an earlier step", async () => {
    const project = withSteps();
    project.manifest.pipelines = [{ id: "pl_1", name: "limpieza", path: "pipelines/limpieza.json", steps: 2 }];
    const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await screen.findByRole("table");
    const apply = within(panel()).getByRole("button", { name: "Aplicar el pipeline limpieza al dataset activo" });

    await user.click(within(panel()).getByRole("button", { name: /^Origen/ }));
    await screen.findByText(/^Viendo el origen/);
    expect(apply).toBeDisabled();
    expect(within(panel()).getByRole("button", { name: "Guardar los pasos como pipeline…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Volver al final" }));
    expect(apply).toBeEnabled();

    await user.click(apply);
    const dialog = await screen.findByRole("dialog", { name: "Aplicar pipeline" });
    expect(dialog).toHaveTextContent("Se añadirán 2 pasos de «limpieza» a «ventas».");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar pipeline" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(stepItems()).toHaveLength(5);
    expect(api.calls.find((call) => call.url === "/api/pipelines/apply")?.body).toEqual({
      dataset_id: "ds_1", pipeline_id: "pl_1",
    });
  });
});
