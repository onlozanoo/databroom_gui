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

  it("creates a project in the default folder and enters Data Cleaning", async () => {
    const api = installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Nuevo proyecto" }));
    const dialog = await screen.findByRole("dialog", { name: "Nuevo proyecto" });
    expect(await within(dialog).findByText("C:\\Docs\\Databroom")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Nombre del proyecto"), "Ventas 2026");
    expect(within(dialog).getByText("C:\\Docs\\Databroom\\Ventas 2026")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Crear proyecto" }));

    expect(await screen.findByRole("heading", { name: "Operaciones disponibles" })).toBeInTheDocument();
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
    expect(await screen.findByRole("button", { name: /Ventas/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Operaciones disponibles" })).toBeInTheDocument();
  });

  it("starts a quick session that must be saved as a project", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("button", { name: "Sesión rápida" }));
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
