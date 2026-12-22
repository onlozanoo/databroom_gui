import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { firstLine } from "../../operations/StepComment";
import { useProjectDialogs } from "../../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useCommentDialog } from "./history";
import { useHistoryView } from "../../workspace/historyView";

// the first load of the Markdown parser can take longer than a findBy waits when every file runs at once
beforeAll(async () => {
  await import("../../ui/MarkdownText");
});

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
  useHistoryView.setState({ view: null });
  useCommentDialog.setState({ describing: null });
});

afterEach(() => vi.unstubAllGlobals());

const NOTE = "## Filas de **prueba**\n\nLas pidió *finanzas*:\n\n- una\n- dos";

const setup = (comment?: string) => {
  const api = installFakeApi({
    project: makeProjectWithDataset("Ventas", [
      { id: "st_1", enabled: true, function: "remove_empty_rows", args: [], kwargs: {}, ...(comment ? { comment } : {}) },
    ]),
    previews: { ds_1: makePreview("ds_1", ["order_id", "amount"]) },
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user };
};

const panel = () => screen.getByRole("complementary", { name: "Espacio de trabajo" });
const patches = (api: ReturnType<typeof installFakeApi>) =>
  api.calls.filter((call) => call.method === "PATCH" && call.url.includes("/steps/")).map((call) => call.body);

async function openDialog(user: ReturnType<typeof userEvent.setup>, item: string) {
  await screen.findByRole("grid");
  await user.click(within(panel()).getByRole("button", { name: /^Acciones del paso 1/ }));
  await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: item }));
  return screen.findByRole("dialog", { name: /^Descripción del paso 1/ });
}

describe("firstLine", () => {
  it.each([
    ["Hola", "Hola"],
    ["\n\n# Un **título**\n\ntexto", "Un título"],
    ["> *cita* con `código`", "cita con código"],
    ["- [enlace](https://a.co) y ![foto](x.png)", "enlace y foto"],
    ["1. _uno_", "uno"],
    ["snake_case_name * 2", "snake_case_name * 2"],
    ["---\nabajo", "abajo"],
    ["```sql\nSELECT 1\n```", "SELECT 1"],
    ["***", "***"],
  ])("%j", (text, line) => expect(firstLine(text)).toBe(line));
});

describe("Description of a step", () => {
  it("is written in Markdown and shown with its format", async () => {
    const { api, user } = setup();
    await screen.findByRole("grid");
    const previews = api.calls.filter((call) => call.url.includes("/preview")).length;
    const dialog = await openDialog(user, "Añadir descripción…");
    const text = within(dialog).getByRole("textbox", { name: "Descripción" });
    expect(text).toHaveFocus();
    await user.click(text);
    await user.paste(NOTE);

    await user.click(within(dialog).getByRole("tab", { name: "Vista previa" }));
    expect(await within(dialog).findByRole("heading", { name: "Filas de prueba" })).toBeInTheDocument();
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["una", "dos"]);
    await user.keyboard("{ArrowLeft}");
    expect(within(dialog).getByRole("tab", { name: "Escribir" })).toHaveFocus();
    expect(within(dialog).getByRole("textbox", { name: "Descripción" })).toHaveValue(NOTE);

    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patches(api)).toEqual([{ comment: NOTE }]);
    // the table does not change: it is not fetched again
    expect(api.calls.filter((call) => call.url.includes("/preview"))).toHaveLength(previews);

    // in the list: its first line; opened, all of it
    const toggle = await within(panel()).findByRole("button", { name: /: Filas de prueba$/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(panel()).queryByText("finanzas")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect((await within(panel()).findByText("finanzas")).tagName).toBe("EM");
  });

  it("is changed, removed, and nothing is sent when it stays the same", async () => {
    const { api, user } = setup("Antes");
    let dialog = await openDialog(user, "Editar descripción…");
    expect(within(dialog).getByRole("textbox")).toHaveValue("Antes");
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patches(api)).toEqual([]);

    dialog = await openDialog(user, "Editar descripción…");
    await user.type(within(dialog).getByRole("textbox"), " y después{Control>}{Enter}{/Control}");
    expect(await within(panel()).findByText("Antes y después")).toBeInTheDocument();

    dialog = await openDialog(user, "Editar descripción…");
    await user.clear(within(dialog).getByRole("textbox"));
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await vi.waitFor(() => expect(within(panel()).queryByText("Antes y después")).not.toBeInTheDocument());
    expect(patches(api)).toEqual([{ comment: "Antes y después" }, { comment: "" }]);
  });

  it("shows HTML as text, no images, and only links to other sites", async () => {
    const { user } = setup([
      "<b id='x'>negrita</b> <script>alert(1)</script>",
      "![foto](https://example.com/a.png)",
      "[web](https://example.com) [mala](javascript:alert(1)) [local](/m/code)",
    ].join("\n\n"));
    await screen.findByRole("grid");
    await user.click(within(panel()).getByRole("button", { name: /^Descripción de/ }));
    const link = await within(panel()).findByRole("link", { name: "web" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(panel()).getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(panel().querySelector("img, script, #x")).toBeNull();
    expect(within(panel()).getByText("foto")).toBeInTheDocument();
    for (const name of ["mala", "local"]) {
      expect(within(panel()).getByText(name)).toBeInTheDocument();
      expect(within(panel()).queryByRole("link", { name })).not.toBeInTheDocument();
    }
  });
});
