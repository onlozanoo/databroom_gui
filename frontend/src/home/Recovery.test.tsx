import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RecentProject, RecoverableProject } from "../api/types";
import i18n from "../i18n";
import { useCleaningTab } from "../modules/data-cleaning/ModuleTabs";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makePreview, makeProject, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";

const VENTAS = "C:\\Docs\\Databroom\\Ventas";
const RECENT: RecentProject = {
  path: VENTAS, name: "Ventas", datasets: 1, last_opened: "2026-12-20T09:00:00Z", available: true,
};
const COPY: RecoverableProject = {
  path: VENTAS, name: "Ventas", temporary: false, saved_at: "2026-12-20T10:00:00Z", outdated: false, readable: true,
  datasets: ["pedidos", "clientes"], bytes: null,
};
const SESSION: RecoverableProject = {
  ...COPY, path: "C:\\sessions\\databroom-session-1", name: "Quick session", temporary: true, datasets: ["notas"],
  bytes: 2_621_440,
};

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
  useCleaningTab.setState({ project: null, tab: "data" });
});

afterEach(() => vi.unstubAllGlobals());

const setup = (state: Parameters<typeof installFakeApi>[0], at = "/") => {
  const api = installFakeApi(state);
  const user = userEvent.setup();
  renderAt(at);
  const sent = (url: string) => api.calls.filter((call) => call.url === url && call.method === "POST").map((c) => c.body);
  return { api, user, sent };
};
const section = () => screen.findByRole("region", { name: "Cambios sin guardar" });

describe("Changes left unsaved", () => {
  it("lists them in Home and opens nothing on its own", async () => {
    const { sent } = setup({ recent: [RECENT], recoverable: [COPY, SESSION] });
    const [project, session] = within(await section()).getAllByRole("listitem");
    expect(project).toHaveTextContent("Ventas");
    expect(project).toHaveTextContent("Datasets: pedidos, clientes");
    expect(project).toHaveTextContent(VENTAS);
    expect(project).not.toHaveTextContent("en disco");
    expect(session).toHaveTextContent("Sesión rápida");
    expect(session).toHaveTextContent("2,5 MB en disco");
    expect(session).not.toHaveTextContent(SESSION.path);
    expect(sent("/api/projects/open")).toEqual([]);
  });

  it("says nothing when there are none", async () => {
    setup({ recent: [RECENT] });
    expect(await screen.findByRole("region", { name: "Último proyecto" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cambios sin guardar" })).not.toBeInTheDocument();
  });

  it("recovers them, still unsaved, and then asks for the module", async () => {
    const { user, sent } = setup({ recent: [RECENT], recoverable: [COPY] });
    await user.click(within(await section()).getByRole("button", { name: "Recuperar «Ventas»" }));
    expect(await screen.findByRole("dialog", { name: "Elige un módulo" })).toBeInTheDocument();
    expect(sent("/api/projects/open")).toEqual([{ path: VENTAS, discard: false, recover: true }]);
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("region", { name: "Proyecto abierto" })).toHaveTextContent("Sin guardar");
    await vi.waitFor(() =>
      expect(screen.queryByRole("region", { name: "Cambios sin guardar" })).not.toBeInTheDocument(),
    );
  });

  it("asks about the open project's own changes first", async () => {
    const { user, sent } = setup({ project: makeProject("Otro", { dirty: true }), recoverable: [COPY] });
    await user.click(within(await section()).getByRole("button", { name: "Recuperar «Ventas»" }));
    const dialog = await screen.findByRole("dialog", { name: "Cambios sin guardar" });
    expect(dialog).toHaveTextContent("«Otro» tiene cambios sin guardar");
    expect(sent("/api/projects/open")).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Descartar cambios" }));
    await vi.waitFor(() =>
      expect(sent("/api/projects/open")).toEqual([{ path: VENTAS, discard: true, recover: true }]),
    );
  });

  it("confirms before discarding", async () => {
    const { user, sent } = setup({ recoverable: [COPY, SESSION] });
    const discard = within(await section()).getByRole("button", { name: "Descartar los cambios de «Sesión rápida»" });
    await user.click(discard);
    let dialog = await screen.findByRole("dialog", { name: "Descartar cambios sin guardar" });
    expect(dialog).toHaveTextContent("Tus archivos originales no cambian");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(sent("/api/projects/recovery/discard")).toEqual([]);

    await user.click(discard);
    dialog = await screen.findByRole("dialog", { name: "Descartar cambios sin guardar" });
    await user.click(within(dialog).getByRole("button", { name: "Descartar" }));
    await vi.waitFor(async () => expect(within(await section()).getAllByRole("listitem")).toHaveLength(1));
    expect(sent("/api/projects/recovery/discard")).toEqual([{ path: SESSION.path }]);
  });

  it("only lets a damaged copy be discarded and says when the project is newer", async () => {
    setup({ recoverable: [{ ...COPY, readable: false, saved_at: null }, { ...COPY, path: "C:\\B", name: "B", outdated: true }] });
    const region = await section();
    expect(within(region).getByRole("button", { name: "Recuperar «Ventas»" })).toBeDisabled();
    expect(within(region).getByRole("button", { name: "Descartar los cambios de «Ventas»" })).toBeEnabled();
    expect(region).toHaveTextContent("La copia está dañada");
    expect(within(region).getByRole("button", { name: "Recuperar «B»" })).toBeEnabled();
    expect(region).toHaveTextContent("El proyecto se guardó después desde otro sitio");
  });
});

describe("Opening a project with changes left unsaved", () => {
  it.each([
    ["Recuperar cambios", true],
    ["Abrir sin esos cambios", false],
  ])("asks, and «%s» opens it", async (button, recover) => {
    const { user, sent } = setup({ recent: [RECENT], recoverable: [COPY] });
    await user.click(await screen.findByRole("button", { name: "Ventas" }));
    const dialog = await screen.findByRole("dialog", { name: "Hay cambios sin guardar" });
    expect(dialog).toHaveTextContent("«Ventas» tiene cambios que no se guardaron");
    await user.click(within(dialog).getByRole("button", { name: button }));
    expect(await screen.findByRole("dialog", { name: "Elige un módulo" })).toBeInTheDocument();
    expect(sent("/api/projects/open").at(-1)).toEqual({ path: VENTAS, discard: false, recover });
  });

  it("can be cancelled, leaving everything as it was", async () => {
    const { user, sent } = setup({ recent: [RECENT], recoverable: [COPY] });
    await user.click(await screen.findByRole("button", { name: "Ventas" }));
    const dialog = await screen.findByRole("dialog", { name: "Hay cambios sin guardar" });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(sent("/api/projects/open")).toHaveLength(1);
    expect(await section()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks too when it is chosen in the folder browser", async () => {
    const { user, api } = setup({});
    await user.click(await screen.findByRole("button", { name: "Abrir" }));
    const browser = await screen.findByRole("dialog", { name: "Abrir proyecto" });
    await user.click(await within(browser).findByRole("button", { name: /Ventas/ }));
    api.recoverable = [COPY];
    await user.click(within(browser).getByRole("button", { name: "Abrir" }));
    expect(await screen.findByRole("dialog", { name: "Hay cambios sin guardar" })).toBeInTheDocument();
  });
});

describe("Continuing where the user was", () => {
  it("offers the last project when nothing is open", async () => {
    const { user, sent } = setup({ recent: [RECENT, { ...RECENT, path: "C:\\B", name: "B" }] });
    const last = await screen.findByRole("region", { name: "Último proyecto" });
    expect(last).toHaveTextContent("Ventas");
    await user.click(within(last).getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("dialog", { name: "Elige un módulo" })).toBeInTheDocument();
    expect(sent("/api/projects/open")).toEqual([{ path: VENTAS, discard: false }]);
  });

  it.each([
    ["it has changes to recover", { recent: [RECENT], recoverable: [COPY] }],
    ["its folder is gone", { recent: [{ ...RECENT, available: false }] }],
    ["another project is open", { recent: [RECENT], project: makeProject("Otro") }],
  ])("does not when %s", async (_, state) => {
    setup(state);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(screen.queryByRole("region", { name: /Cambios sin guardar|Proyecto abierto/ }) ?? screen.getByText("No disponible"))
        .toBeInTheDocument(),
    );
    expect(screen.queryByRole("region", { name: "Último proyecto" })).not.toBeInTheDocument();
  });

  it("opens the view the project was left in, and remembers the one chosen", async () => {
    const project = makeProjectWithDataset("Ventas", []);
    project.manifest.ui.active_view = "schema";
    const { user, sent } = setup(
      { project, previews: { ds_1: makePreview("ds_1", ["order_id", "amount"]) } }, "/m/data-cleaning",
    );
    expect(await screen.findByRole("tab", { name: "Esquema" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "Datos" }));
    expect(screen.getByRole("tab", { name: "Datos" })).toHaveAttribute("aria-selected", "true");
    await vi.waitFor(() =>
      expect(sent("/api/project/active-module")).toEqual([{ module_id: "data-cleaning", view: "data" }]),
    );
  });
});

describe("The recovery copy in the top bar", () => {
  it.each([
    [null, "Copia de recuperación guardada", false],
    ["failed" as const, "No se pudo escribir la copia de recuperación", true],
    ["in_use" as const, "abierto en otra ventana", true],
  ])("with problem %s", async (problem, hint, visible) => {
    setup({ project: makeProject("Ventas", { dirty: true, autosave: { saved_at: "2026-12-20T10:00:00Z", problem } }) }, "/m/data-cleaning");
    const status = await screen.findByTitle(new RegExp(hint));
    expect(screen.getByRole("banner")).toContainElement(status);
    expect(status).toHaveTextContent("Sin guardar");
    expect(status.textContent?.includes("sin copia de recuperación")).toBe(visible);
  });
});
