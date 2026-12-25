import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunRequest } from "../../api/workflowRuns";
import type { WorkflowDocument, WorkflowNode } from "../../api/workflows";
import i18n from "../../i18n";
import { installFakeApi, makeProjectWithDataset } from "../../test/fakeApi";
import { fakeCheck } from "../../test/fakeDecisions";
import { emptyWorkflow, type FakeWorkflows } from "../../test/fakeWorkflows";
import "./canvasTests";
import { renderAt } from "../../test/render";
import { NODE_OPERATIONS } from "../../test/workflowOperations";
import { useResults } from "./execution";
import { useWorkflowStore } from "./store";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  useWorkflowStore.setState({ open: {}, drafts: {} });
  useResults.setState({ height: 240, collapsed: false, sampleRows: 1000 });
});

afterEach(() => vi.unstubAllGlobals());

const HAS_ROWS = { type: "table", expr: "n_rows > 0", severity: "critical" };
const BALANCE = { type: "not_null", column: "balance", limits: { warning: 1, critical: 5 } };
const checking = (checks: unknown[] = [HAS_ROWS, BALANCE]): Omit<WorkflowNode, "id"> =>
  ({ kind: "assert", label: "Quality", config: { checks }, bindings: { n_rows: { measure: "size", type: "integer" } } });
const VALIDATE: Omit<WorkflowNode, "id"> = {
  kind: "validation", label: "Report", config: { operation: "validate", kwargs: { checks: [{ type: "unique", columns: ["id"] }], mode: "flag" } },
};

/** ventas -> the node that checks -> an output. */
function workflow(node: Omit<WorkflowNode, "id">): WorkflowDocument {
  const document = emptyWorkflow("wf_a", "Monthly");
  document.definition.nodes = [
    { id: "s", kind: "source", config: { source: "ventas" } }, { id: "c", ...node } as WorkflowNode,
    { id: "o", kind: "output", config: { name: "checked" } },
  ];
  document.definition.edges = [
    { id: "s-c", from: { node: "s", port: "dataset" }, to: { node: "c", port: "input" } },
    { id: "c-o", from: { node: "c", port: node.kind === "assert" ? "data" : "result" }, to: { node: "o", port: "input" } },
  ];
  document.presentation = { positions: { s: { x: 0, y: 0 }, c: { x: 0, y: 140 }, o: { x: 0, y: 320 } } };
  document.execution = { mode: "manual" };
  return document;
}

const node = (id: string) => window.document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
const panel = () => within(screen.getByRole("region", { name: "Selection" }));
const results = () => within(screen.getByRole("region", { name: "Results" }));

async function open(document: WorkflowDocument, change: (state: FakeWorkflows) => void = () => {}) {
  const project = makeProjectWithDataset("Ventas");
  project.manifest.settings = {};
  project.manifest.workflows = [{ id: document.id, name: document.name, path: "workflows/w.json", updated_at: "x" }];
  const api = installFakeApi({ project, operations: NODE_OPERATIONS });
  api.workflows.documents[document.id] = document;
  api.workflows.columns = { ventas: ["id", "balance", "city"] };
  api.workflows.dtypes = { id: "int64", balance: "float64" };
  change(api.workflows);
  renderAt("/m/pipeline-builder");
  await waitFor(() => expect(node("c")).not.toBeNull());
  fireEvent.click(node("c"));
  await panel().findByRole("group", { name: "Rules" });
  const config = () => api.workflows.documents.wf_a.definition.nodes.find((item) => item.id === "c")!.config;
  return { api, config, user: userEvent.setup() };
}
const listed = () => within(panel().getByRole("group", { name: "Rules" })).getAllByRole("listitem").map((item) => item.textContent);
const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }));

describe("the rules of an assert", () => {
  it("come with one: that the table has rows", async () => {
    const { user, api } = await open(workflow(checking()));
    await user.click(screen.getByRole("button", { name: "Decisions" }));
    await user.click(await screen.findByRole("button", { name: "Assert: check the table" }));
    await waitFor(() => expect(api.workflows.documents.wf_a.definition.nodes.at(-1)).toMatchObject({
      kind: "assert", config: { checks: [{ type: "table", expr: "n_rows > 0", severity: "critical" }] },
      bindings: { n_rows: { measure: "size", type: "integer" } },
    }));
  });

  it("say in words what they check and what happens", async () => {
    await open(workflow(checking()));
    expect(listed()).toEqual([
      expect.stringMatching(/^n_rows > 0Stops$/),
      expect.stringMatching(/^balance: no missing values.*Warns when more than 1% fails.*Stops when more than 5% fails/),
    ]);
    expect(node("c")).toHaveTextContent("2 rules");
    expect([...node("c").querySelectorAll(".react-flow__handle.source")].map((handle) => handle.getAttribute("aria-label")))
      .toEqual(["Output Data of Quality", "Output Report of Quality"]);
  });

  it("are added with a form that only asks for what each one needs", async () => {
    const { user, config } = await open(workflow(checking([HAS_ROWS])));
    await user.click(panel().getByRole("button", { name: "Add a rule" }));
    const form = await dialog("Add a rule");
    await user.selectOptions(form.getByRole("combobox", { name: "What it checks" }), "Within limits");
    expect(form.queryByRole("textbox", { name: "Allowed values" })).toBeNull();
    await user.click(form.getByRole("button", { name: "Save" }));
    expect(form.getAllByRole("alert").map((item) => item.textContent)).toEqual(["This field is required.", "Type at least one of the two limits."]);

    await user.click(form.getByRole("checkbox", { name: "balance" }));
    expect(form.getAllByRole("alert").map((item) => item.textContent)).toEqual(["Type at least one of the two limits."]);
    await user.type(form.getByRole("textbox", { name: "Lowest" }), "0");
    expect(form.queryByRole("alert")).toBeNull(); // what is corrected is not marked any more
    expect(form.getByRole("textbox", { name: "Lowest" })).toHaveFocus();
    await user.selectOptions(form.getByRole("combobox", { name: "What happens" }), "Warn and, if it is worse, stop");
    fireEvent.change(form.getByRole("spinbutton", { name: "Warn when more than this fails" }), { target: { value: "10" } });
    fireEvent.change(form.getByRole("spinbutton", { name: "Stop when more than this fails" }), { target: { value: "2" } });
    await user.click(form.getByRole("button", { name: "Save" }));
    const fault = form.getByRole("spinbutton", { name: "Stop when more than this fails" });
    expect(fault).toHaveAccessibleDescription("It has to be higher than the percentage of the warning.");
    expect(fault).toHaveFocus();
    fireEvent.change(fault, { target: { value: "20" } });
    await user.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(config().checks).toEqual([
      HAS_ROWS, { type: "range", column: "balance", min: 0, limits: { warning: 10, critical: 20 } },
    ]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("are changed and removed, and what was not touched stays", async () => {
    const { user, config } = await open(workflow(checking()));
    await user.click(panel().getByRole("button", { name: "Edit the rule: balance: no missing values" }));
    const form = await dialog("Edit the rule");
    expect(form.getByRole("spinbutton", { name: "Stop when more than this fails" })).toHaveValue(5);
    await user.type(form.getByRole("textbox", { name: /^Name of the rule/ }), "Known balance");
    await user.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(config().checks).toEqual([HAS_ROWS, { ...BALANCE, name: "Known balance" }]));
    await user.click(await panel().findByRole("button", { name: "Remove the rule: n_rows > 0" }));
    await waitFor(() => expect(config().checks).toEqual([{ ...BALANCE, name: "Known balance" }]));
  });

  it("asks where the names of a condition on the table come from", async () => {
    const { user, config } = await open(workflow(checking([BALANCE])));
    await user.click(panel().getByRole("button", { name: "Add a rule" }));
    const form = await dialog("Add a rule");
    await user.selectOptions(form.getByRole("combobox", { name: "What it checks" }), "A condition on the whole table");
    const condition = form.getByRole("textbox", { name: /^Condition on the table/ });
    await user.type(condition, "n_rows >");
    await user.click(form.getByRole("button", { name: "Save" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Syntax error"); // it stays open, with what was typed
    expect(config().checks).toHaveLength(1);
    await user.type(condition, " expected_rows");
    await user.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(config().checks).toHaveLength(2));
    expect(await panel().findByText("“expected_rows” has no value.")).toBeInTheDocument();
  });

  it("are the same as JSON, which is not kept while it is wrong", async () => {
    const { user, config } = await open(workflow(checking([HAS_ROWS])));
    await user.click(panel().getByText("Advanced: edit as JSON"));
    const json = panel().getByRole<HTMLTextAreaElement>("textbox", { name: "Rules as JSON" });
    expect(JSON.parse(json.value)).toEqual([HAS_ROWS]);
    expect(panel().getByRole("button", { name: "Apply" })).toBeDisabled();

    fireEvent.change(json, { target: { value: '[\n  {"type": "unique" "columns": ["id"]}\n]' } });
    await user.click(panel().getByRole("button", { name: "Apply" }));
    expect(panel().getByRole("alert")).toHaveTextContent("It is not valid JSON: check line 2, column 21. Nothing was changed.");
    expect(json).toHaveFocus();
    expect(json).toHaveAccessibleDescription(/check line 2/);
    expect(config().checks).toEqual([HAS_ROWS]);

    const made = [{ type: "unique", columns: ["id"], limits: { critical: 0 } }];
    fireEvent.change(json, { target: { value: JSON.stringify(made) } });
    await user.click(panel().getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(config().checks).toEqual(made));
    await waitFor(() => expect(listed()).toEqual([expect.stringMatching(/^id: no duplicates/)])); // the list is the same thing
    expect(panel().queryByRole("alert")).toBeNull();

    fireEvent.change(json, { target: { value: "[]" } });
    await user.click(panel().getByRole("button", { name: "Discard" }));
    expect(JSON.parse(json.value)).toEqual(made);
  });

  it("can only stop, or go on by another connection", async () => {
    await open(workflow(checking()));
    const failure = within(panel().getByRole("group", { name: "If it fails" }));
    expect(within(failure.getByRole("combobox")).getAllByRole<HTMLOptionElement>("option").map((item) => item.value)).toEqual(["stop", "connection"]);
    expect(failure.queryByRole("spinbutton")).toBeNull(); // it would say the same again
    expect(panel().queryByRole("combobox", { name: "Engine" })).toBeNull();
  });
});

describe("the rules of a validate", () => {
  it("are edited in the same place, with the percentage it uses", async () => {
    const { user, config } = await open(workflow(VALIDATE));
    expect(listed()).toEqual([expect.stringMatching(/^id: no duplicates/)]);
    await user.click(panel().getByRole("button", { name: "Add a rule" }));
    const form = await dialog("Add a rule");
    const types = within(form.getByRole("combobox", { name: "What it checks" })).getAllByRole("option").map((item) => item.textContent);
    expect(types).not.toContain("A condition on the whole table");
    await user.click(form.getByRole("checkbox", { name: "city" }));
    expect(form.queryByRole("combobox", { name: "What happens" })).toBeNull();
    fireEvent.change(form.getByRole("spinbutton", { name: "Percentage of rows that can fail" }), { target: { value: "2.5" } });
    await user.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(config().kwargs).toMatchObject({
      checks: [{ type: "unique", columns: ["id"] }, { type: "not_null", column: "city", max_failed_pct: 2.5 }], mode: "flag",
    }));
  });

  it("are not in the whole form, which keeps the rest", async () => {
    const { user } = await open(workflow(VALIDATE));
    await user.click(panel().getByRole("button", { name: "Configure…" }));
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByRole("combobox", { name: /^mode/ })).toBeInTheDocument();
    expect(form.queryByText(/^checks/)).toBeNull();
  });
});

describe("a run with rules", () => {
  const MET = fakeCheck({ name: "table_1", type: "table", columns: "", n_rows: null, n_failed: null, pct_failed: null, values: { n_rows: 250 } });
  const wrong = (severity: "warning" | "critical") => fakeCheck({
    check: 1, name: "not_null_2", columns: "balance", limits: { warning: 1, critical: 5 }, passed: false, severity,
    n_failed: severity === "critical" ? 120 : 5, pct_failed: severity === "critical" ? 48 : 2,
  });

  it("stops when one is not met, and shows its rows", async () => {
    const { user, api } = await open(workflow(checking()), (state) => {
      state.checks = { c: [MET, wrong("critical")] };
    });
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("c")).toHaveTextContent("Failed"));
    expect(results().getByRole("tab", { name: "Rules" })).toHaveAttribute("aria-selected", "true");
    expect(await results().findByText("1 of 2 is not met.")).toBeInTheDocument();
    const table = within(results().getByRole("region", { name: "What each rule gave" }));
    const rows = table.getAllByRole("row").slice(1).map((row) => row.textContent);
    expect(rows[0]).toMatch(/^n_rows > 0.*Met.*n_rows = 250/);
    expect(rows[1]).toMatch(/^balance: no missing values.*Not met: stops.*120 of 250 \(48%\)/);
    expect(table.queryByRole("button", { name: "n_rows > 0" })).toBeNull(); // it has no rows

    await user.click(table.getByRole("button", { name: "balance: no missing values" }));
    const failing = within(await results().findByRole("region", { name: "Rows that do not meet: balance: no missing values" }));
    expect(await failing.findByText("fails 0")).toBeInTheDocument();
    expect(api.calls.some((call) => /failing-rows\?.*check=1/.test(call.url))).toBe(true);
    expect(results().getByText("120 of 250 (48%)")).toBeInTheDocument(); // with what the rule gave
    expect(results().getByRole("button", { name: "Back to the rules" })).toHaveFocus();
    await user.click(results().getByRole("button", { name: "Back to the rules" }));
    expect(results().queryByText("fails 0")).toBeNull();
    expect(results().getByRole("button", { name: "balance: no missing values" })).toHaveFocus();

    await user.click(results().getByRole("tab", { name: "Preview" }));
    expect(results().getByRole("alert")).toHaveTextContent("The table does not meet: balance: no missing values. That is why it does not go on.");
    await user.click(results().getByRole("tab", { name: "Rules" }));
    fireEvent.click(node("s"));
    expect(await results().findByRole("region", { name: "Rows of ventas" })).toBeInTheDocument(); // what has no rules opens on its rows
    expect(results().queryByRole("tab", { name: "Rules" })).toBeNull();
  });

  it("goes on with a warning, which the run says", async () => {
    const { user } = await open(workflow(checking()), (state) => {
      state.checks = { c: [MET, wrong("warning")] };
    });
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(node("c")).toHaveTextContent("Done, with warnings"));
    expect(node("o")).toHaveTextContent("Done");
    await user.click(results().getByRole("tab", { name: "Preview" }));
    expect(await results().findByText("The table does not meet these rules, which only warn: balance: no missing values.")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "History" }));
    expect(await results().findByRole("cell", { name: "Done, with warnings" })).toBeInTheDocument();
  });

  it("does not stop a preview, and says that a full run would", async () => {
    const { user, api } = await open(workflow(checking()), (state) => {
      state.checks = { c: [MET, wrong("critical")] };
    });
    await user.click(await results().findByRole("button", { name: "Preview it on a sample" }));
    expect(await results().findByText("Not met: a full run would stop")).toBeInTheDocument();
    await user.click(results().getByRole("tab", { name: "Preview" }));
    expect(await results().findByText(/A full run would stop here/)).toBeInTheDocument();
    expect(results().getByRole("region", { name: "Rows of Quality" })).toBeInTheDocument();
    expect(api.calls.filter((call) => call.url.endsWith("/run")).map((call) => (call.body as RunRequest).mode)).toEqual(["preview"]);
  });
});
