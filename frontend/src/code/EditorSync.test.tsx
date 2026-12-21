import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EditorBackup, RecoverableProject } from "../api/types";
import i18n from "../i18n";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useCodeWorkspace, type OpenScript } from "./store";

const SCRIPT: OpenScript = {
  id: "sc_1", name: "limpieza.py", path: "scripts/limpieza.py", language: "pandas", code: "x = 2\n", saved: "x = 1\n",
};
const RECOVERED: OpenScript = { ...SCRIPT, id: "sc_9", name: "informe.py", path: "scripts/informe.py" };
const VENTAS = "C:\\Docs\\Databroom\\Ventas";
const COPY: RecoverableProject & { editor: EditorBackup } = {
  path: VENTAS, name: "Ventas", temporary: false, saved_at: "2026-12-20T10:00:00Z", outdated: false, readable: true,
  datasets: [], bytes: null, editor: { scripts: [RECOVERED] },
};

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useCodeWorkspace.setState({ scripts: [], functions: [], drafts: {}, active: "generated", at: {}, codeSource: null });
});

afterEach(() => vi.unstubAllGlobals());

function setup(path = "/") {
  const project = makeProjectWithDataset("Otro", []);
  project.session = "first";
  const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") }, recoverable: [COPY] });
  const user = userEvent.setup();
  renderAt(path);
  const editorCalls = () => api.calls.filter((call) => call.url === "/api/project/editor");
  return { api, user, editorCalls };
}

describe("the editor's unsaved text", () => {
  it("is sent for the recovery copy of the open project once it settles", async () => {
    const { editorCalls } = setup();
    await screen.findByRole("region", { name: "Cambios sin guardar" });
    act(() => useCodeWorkspace.getState().openScript(SCRIPT));
    await vi.waitFor(() => expect(editorCalls()).toHaveLength(1), { timeout: 3000 });
    expect(editorCalls()[0]).toMatchObject({
      method: "PUT", body: { session: "first", scripts: [SCRIPT], functions: [], drafts: {} },
    });
    // nothing new: nothing sent
    act(() => useCodeWorkspace.getState().activate("generated"));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(editorCalls()).toHaveLength(1);
  });

  it("is asked about when another project opens, and the text recovered with that one opens", async () => {
    const { user, editorCalls } = setup();
    act(() => useCodeWorkspace.getState().openScript(SCRIPT));
    await user.click(within(await screen.findByRole("region", { name: "Cambios sin guardar" }))
      .getByRole("button", { name: "Recuperar «Ventas»" }));
    const dialog = await screen.findByRole("dialog", { name: "Cambios sin guardar" });
    expect(dialog).toHaveTextContent("El script limpieza.py tiene texto sin guardar en el editor.");
    expect(dialog).not.toHaveTextContent("«Otro» tiene cambios sin guardar"); // the project itself has none
    expect(within(dialog).queryByRole("button", { name: "Guardar y continuar" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Descartar cambios" }));
    await screen.findByRole("dialog", { name: "Elige un módulo" });
    await vi.waitFor(() => expect(useCodeWorkspace.getState().scripts).toEqual([RECOVERED]));
    expect(useCodeWorkspace.getState().active).toBe("generated");
    // the recovered text is the new project's already: it is not sent back
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(editorCalls().filter((call) => (call.body as { session: string }).session !== "first")).toEqual([]);
  });

  it("does not ask when the scripts have nothing unsaved, and closes them", async () => {
    const { user } = setup();
    act(() => useCodeWorkspace.getState().openScript({ ...SCRIPT, code: SCRIPT.saved }));
    await user.click(within(await screen.findByRole("region", { name: "Cambios sin guardar" }))
      .getByRole("button", { name: "Recuperar «Ventas»" }));
    await screen.findByRole("dialog", { name: "Elige un módulo" });
    expect(screen.queryByRole("dialog", { name: "Cambios sin guardar" })).not.toBeInTheDocument();
    await vi.waitFor(() => expect(useCodeWorkspace.getState().scripts.map((item) => item.id)).toEqual(["sc_9"]));
  });
});
