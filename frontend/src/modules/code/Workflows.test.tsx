import { EditorView } from "@codemirror/view";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import { useCodeWorkspace } from "../../code/store";
import i18n from "../../i18n";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { emptyWorkflow, type FakeWorkflows } from "../../test/fakeWorkflows";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  localStorage.clear();
  useCodeWorkspace.setState({
    language: "broom", drafts: {}, at: {}, scripts: [], functions: [], active: "generated", previewOpen: true, scriptFolder: null,
    consoleRun: null, consoleOpen: false, codeSource: null, codeWorkflow: null, pipelineDataset: {},
  });
});

afterEach(() => vi.unstubAllGlobals());

const wire = (from: string, port: string, to: string) =>
  ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: "input" } });

/** Ventas -> a loop with a step inside -> an output, and a step on its own. */
function workflow(): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Mensual");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "Ventas" } },
    {
      id: "f", kind: "for_each", label: "Cada ciudad",
      config: {
        over: { kind: "groups", column: "city", type: "string" }, variable: "city",
        body: { nodes: [{ id: "k", kind: "operation", label: "Limpiar", config: { operation: "drop_columns", kwargs: {} } }], edges: [] },
      },
    } as WorkflowNode,
    { id: "b", kind: "operation", config: { operation: "drop_columns", kwargs: {} } },
    { id: "o", kind: "output", config: { name: "todo" } },
  ];
  document.definition.edges = [wire("s", "dataset", "f"), wire("s", "dataset", "b"), wire("f", "out:o", "o")];
  return document;
}

function setup(change: (state: FakeWorkflows) => void = () => {}, datasets = true) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.workflows = [{ id: "wf_a", name: "Mensual", path: "workflows/w.json", updated_at: "x" }];
  if (!datasets) Object.assign(project.manifest, { datasets: [], active_dataset: null });
  const api = installFakeApi({ project, operations: NODE_OPERATIONS, previews: { ds_1: makePreview("ds_1") } });
  api.workflows.documents.wf_a = workflow();
  change(api.workflows);
  renderAt("/m/code");
  return { api, user: userEvent.setup(), asked: api.workflows.code.asked };
}

const editor = () => screen.getByRole("textbox", { name: /del workflow/ });
const text = () => editor().textContent ?? "";
const steps = () => within(screen.getByRole("navigation", { name: "Pasos" }));
const part = () => screen.getByRole("combobox", { name: "Qué mostrar" });
const type = (more: string) => {
  const view = EditorView.findFromDOM(editor())!;
  view.dispatch({ changes: { from: view.state.doc.length, insert: more }, userEvent: "input.type" });
};
const openWorkflow = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.selectOptions(await screen.findByRole("combobox", { name: "Origen del código" }), "Mensual");
  await waitFor(() => expect(text()).toContain("# Cada ciudad"));
};

describe("the code of a workflow in the Code module", () => {
  it("is another source, with its steps in the order of the script", async () => {
    const { user } = setup();
    await openWorkflow(user);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Mensual");
    expect(steps().getAllByRole("button").map((item) => item.textContent)).toEqual(
      ["1Ventas", "2Cada ciudad", "Limpiar", "3Drop columns", "4todo"],
    );
    expect(screen.queryByRole("heading", { name: "Vista previa" })).toBeNull();
    // the file it reads, in the side panel
    expect(screen.getByRole("heading", { name: "Archivos de origen" })).toBeInTheDocument();

    await user.click(steps().getByRole("button", { name: "Limpiar" }));
    expect(screen.getByTestId("step-lines")).toHaveTextContent("“Limpiar”: líneas 9–10 del código, marcadas en el editor.");
    expect(steps().getByRole("button", { name: "Limpiar" })).toHaveAttribute("aria-current", "step");
    await user.click(steps().getByRole("button", { name: "Limpiar" }));
    expect(screen.queryByTestId("step-lines")).toBeNull();

    await user.selectOptions(screen.getByRole("combobox", { name: "Origen del código" }), "Pasos de ventas");
    expect(await screen.findByRole("heading", { level: 1, name: "ventas" })).toBeInTheDocument();
  });

  it("can be written up to a step, and each part keeps its own edits", async () => {
    const { user, asked } = setup();
    await openWorkflow(user);
    type("# mine");
    await waitFor(() => expect(text()).toContain("# mine"));
    expect(screen.getByText(/^Editado a mano/)).toBeInTheDocument();
    await user.click(steps().getByRole("button", { name: "Limpiar" }));
    await user.selectOptions(part(), "Drop columns");
    await waitFor(() => expect(text()).toContain("# drop_columns"));
    expect(screen.queryByTestId("step-lines")).toBeNull(); // the step chosen before is not in this part
    expect(text()).not.toContain("# mine");
    expect(text()).not.toContain("# Cada ciudad");
    expect(asked.at(-1)).toMatchObject({ scope: "until", targets: ["b"] });
    await user.selectOptions(part(), "Todo el workflow");
    await waitFor(() => expect(text()).toContain("# mine"));
    await user.click(screen.getByRole("button", { name: "Regenerar" }));
    await waitFor(() => expect(text()).not.toContain("# mine"));
  });

  it("the edits are saved as a script, and their notebook is made from the workflow", async () => {
    const { user, api } = setup();
    await openWorkflow(user);
    type("# mine");
    await user.click(screen.getByRole("button", { name: "Guardar como script…" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Guardar" }));
    await screen.findByText(/scripts\\Mensual\.py/);
    expect(Object.values(api.scriptFiles)[0]).toContain("# mine");
  });

  it("keeps the order that is chosen there in the workflow", async () => {
    const { user, api } = setup();
    await openWorkflow(user);
    type("# mine");
    await user.click(screen.getByRole("button", { name: "Orden…" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: /^Asistido/ }));
    await user.selectOptions(await dialog.findByRole("combobox", { name: "Paso 2" }), "Drop columns");
    await user.click(await dialog.findByRole("button", { name: "Usar este orden" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.workflows.documents.wf_a.export_preferences).toEqual({ order_mode: "assisted", preferred_order: ["s", "b"] });
    await waitFor(() => expect(steps().getAllByRole("button")[1]).toHaveTextContent("2Drop columns"));
    // what was typed is of the code before
    expect(screen.getByText(/ya no los repite/)).toBeInTheDocument();
  });

  it("says why the order could not be kept", async () => {
    const { user, api } = setup();
    await openWorkflow(user);
    await user.click(screen.getByRole("button", { name: "Orden…" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(await dialog.findByRole("radio", { name: /^Manual/ }));
    await user.click(dialog.getByRole("button", { name: "Subir Drop columns" }));
    api.workflows.refuse = "workflow_not_found";
    await user.click(dialog.getByRole("button", { name: "Usar este orden" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("El workflow ya no está en el proyecto.");
  });

  it.each([
    ["only moved its steps", (document: WorkflowDocument) => ({ ...document, presentation: { positions: { s: { x: 9, y: 9 } } } }), "# todo"],
    ["changed them", (document: WorkflowDocument): WorkflowDocument => ({
      ...document, definition: {
        ...document.definition,
        nodes: document.definition.nodes.map((node) => (node.id === "o" ? { ...node, config: { name: "nuevo" } } : node)),
      },
    }), "# nuevo"],
  ])("follows another window that %s meanwhile", async (_, change, expected) => {
    const { user, asked } = setup((state) => {
      state.code.refuse = ({ revision }) => {
        if (revision !== "r0") return null;
        void fetch("/api/workflows/wf_a", {
          method: "PUT", headers: { "Content-Type": "application/json", "X-Databroom-Client": "1" },
          body: JSON.stringify({ document: change(state.documents.wf_a), revision }),
        });
        return { code: "revision_conflict" };
      };
    });
    await openWorkflow(user);
    expect(text()).toContain(expected);
    expect(asked.map((body) => body.revision)).toEqual(["r0", "r1"]);
  });

  it("can be asked for again when it could not be written", async () => {
    let fails = true;
    const { user } = setup((state) => {
      state.code.refuse = () => (fails ? { code: "source_missing" } : null);
    });
    await user.selectOptions(await screen.findByRole("combobox", { name: "Origen del código" }), "Mensual");
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo generar el código");
    fails = false;
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(text()).toContain("# Cada ciudad"));
  });

  it("does not need a dataset, and goes back to the builder at its step", async () => {
    const { user } = setup(undefined, false);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Aún no hay datos");
    await openWorkflow(user);
    await user.click(steps().getByRole("button", { name: "Limpiar" }));
    await user.click(screen.getByRole("button", { name: "Abrir el workflow" }));
    expect(await screen.findByRole("combobox", { name: "Workflow" })).toHaveValue("wf_a");
  });

  it("shows an open script in its place", async () => {
    const { user } = setup();
    await openWorkflow(user);
    useCodeWorkspace.getState().openScript({ id: "sc_1", name: "suelto", path: "scripts/suelto.py", language: "pandas", code: "x = 1", saved: "x = 1" });
    expect(await screen.findByRole("textbox", { name: "Script scripts/suelto.py" })).toHaveTextContent("x = 1");
    await user.click(screen.getByRole("tab", { name: /Generado/ }));
    await waitFor(() => expect(text()).toContain("# Cada ciudad"));
  });
});
