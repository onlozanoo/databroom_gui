import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { openModule } from "../test/openModule";
import { renderAt } from "../test/render";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  installFakeApi({ project: makeProject("Ventas") });
});

afterEach(() => vi.unstubAllGlobals());

const DESCRIPTIONS = {
  cleaning: /^Data CleaningLimpieza y transformación de datasets/,
  code: /^CódigoCódigo reproducible de cada dataset/,
};

describe("ModuleMenu", () => {
  it("shows the module in use and hides the others until it is opened", async () => {
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const button = await screen.findByRole("button", { name: "Módulo: Data Cleaning" });
    expect(button).toHaveTextContent(/^Data Cleaning$/);
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    await user.click(button);
    expect((await screen.findAllByRole("menuitem")).map((item) => item.getAttribute("aria-current"))).toEqual(["page", null, null]);
  });

  it("describes the module under the pointer", async () => {
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await user.click(await screen.findByRole("button", { name: /^Módulo/ }));
    const description = await screen.findByTestId("module-description");
    expect(description).toHaveTextContent(DESCRIPTIONS.cleaning); // the one in use, at first
    const code = screen.getByRole("menuitem", { name: "Código" });
    expect(code).toHaveAccessibleDescription(/^Código reproducible de cada dataset/);
    await user.hover(code);
    expect(description).toHaveTextContent(DESCRIPTIONS.code);
    await user.unhover(code);
    await waitFor(() => expect(description).toHaveTextContent(DESCRIPTIONS.cleaning));
  });

  it("changes the module, with the pointer and with the keyboard", async () => {
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    await openModule(user, "Código");
    const button = await screen.findByRole("button", { name: "Módulo: Código" });
    await waitFor(() => expect(button).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Data Cleaning" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("module-description")).toHaveTextContent(DESCRIPTIONS.code);
    await user.keyboard("{ArrowUp}{Enter}");
    expect(await screen.findByRole("button", { name: "Módulo: Data Cleaning" })).toBeInTheDocument();
  });

  it("offers the modules when the one in the address does not exist", async () => {
    renderAt("/m/unknown");
    expect(await screen.findByRole("button", { name: "Módulos" })).toBeInTheDocument();
  });
});
