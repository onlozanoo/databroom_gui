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

describe("AppShell", () => {
  it("sends the user to Home when no project is open", async () => {
    installFakeApi();
    renderAt("/m/data-cleaning");
    expect(await screen.findByRole("heading", { name: "Proyectos" })).toBeInTheDocument();
  });

  it("renders the fixed layout for the open project", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    renderAt("/m/data-cleaning");
    expect(await screen.findByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Espacio de trabajo" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Barra de estado" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Data Cleaning" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: /Ventas/ })).toBeInTheDocument();
    for (const name of ["Datasets", "Pipelines", "Scripts", "Snapshots", "Pasos"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("shows the Core version and the operations served by the backend", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    renderAt("/m/data-cleaning");
    expect(await screen.findByText("Core 0.6.0")).toBeInTheDocument();
    expect(await screen.findByText("Conectado")).toBeInTheDocument();
    const selection = await screen.findByRole("region", { name: "Selección" });
    expect(within(selection).getByText("drop_columns")).toBeInTheDocument();
    expect(screen.getByText("2 operaciones")).toBeInTheDocument();
  });

  it("renames the project, flags it unsaved and saves with Ctrl+S", async () => {
    const api = installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    expect(await screen.findByRole("button", { name: "Guardar" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Ventas/ }));
    const input = await screen.findByLabelText("Nombre del proyecto");
    await user.clear(input);
    await user.type(input, "Ventas Q1{Enter}");
    expect(await screen.findByText("Sin guardar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled();

    await user.keyboard("{Control>}s{/Control}");
    await vi.waitFor(() => expect(screen.queryByText("Sin guardar")).not.toBeInTheDocument());
    expect(api.calls.some((call) => call.method === "POST" && call.url === "/api/project/save")).toBe(true);
  });

  it("explains an unknown module inside the shell", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    renderAt("/m/unknown");
    expect(await screen.findByRole("alert")).toHaveTextContent("unknown");
  });

  it("switches language and theme from the settings menu", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await screen.findByRole("button", { name: "Ajustes" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Oscuro" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "English" }));
    expect(await screen.findByRole("heading", { name: "Available operations" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("databroom.lang")).toBe("en");
  });
});
