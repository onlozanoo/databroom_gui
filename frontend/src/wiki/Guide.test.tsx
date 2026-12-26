import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { MODULES } from "../modules/registry";
import { useProjectDialogs } from "../projects/actions";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useTheme } from "../theme/theme";
import { INDEX, orderOf, placeOf, readPages, wikiOf } from "./pages";
import { HelpLink } from "./HelpLink";
import { DEFAULT_GUIDE_WIDTH, GUIDE_STORAGE_KEY, MAX_GUIDE_WIDTH, MIN_GUIDE_WIDTH, useGuide } from "./store";

/** Any module with a guide does: the tests read its pages, and say nothing of what is in them. */
const module = MODULES.find((item) => wikiOf(item.id))!;
const without = MODULES.find((item) => !wikiOf(item.id));
const wiki = wikiOf(module.id)!;
const start = wiki.start;
const [example] = Object.values(wiki.examples);

/** A project that has the example. */
const withExample = (name = "Ejemplo") => {
  const project = makeProject(name);
  Object.assign(project.manifest, { [example.section]: [{ id: example.id, name: "Hecho" }] });
  return project;
};

// they load with the first guide that is opened, which on a busy computer is longer than a test waits
beforeAll(() => Promise.all([import("./GuidePanel"), import("./GuidePage"), import("./WikiText")]));

let title: string;
beforeEach(async () => {
  await i18n.changeLanguage("es");
  title = i18n.t("guide.of", { module: i18n.t(module.titleKey) });
  useProjectDialogs.setState({ dialog: null, error: null });
  useGuide.setState({ width: DEFAULT_GUIDE_WIDTH, open: {}, pages: {}, anchor: undefined, visit: 0 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useTheme.setState({ preference: "system" });
});

const button = () => screen.findByRole("button", { name: "Guía" });
const panel = () => screen.findByRole("region", { name: title });
const kept = () => JSON.parse(localStorage.getItem(GUIDE_STORAGE_KEY)!);
const article = async (id: string) => {
  const page = (await readPages(module.id, "es"))[id];
  return within(await screen.findByRole("article", { name: page.title })).findByRole("heading", { level: 1, name: page.title });
};

describe("the guide beside a module", () => {
  it("opens from the top bar on its index, and closes with its button, the cross or Escape", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt(`/m/${module.id}`);
    expect(await button()).toHaveAttribute("aria-expanded", "false");
    await user.click(await button());
    expect(await article(INDEX)).toBeInTheDocument();
    expect(await button()).toHaveAttribute("aria-controls", (await panel()).id);
    expect(kept().open).toEqual({ [module.id]: true });

    const closing = [
      () => user.keyboard("{Escape}"), // the page has the focus when it is opened
      async () => user.click(within(await panel()).getByRole("button", { name: "Cerrar la guía" })),
      async () => user.click(await button()),
    ];
    for (const close of closing) {
      if (!screen.queryByRole("region", { name: title })) await user.click(await button());
      await article(INDEX);
      await waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label"));
      await close();
      await waitFor(() => expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument());
      expect(await button()).toHaveFocus();
    }
  });

  it("is where it was when the module is opened again, without taking the focus", async () => {
    useGuide.setState({ open: { [module.id]: true }, pages: { [module.id]: start } });
    installFakeApi({ project: makeProject("Ventas") });
    renderAt(`/m/${module.id}`);
    expect(await article(start)).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it.skipIf(!without)("is not in a module without one", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    renderAt(`/m/${without!.id}`);
    await screen.findByRole("banner");
    expect(screen.queryByRole("button", { name: "Guía" })).not.toBeInTheDocument();
  });

  it("goes from a page to another with the contents, the links of the text and the ones at the end", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt(`/m/${module.id}`);
    await user.click(await button());
    await article(INDEX);
    const pages = await readPages(module.id, "es");
    const order = orderOf(wiki);

    await user.click(within(await panel()).getByRole("button", { name: "Índice" }));
    const contents = within(await panel()).getByRole("navigation", { name: "Índice" });
    expect(within(contents).getAllByRole("link").map((link) => link.textContent)).toEqual(order.map((id) => pages[id].title));
    expect(within(contents).getByRole("link", { current: "page" })).toHaveTextContent(pages[INDEX].title);
    await user.click(within(contents).getByRole("link", { name: pages[start].title }));
    expect(await article(start)).toBeInTheDocument();
    expect(kept().pages).toEqual({ [module.id]: start });

    const beside = within(await panel()).getByRole("navigation", { name: "Otras páginas de la guía" });
    await user.click(within(beside).getByRole("link", { name: new RegExp(`^Anterior: ?${pages[INDEX].title}$`) }));
    const link = (await article(INDEX)).closest("article")!.querySelector<HTMLAnchorElement>(`a[href="/guide/${module.id}/${start}"]`)!;
    await user.click(link); // of the text
    expect(await article(start)).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument(); // still in the module

    // with Ctrl it is the browser's: the page on its own, in another tab
    const again = within(await panel()).getAllByRole("link", { name: new RegExp(pages[INDEX].title) })[0];
    fireEvent.click(again, { ctrlKey: true });
    expect(await article(start)).toBeInTheDocument();
    expect(within(await panel()).getByRole("link", { name: "Abrir en otra pestaña" })).toHaveAttribute("href", `/guide/${module.id}/${start}`);
  });

  it("is in the language and with the pictures of the theme in use", async () => {
    useTheme.setState({ preference: "dark" });
    useGuide.setState({ open: { [module.id]: true }, pages: { [module.id]: start } });
    installFakeApi({ project: makeProject("Ventas") });
    renderAt(`/m/${module.id}`);
    await article(start);
    const sources = () => screen.getAllByRole("img").map((image) => image.getAttribute("src")!).filter((source) => source.includes("/wiki/"));
    expect(sources().length).toBeGreaterThan(0);
    for (const source of sources()) expect(source).toMatch(/\/es\/[\w-]+-dark\.webp/);
    useTheme.setState({ preference: "light" });
    await waitFor(() => sources().forEach((source) => expect(source).toMatch(/\/es\/[\w-]+-light\.webp/)));
    await i18n.changeLanguage("en");
    const page = (await readPages(module.id, "en"))[start];
    expect(await screen.findByRole("article", { name: page.title })).toBeInTheDocument();
    sources().forEach((source) => expect(source).toMatch(/\/en\/[\w-]+-light\.webp/));
  });

  it("finds what is looked for, and is still looking when the contents are opened again", async () => {
    useGuide.setState({ open: { [module.id]: true } });
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt(`/m/${module.id}`);
    await article(INDEX);
    const contents = async () => within(await panel()).getByRole("button", { name: "Índice" });
    const box = async () => within(await panel()).findByRole("searchbox", { name: "Buscar en la guía" });
    await user.click(await contents());
    await user.type(await box(), "zzzz");
    expect(within(await panel()).getByRole("status")).toHaveTextContent("No está en la guía. Prueba con otra palabra.");
    await user.keyboard("{Escape}"); // empties the box: the guide is still there
    expect(await box()).toHaveValue("");
    expect(within(await panel()).queryByRole("status")).not.toBeInTheDocument();

    const [, part, heading] = /<a id="([\w-]+)"><\/a>\s+## (.+)/.exec((await readPages(module.id, "es"))[start].text)!;
    await user.type(await box(), heading.toUpperCase());
    const found = within(await panel()).getAllByRole("link").find((link) => link.getAttribute("href") === `/guide/${module.id}/${start}#${part}`)!;
    expect(within(await panel()).getByRole("status")).toHaveTextContent(/^\d+ apartados?$/);
    await user.click(found);
    await article(start);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: heading })));
    await user.click(await contents());
    expect(await box()).toHaveValue(heading.toUpperCase());
  });

  it("is as wide as it is made, with the pointer or the keyboard", async () => {
    useGuide.setState({ open: { [module.id]: true } });
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    renderAt(`/m/${module.id}`);
    const edge = await screen.findByRole("separator", { name: "Ancho de la guía" });
    const width = async () => (await panel()).style.width;
    expect(await width()).toBe(`${DEFAULT_GUIDE_WIDTH / 16}rem`);
    fireEvent.pointerDown(edge, { button: 0, clientX: 380 });
    fireEvent.pointerMove(edge, { clientX: 440 });
    fireEvent.pointerUp(edge);
    fireEvent.pointerMove(edge, { clientX: 700 });
    expect(await width()).toBe(`${(DEFAULT_GUIDE_WIDTH + 60) / 16}rem`);
    edge.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowLeft}");
    expect(edge).toHaveAttribute("aria-valuenow", String(DEFAULT_GUIDE_WIDTH + 76));
    await user.keyboard("{End}{ArrowRight}");
    expect(kept().width).toBe(MAX_GUIDE_WIDTH);
    await user.keyboard("{Home}{ArrowLeft}");
    expect(kept().width).toBe(MIN_GUIDE_WIDTH);
    fireEvent.doubleClick(edge);
    expect(kept().width).toBe(DEFAULT_GUIDE_WIDTH);
  });
});

describe("the «?» beside something", () => {
  const [topic, href] = Object.entries(wiki.topics!).find(([, place]) => place.includes("#"))!;
  const place = placeOf(href, INDEX)!;
  const at = (path: string, apart?: boolean) => {
    renderAt(path);
    return render(<MemoryRouter initialEntries={[path]}><HelpLink topic={topic} about="eso" apart={apart} /></MemoryRouter>);
  };

  it("opens the guide where that is explained, also over its contents", async () => {
    useGuide.setState({ open: { [module.id]: true } });
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    at(`/m/${module.id}`);
    await article(INDEX);
    const link = screen.getByRole("link", { name: "Ayuda sobre eso" });
    for (const again of [false, true]) {
      if (again) await user.click(within(await panel()).getByRole("button", { name: "Índice" }));
      await user.click(link);
      await article(place.page);
      await waitFor(() => expect(document.activeElement).toHaveAttribute("id", place.anchor));
    }
    expect(kept().pages).toEqual({ [module.id]: place.page });
  });

  it("is another tab from a dialog, and nothing in a module without a guide", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const { unmount } = at(`/m/${module.id}`, true);
    const link = screen.getByRole("link", { name: "Ayuda sobre eso (en otra pestaña)" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("href", `/guide/${module.id}/${place.page}#${place.anchor}`);
    unmount();
    render(<MemoryRouter initialEntries={["/m/unknown"]}><HelpLink topic={topic} about="eso" /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: /Ayuda sobre eso/ })).not.toBeInTheDocument();
  });
});

describe("the examples of a guide", () => {
  const openProject = () => within(screen.getByRole("article")).getAllByRole("button", { name: "Abrir el proyecto de ejemplo" })[0];
  const showStart = async () => {
    useGuide.setState({ open: { [module.id]: true }, pages: { [module.id]: start } });
    renderAt(`/m/${module.id}`);
    await article(start);
  };

  it("open a project of their own, with the page still beside", async () => {
    const api = installFakeApi({ project: makeProject("Ventas"), example: withExample() });
    const user = userEvent.setup();
    await showStart();
    await user.click(openProject());
    expect(await screen.findByRole("button", { name: /^Ejemplo/ })).toBeInTheDocument(); // the project's name
    const [asked] = api.calls.filter((call) => call.url === "/api/projects/example");
    expect(asked.body).toMatchObject({ module: module.id, language: "es", discard: false });
    expect(await article(start)).toBeInTheDocument();
    // now it is there: the project is not made again, and its example is a click away
    expect(await screen.findByText("Ya tienes abierto el proyecto de ejemplo.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Abrir «Hecho»" }));
    expect(api.calls.filter((call) => call.url === "/api/projects/example")).toHaveLength(1);
  });

  it("ask first about what is not saved", async () => {
    const api = installFakeApi({ project: makeProject("Ventas", { dirty: true }), example: withExample() });
    const user = userEvent.setup();
    await showStart();
    await user.click(openProject());
    const dialog = await screen.findByRole("dialog");
    expect(api.calls.some((call) => call.url === "/api/projects/example")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: i18n.t("dialogs.discard") }));
    expect(await screen.findByText("Ya tienes abierto el proyecto de ejemplo.")).toBeInTheDocument();
    expect(api.calls.find((call) => call.url === "/api/projects/example")!.body).toMatchObject({ discard: true });
  });

  it("say why one cannot be opened", async () => {
    installFakeApi({ project: makeProject("Ventas") });
    const user = userEvent.setup();
    await showStart();
    await user.click(openProject());
    expect(await within(screen.getByRole("article")).findByRole("alert")).toHaveTextContent(i18n.t("errors.example_not_found"));
  });
});

describe("the guides on their own", () => {
  it("are listed, and read without a project", async () => {
    installFakeApi();
    const user = userEvent.setup();
    renderAt("/");
    await user.click(await screen.findByRole("link", { name: "Guía" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Guía" })).toBeInTheDocument();
    const listed = screen.getAllByRole("link", { name: "Empezar desde cero" });
    expect(listed).toHaveLength(MODULES.filter((item) => wikiOf(item.id)).length);
    await user.click(listed[MODULES.filter((item) => wikiOf(item.id)).indexOf(module)]);
    expect(await article(start)).toBeInTheDocument();
    const contents = screen.getByRole("navigation", { name: "Índice" });
    const pages = await readPages(module.id, "es");
    await user.click(within(contents).getByRole("link", { name: pages[INDEX].title }));
    expect(await article(INDEX)).toBeInTheDocument();
  });

  it("go to the part that the address names", async () => {
    installFakeApi();
    const text = (await readPages(module.id, "es"))[start].text;
    const part = /<a id="([\w-]+)"><\/a>\s+## (.+)/.exec(text)!;
    renderAt(`/guide/${module.id}/${start}#${part[1]}`);
    await article(start);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: part[2] })));
  });

  it.each(["/guide/unknown", `/guide/${module.id}/unknown`])("go back to the list from %s, which there is not", async (path) => {
    installFakeApi();
    renderAt(path);
    expect(await screen.findByRole("heading", { level: 1, name: "Guía" })).toBeInTheDocument();
  });
});
