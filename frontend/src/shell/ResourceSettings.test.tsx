import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => vi.unstubAllGlobals());

const section = async () => within(await screen.findByRole("group", { name: "Memory and cache of the workflows" }));

it("shows and keeps the general limits", async () => {
  const api = installFakeApi();
  renderAt("/settings");
  const user = userEvent.setup();
  const memory = await (await section()).findByLabelText<HTMLInputElement>("Memory (MB)");
  expect(memory.value).toBe("512");
  await user.clear(memory);
  await user.type(memory, "1024{Enter}");
  await waitFor(() => expect(api.resources).toEqual({ memory_mb: 1024, disk_mb: 2048, parallel: 2 }));

  // what is not a number leaves the one there was
  const parallel = (await section()).getByLabelText<HTMLInputElement>("Steps at once");
  await user.clear(parallel);
  await user.tab();
  expect(parallel.value).toBe("2");
  await user.clear(parallel);
  await user.type(parallel, "0{Enter}");
  await waitFor(() => expect(api.resources.parallel).toBe(1));
  expect((await section()).queryByRole("button", { name: "Empty the cache" })).toBeNull(); // no project is open
});

it("says what the open project keeps and empties it", async () => {
  const api = installFakeApi({
    project: makeProject("Ventas"), cacheUsage: { memory_bytes: 3 * 1024 ** 2, disk: { results: 2, bytes: 1024 ** 2 } },
  });
  renderAt("/settings");
  const user = userEvent.setup();
  expect(await (await section()).findByText("The open project keeps 3 MB in memory and 1 MB on disk (2 results).")).toBeInTheDocument();
  await user.click((await section()).getByRole("button", { name: "Empty the cache" }));
  expect(await (await section()).findByText("The open project keeps 0 B in memory and 0 B on disk (0 results).")).toBeInTheDocument();
  expect((await section()).getByRole("button", { name: "Empty the cache" })).toBeDisabled();
  expect(api.calls.some((call) => call.method === "DELETE" && call.url.endsWith("/workflow-cache"))).toBe(true);
});
