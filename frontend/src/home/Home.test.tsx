import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useProjectDialogs.setState({ dialog: null, error: null });
});

afterEach(() => vi.unstubAllGlobals());

/** The module picker shown after entering a project: choose ``name`` and open it. */
async function chooseModule(user: ReturnType<typeof userEvent.setup>, name: string) {
  const picker = await screen.findByRole("dialog", { name: "Elige un módulo" });
  await user.click(within(picker).getByRole("radio", { name: new RegExp(`^${name}`) }));
  await user.click(within(picker).getByRole("button", { name: "Abrir módulo" }));
}

describe("Home", () => {
  it("offers the three project actions and an empty recent list", async () => {
    installFakeApi();
    renderAt("/");
    expect(await screen.findByText("Todavía no has abierto ningún proyecto.")).toBeInTheDocument();
    for (const name of ["Nuevo proyecto", "Abrir", "Sesión rápida"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    const nav = screen.getByRole("navigation", { name: "Navegación de inicio" });
    expect(within(nav).getByRole("link", { name: "Proyectos" })).toHaveAttribute("aria-current", "page");
  });

  it("lists recent projects with datasets and marks missing ones", async () => {
    installFakeApi({
      recent: [
        { path: "C:\\P\\Ventas", name: "Ventas", datasets: 3, last_opened: "2026-12-17T10:00:00Z", available: true },
        { path: "C:\\P\\Viejo", name: "Viejo", datasets: 1, last_opened: "2026-12-01T10:00:00Z", available: false },
      ],
    });
    renderAt("/");
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(within(rows[1]).getByRole("button", { name: "Ventas" })).toBeEnabled();
    expect(within(rows[1]).getByText("3")).toBeInTheDocument();
    expect(within(rows[2]).getByRole("button", { name: "Viejo" })).toBeDisabled();
    expect(within(rows[2]).getByText("No disponible")).toBeInTheDocument();
  });

  it("creates a project in the default folder and opens the module chosen", async () => {
    const api = installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Nuevo proyecto" }));
    const dialog = await screen.findByRole("dialog", { name: "Nuevo proyecto" });
    expect(await within(dialog).findByText("C:\\Docs\\Databroom")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Nombre del proyecto"), "Ventas 2026");
    expect(within(dialog).getByText("C:\\Docs\\Databroom\\Ventas 2026")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Crear proyecto" }));

    await chooseModule(user, "Data Cleaning");
    expect(await screen.findByRole("heading", { name: "Pasos" })).toBeInTheDocument();
    expect(api.calls.find((c) => c.url === "/api/projects")?.body).toEqual({
      parent: "C:\\Docs\\Databroom", name: "Ventas 2026", discard: false,
    });
  });

  it("shows translated API errors inside the dialog", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Nuevo proyecto" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("C:\\Docs\\Databroom");
    await user.type(within(dialog).getByLabelText("Nombre del proyecto"), "a/b");
    await user.click(within(dialog).getByRole("button", { name: "Crear proyecto" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Nombre no válido");
  });

  it("opens a project chosen in the folder browser", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Abrir" }));
    const dialog = await screen.findByRole("dialog", { name: "Abrir proyecto" });
    const open = within(dialog).getByRole("button", { name: "Abrir" });
    expect(open).toBeDisabled();
    await user.click(await within(dialog).findByRole("button", { name: /Ventas/ }));
    expect(open).toBeEnabled();
    await user.click(open);
    await chooseModule(user, "Data Cleaning");
    expect(await screen.findByRole("button", { name: /Ventas/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pasos" })).toBeInTheDocument();
  });

  it("starts a quick session that must be saved as a project", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Sesión rápida" }));
    await chooseModule(user, "Data Cleaning");
    const save = await screen.findByRole("button", { name: "Guardar" });
    expect(screen.getByRole("banner")).toHaveTextContent("Sesión rápida");
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByRole("dialog", { name: "Guardar sesión como proyecto" })).toBeInTheDocument();
  });

  it("asks before leaving a project with unsaved changes", async () => {
    const api = installFakeApi({ project: makeProject("Ventas", { dirty: true }) });
    const user = userEvent.setup();
    renderAt("/");
    expect(await screen.findByText(/Sin guardar/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sesión rápida" }));
    const dialog = await screen.findByRole("dialog", { name: "Cambios sin guardar" });
    expect(dialog).toHaveTextContent("«Ventas» tiene cambios sin guardar");
    await user.click(within(dialog).getByRole("button", { name: "Descartar cambios" }));
    await vi.waitFor(() =>
      expect(api.calls.find((c) => c.url === "/api/projects/quick-session")?.body).toEqual({ discard: true }),
    );
  });
});

describe("Module picker", () => {
  it("opens after continuing with a project, with the last module preselected", async () => {
    const project = makeProject("Ventas");
    project.manifest.ui.active_module = "code";
    installFakeApi({ project });
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    const picker = await screen.findByRole("dialog", { name: "Elige un módulo" });
    expect(picker).toHaveTextContent("«Ventas»");
    expect(within(picker).getByRole("radio", { name: /^Código/ })).toBeChecked();
    expect(within(picker).getByText("Último usado")).toBeInTheDocument();

    // arrow keys move the choice, Enter opens it
    within(picker).getByRole("radio", { name: /^Código/ }).focus();
    await user.keyboard("{ArrowUp}");
    expect(within(picker).getByRole("radio", { name: /^Data Cleaning/ })).toBeChecked();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Pasos" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Elige un módulo" })).not.toBeInTheDocument();
  });

  it("stays on Home with the project loaded when closed", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Continuar" }));
    const picker = await screen.findByRole("dialog", { name: "Elige un módulo" });
    expect(within(picker).getByRole("radio", { name: /^Data Cleaning/ })).toBeChecked(); // default module
    await user.click(within(picker).getByRole("button", { name: "Quedarme en Inicio" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeInTheDocument();
  });

  it("opens a module from Home > Modules only with a project loaded", async () => {
    installFakeApi();
    const first = renderAt("/modules");
    expect(await screen.findByRole("heading", { name: "Código" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir Código" })).not.toBeInTheDocument();
    first.unmount();

    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/modules");
    await user.click(await screen.findByRole("button", { name: "Abrir Código" }));
    expect(await screen.findByRole("heading", { name: "Aún no hay datos" })).toBeInTheDocument();
  });
});
