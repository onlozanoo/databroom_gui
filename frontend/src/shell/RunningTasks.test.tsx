import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, runTask, type TaskSummary } from "../api/client";
import i18n from "../i18n";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const task = (status: TaskSummary["status"], extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: "tk_1", kind: "export", name: "Sales", dataset_id: "ds_1", status, elapsed: 3, ...extra,
});

/** ``fetch`` answering with ``answers`` in order; returns the requests made. */
function stubFetch(...answers: Response[]) {
  const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url, headers: (init?.headers ?? {}) as Record<string, string>,
                 body: init?.body });
    const answer = answers.shift();
    if (!answer) throw new Error(`unexpected request ${url}`);
    return answer;
  }));
  return calls;
}

describe("runTask", () => {
  it("asks for a task and gives a quick answer as it is", async () => {
    const calls = stubFetch(json({ written: "C:\\out\\sales.csv" }));
    const result = await runTask("POST", "/datasets/ds_1/export", { name: "sales" });
    expect(result).toEqual({ written: "C:\\out\\sales.csv" });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers).toMatchObject({ "X-Databroom-Task": "1", "X-Databroom-Client": "1" });
    expect(calls[0].body).toBe(JSON.stringify({ name: "sales" }));
  });

  it("follows a long task until it ends and gives its result", async () => {
    const calls = stubFetch(json({ task: task("running") }, 202), json(task("running")),
                            json({ ...task("done"), result: { written: "x" } }));
    await expect(runTask("POST", "/datasets/ds_1/export")).resolves.toEqual({ written: "x" });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST /api/datasets/ds_1/export", "GET /api/tasks/tk_1", "GET /api/tasks/tk_1",
    ]);
  });

  it("a task that fails gives the error the request would have given", async () => {
    stubFetch(json({ task: task("running", { kind: "import" }) }, 202), json({
      ...task("failed"), error: { status: 422, detail: { code: "read_failed", message: "bad", path: "C:\\a.csv" } },
    }));
    const error = await runTask("POST", "/datasets/import").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: "read_failed", path: "C:\\a.csv" });
  });

  it("a cancelled task ends in task_cancelled", async () => {
    stubFetch(json({ task: task("running") }, 202), json({
      ...task("cancelled"), error: { status: 409, detail: { code: "task_cancelled", message: "cancelled" } },
    }));
    await expect(runTask("PUT", "/datasets/ds_1/sample")).rejects.toMatchObject({ code: "task_cancelled" });
  });

  it("a GET asks for a task without a body and stops asking when it is aborted", async () => {
    const calls = stubFetch(json({ task: task("running", { kind: "code" }) }, 202));
    const controller = new AbortController();
    const answer = runTask("GET", "/datasets/ds_1/code?language=pandas", undefined, controller.signal);
    await waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();
    await expect(answer).rejects.toBeDefined();
    expect(calls[0].body).toBeUndefined();
    expect(calls[0].headers).toMatchObject({ "X-Databroom-Task": "1" });
    expect(calls[0].headers).not.toHaveProperty("X-Databroom-Client");
  });
});

describe("RunningTasks", () => {
  it("lists what runs in the status bar and cancels it", async () => {
    const api = installFakeApi({ project: makeProject("Sales"), tasks: [task("running", { kind: "process" })] });
    renderAt("/m/data-cleaning");
    const bar = await screen.findByRole("contentinfo", { name: "Status bar" });
    expect(await within(bar).findByText("Processing every row of “Sales” · 3 s")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Cancel: Processing every row of “Sales”" }));
    expect(api.calls.some((call) => call.method === "POST" && call.url === "/api/tasks/tk_1/cancel")).toBe(true);
    expect(await within(bar).findByText("Processing every row of “Sales” · cancelling…")).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Cancel: Processing every row of “Sales”" })).toBeDisabled();
  });

  it("reads the project again when a task this window did not start ends", async () => {
    // another id than the tasks the tests above started (this window knows those as its own)
    const api = installFakeApi({ project: makeProject("Sales"), tasks: [task("running", { id: "tk_9", kind: "import" })] });
    renderAt("/m/data-cleaning");
    const bar = await screen.findByRole("contentinfo", { name: "Status bar" });
    await within(bar).findByText("Importing “Sales” · 3 s");
    const reads = () => api.calls.filter((call) => call.method === "GET" && call.url === "/api/project").length;
    const before = reads();
    api.tasks = [task("done", { id: "tk_9", kind: "import" })];
    await waitFor(() => expect(within(bar).queryByText(/Importing/)).not.toBeInTheDocument(), { timeout: 3000 });
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });
});
