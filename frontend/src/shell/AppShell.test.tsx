import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppRoutes } from "../app/App";
import i18n from "../i18n";

const HEALTH = { status: "ok", gui_version: "0.1.0.dev0", core_version: "0.6.0", languages: { en: "English", es: "Español" } };
const OPERATIONS = [
  { name: "drop_columns", category: "selection", category_label: "Selección", summary: "Elimina columnas.", params: [] },
  { name: "fill_nulls", category: "cleaning", category_label: "Limpieza", summary: "Rellena nulos.", params: [] },
];

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("es");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.startsWith("/api/health") ? HEALTH : url.startsWith("/api/operations") ? OPERATIONS : null;
      return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("AppShell", () => {
  it("redirects to Data Cleaning and renders the fixed layout", async () => {
    renderAt("/");
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Espacio de trabajo" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo", { name: "Barra de estado" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Data Cleaning" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Datasets", "Pipelines", "Scripts", "Snapshots", "Pasos"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("shows the Core version and the operations served by the backend", async () => {
    renderAt("/m/data-cleaning");
    expect(await screen.findByText("Core 0.6.0")).toBeInTheDocument();
    expect(await screen.findByText("Conectado")).toBeInTheDocument();
    const selection = await screen.findByRole("region", { name: "Selección" });
    expect(within(selection).getByText("drop_columns")).toBeInTheDocument();
    expect(screen.getByText("2 operaciones")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/operations?lang=es", expect.anything());
  });

  it("reports a missing backend explicitly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500, statusText: "Server Error" })));
    renderAt("/m/data-cleaning");
    expect(await screen.findByText("Sin conexión con el servidor")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar las operaciones");
  });

  it("explains an unknown module inside the shell", () => {
    renderAt("/m/unknown");
    expect(screen.getByRole("alert")).toHaveTextContent("unknown");
    expect(screen.getByRole("banner")).toBeInTheDocument();
  });

  it("switches language from the settings menu", async () => {
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "English" }));
    expect(await screen.findByRole("heading", { name: "Available operations" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("databroom.lang")).toBe("en");
  });

  it("switches theme from the settings menu", async () => {
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(screen.getByRole("button", { name: "Ajustes" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Oscuro" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
