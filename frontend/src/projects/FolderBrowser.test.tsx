import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useWorkspaceDialogs } from "../workspace/store";

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
  useWorkspaceDialogs.setState({ dialog: { kind: "import" }, importFolder: null });
});

afterEach(() => vi.unstubAllGlobals());

it("a listing that arrives while the user types a path does not replace what they typed", async () => {
  installFakeApi({ project: makeProject("Ventas") });
  const answer = globalThis.fetch;
  let release = () => {};
  const late = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/fs/folders") && !url.includes("path=")) await late; // the first listing is slow
    return answer(input, init);
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  const dialog = await screen.findByRole("dialog", { name: "Import data" });
  const path = within(dialog).getByRole("textbox", { name: "Path" });
  await user.type(path, "C:\\Data");
  release();
  expect(await within(dialog).findByRole("list", { name: "Folders and data files in C:\\Docs\\Databroom" })).toBeInTheDocument();
  expect(path).toHaveValue("C:\\Data");

  await user.click(within(dialog).getByRole("button", { name: "Go" }));
  expect(await within(dialog).findByRole("button", { name: /ventas\.csv/ })).toBeInTheDocument();
  expect(path).toHaveValue("C:\\Data");
});

it("a path pasted in the box just after the folder's own appears replaces it", async () => {
  installFakeApi({ project: makeProject("Ventas") });
  const answer = globalThis.fetch;
  let release = () => {};
  const late = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/api/fs/folders")) await late;
    return answer(input, init);
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  const path = within(await screen.findByRole("dialog", { name: "Import data" })).getByRole("textbox", { name: "Path" });
  await user.click(path); // the box is empty still
  release();
  await waitFor(() => expect(path).toHaveValue("C:\\Docs\\Databroom"));
  await user.paste("C:\\Data");
  expect(path).toHaveValue("C:\\Data");
  await user.paste("2"); // what the user writes is not selected
  expect(path).toHaveValue("C:\\Data2");
});
