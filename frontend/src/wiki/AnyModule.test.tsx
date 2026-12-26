import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProjectWithDataset } from "../test/fakeApi";
import { renderAt } from "../test/render";
import type { Page, Wiki } from "./pages";

/** The guide of a module that works on a table, made up: a module has its guide by having its pages. */
const wiki: Wiki = {
  start: "first",
  sections: [{ title: { en: "First steps", es: "Primeros pasos" }, pages: ["first"] }],
  examples: { sales: { section: "datasets", id: "ds_sales" } },
};
const PAGES: Record<string, Page> = {
  README: { id: "README", title: "Limpiar", text: "# Limpiar\n\n[Primero](first.md)" },
  first: { id: "first", title: "Primero", text: "# Primero\n\n<!-- example -->\n\nTexto <b>suelto</b>.\n\n<!-- otra cosa -->\n\n<!-- example: sales -->" },
};
vi.mock("./pages", async (original) => ({
  ...(await original<typeof import("./pages")>()),
  wikiOf: (module: string | undefined) => (module === "data-cleaning" ? wiki : undefined),
  readPages: async () => PAGES,
}));

beforeAll(() => Promise.all([import("./GuidePanel"), import("./GuidePage"), import("./WikiText")]));
beforeEach(() => i18n.changeLanguage("es"));
afterEach(() => vi.unstubAllGlobals());

it("any module has the guide that its folder has, and its example is the table in use", async () => {
  const example = makeProjectWithDataset("Ejemplo");
  example.manifest.sources.clientes = { ...example.manifest.sources.ventas };
  example.manifest.datasets.push({ id: "ds_sales", name: "ventas_ejemplo", source: "clientes", steps: [] });
  const api = installFakeApi({ project: makeProjectWithDataset("Ventas"), example });
  const user = userEvent.setup();
  renderAt("/m/data-cleaning");
  await user.click(await screen.findByRole("button", { name: "Guía" }));
  await user.click(await screen.findByRole("link", { name: "Primero" }));
  const article = await screen.findByRole("article", { name: "Primero" });
  // of the HTML of a page, only what the rules say is shown
  await waitFor(() => expect(article).toHaveTextContent("Texto suelto."));
  expect(article.querySelector("b")).toBeNull();
  expect(article).not.toHaveTextContent("otra cosa");

  const asked = () => api.calls.filter((call) => call.url === "/api/project/active-dataset").map((call) => call.body);
  const [, second] = screen.getAllByRole("button", { name: "Abrir el proyecto de ejemplo" });
  await user.click(second);
  await waitFor(() => expect(asked()).toEqual([{ dataset_id: "ds_sales" }]));
  expect(api.calls.find((call) => call.url === "/api/projects/example")!.body).toMatchObject({ module: "data-cleaning" });
  await user.click(await screen.findByRole("button", { name: "Abrir «ventas_ejemplo»" }));
  await waitFor(() => expect(asked()).toHaveLength(2));
  expect(screen.getByRole("article", { name: "Primero" })).toBeInTheDocument();
});

it("and it is in the list of guides", async () => {
  installFakeApi();
  renderAt("/guide");
  expect(await screen.findByRole("link", { name: i18n.t("modules.dataCleaning.title") })).toHaveAttribute("href", "/guide/data-cleaning");
  expect(screen.getAllByRole("link", { name: "Empezar desde cero" })).toHaveLength(1);
});
