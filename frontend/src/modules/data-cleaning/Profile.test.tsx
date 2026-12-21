import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { formatPercent, formatSize } from "../../ui/format";
import { useHistoryView } from "../../workspace/historyView";
import { useCleaningTab } from "./ModuleTabs";

const STEP = { id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} };

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useCleaningTab.setState({ tab: "data" });
  useHistoryView.setState({ view: null });
});

afterEach(() => vi.unstubAllGlobals());

const setup = (steps = [] as (typeof STEP)[]) => {
  const api = installFakeApi({
    project: makeProjectWithDataset("Ventas", steps),
    previews: { ds_1: makePreview("ds_1", ["order_id", "amount", "city"]) },
  });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  return { api, user, asked: () => api.calls.filter((call) => call.url.includes("/profile")).map((call) => call.url) };
};
const tab = (name: string) => screen.findByRole("tab", { name });

describe("Profile and Schema", () => {
  it("computes the profile only when its tab is opened and says it covers all the data", async () => {
    const { user, asked } = setup();
    expect(await screen.findByRole("columnheader", { name: /^amount/ })).toBeInTheDocument();
    expect(await tab("Datos")).toHaveAttribute("aria-selected", "true");
    expect(asked()).toEqual([]);

    await user.click(await tab("Perfil"));
    expect(await screen.findByText("Calculado con todos los datos (12.480 filas).")).toBeInTheDocument();
    expect(asked()).toEqual(["/api/datasets/ds_1/profile"]);
    expect(screen.getByRole("tabpanel", { name: "Perfil" })).toBeInTheDocument();

    // "Filas duplicadas" and the rest of the summary
    const summary = screen.getByText("Filas duplicadas").closest("dl")!;
    expect(summary).toHaveTextContent("Filas12.480");
    expect(summary).toHaveTextContent("Filas duplicadas7");
    expect(summary).toHaveTextContent("Memoria2,5 MB");
    expect(summary.textContent).toMatch(/Celdas nulas3 \(< 0,1\s%\)/); // never rounded down to 0 %

    const table = within(screen.getByRole("region", { name: "Perfil de cada columna" }));
    const number = table.getByRole("row", { name: /^order_id/ });
    expect(number).toHaveTextContent("Entero Int64");
    expect(number).toHaveTextContent("6240,5");
    expect(within(number).queryByRole("listitem")).not.toBeInTheDocument();
    const text = table.getByRole("row", { name: /^city/ });
    expect(text).toHaveTextContent("Más frecuentes:");
    expect(within(text).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Bogotá (9000)", "(texto vacío) (12)",
    ]);
  });

  it("shows the schema from the same profile, without computing it again", async () => {
    const { user, asked } = setup();
    await user.click(await tab("Perfil"));
    await screen.findByRole("region", { name: "Perfil de cada columna" });
    await user.click(await tab("Esquema"));
    const table = within(await screen.findByRole("region", { name: "Esquema de columnas" }));
    expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Columna", "Posición", "Tipo", "Nulos", "Únicos",
    ]);
    expect(table.getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["order_id", "amount", "city"]);
    expect(asked()).toHaveLength(1);
  });

  it("moves between the tabs with the keyboard", async () => {
    const { user } = setup();
    (await tab("Datos")).focus();
    await user.keyboard("{ArrowRight}");
    expect(await tab("Perfil")).toHaveFocus();
    expect(await tab("Perfil")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(await tab("Esquema")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(await tab("Datos")).toHaveFocus();
    expect(await tab("Esquema")).toHaveAttribute("tabindex", "-1");
  });

  it("profiles the earlier state being viewed and computes again after a change", async () => {
    const { api, user, asked } = setup([STEP]);
    await user.click(await tab("Perfil"));
    await screen.findByText("Calculado con todos los datos (12.480 filas).");

    const panel = within(screen.getByRole("complementary", { name: "Espacio de trabajo" }));
    await user.click(panel.getByRole("button", { name: /Origen/ }));
    expect(await screen.findByText("Calculado con todos los datos (13.480 filas).")).toBeInTheDocument();
    expect(asked().at(-1)).toBe("/api/datasets/ds_1/profile?at=0");

    await user.click(screen.getByRole("button", { name: "Volver al final" }));
    await screen.findByText("Calculado con todos los datos (12.480 filas).");
    const before = asked().length;
    await user.click(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" }));
    await vi.waitFor(() => expect(api.project?.manifest.datasets[0].steps).toEqual([]));
    await vi.waitFor(() => expect(asked()).toHaveLength(before + 1)); // the old figures are not reused
  });

  it("explains an error and lets the user retry", async () => {
    const { user } = setup();
    const real = globalThis.fetch;
    let failing = true;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      failing && input.includes("/profile")
        ? Promise.resolve(new Response(JSON.stringify({ detail: { code: "profile_failed", message: "boom", path: null } }), { status: 422 }))
        : real(input, init));
    await user.click(await tab("Esquema"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No se pudo calcular el perfil");
    expect(alert).toHaveTextContent("Falló el cálculo de las estadísticas: boom");
    failing = false;
    await user.click(within(alert).getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("region", { name: "Esquema de columnas" })).toBeInTheDocument();
  });

  it("is available in English", async () => {
    await i18n.changeLanguage("en");
    const { user } = setup();
    await user.click(await tab("Profile"));
    expect(await screen.findByText("Computed on all the data (12,480 rows).")).toBeInTheDocument();
    expect(screen.getByText("Duplicate rows")).toBeInTheDocument();
  });
});

describe("formats", () => {
  it("keeps small and almost complete percentages honest", () => {
    const plain = (value: number) => formatPercent(value, "es").replace(/\s/g, " ");
    expect([0, 0.04, 12.34, 99.97, 100].map(plain)).toEqual(["0 %", "< 0,1 %", "12,3 %", "> 99,9 %", "100 %"]);
    expect(formatPercent(12.34, "en")).toBe("12.3%");
  });

  it("writes sizes in the app's language", () => {
    expect(formatSize(512, "es")).toBe("512 B");
    expect(formatSize(1536, "es")).toBe("1,5 KB");
  });
});
