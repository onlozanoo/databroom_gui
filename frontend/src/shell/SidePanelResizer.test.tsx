import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProject } from "../test/fakeApi";
import { renderAt } from "../test/render";
import { useScale } from "../theme/scale";
import { DEFAULT_PANEL_WIDTH, SIDE_PANEL_STORAGE_KEY, useSidePanel } from "./panelWidth";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useSidePanel.setState({ width: DEFAULT_PANEL_WIDTH });
  installFakeApi({ project: makeProject("Ventas") });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useScale.setState({ preference: "auto", scale: 1 });
});

const edge = () => screen.findByRole("separator", { name: "Ancho del espacio de trabajo" });
const shellWidth = (separator: HTMLElement) => separator.parentElement!.style.getPropertyValue("--sidepanel-width");

describe("SidePanelResizer", () => {
  it("changes the width while it is dragged and keeps it when it is released", async () => {
    vi.stubGlobal("innerWidth", 1920);
    renderAt("/m/data-cleaning");
    const separator = await edge();
    expect(shellWidth(separator)).toBe("15rem");
    expect(separator).toHaveAttribute("aria-controls", screen.getByRole("complementary", { name: "Espacio de trabajo" }).id);

    fireEvent.pointerDown(separator, { button: 0, clientX: 240 });
    fireEvent.pointerMove(separator, { clientX: 400 });
    expect(shellWidth(separator)).toBe("25rem");
    expect(localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBeNull(); // not yet
    fireEvent.pointerMove(separator, { clientX: 2000 });
    expect(shellWidth(separator)).toBe("35rem"); // no wider than 560 px
    fireEvent.pointerMove(separator, { clientX: 340 });
    fireEvent.pointerUp(separator);
    expect(localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe("340");
    expect(separator).toHaveAttribute("aria-valuenow", "340");
    fireEvent.pointerMove(separator, { clientX: 500 }); // released: it does not follow the pointer any more
    expect(shellWidth(separator)).toBe("21.25rem");

    fireEvent.doubleClick(separator);
    expect(shellWidth(separator)).toBe("15rem");
  });

  it("follows the pointer at a smaller size of the interface", async () => {
    vi.stubGlobal("innerWidth", 1280);
    useScale.setState({ preference: "80", scale: 0.8 });
    renderAt("/m/data-cleaning");
    const separator = await edge();
    fireEvent.pointerDown(separator, { button: 0, clientX: 192 }); // 240 px at 80 %
    fireEvent.pointerMove(separator, { clientX: 272 });
    fireEvent.pointerUp(separator);
    expect(useSidePanel.getState().width).toBe(340); // 80 px more on the screen
  });

  it("works with the keyboard, within its limits", async () => {
    vi.stubGlobal("innerWidth", 1000);
    const user = userEvent.setup();
    renderAt("/m/data-cleaning");
    const separator = await edge();
    separator.focus();
    await user.keyboard("{ArrowRight}");
    expect(separator).toHaveAttribute("aria-valuetext", "256 px");
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(separator).toHaveAttribute("aria-valuenow", "224");
    await user.keyboard("{End}{ArrowRight}");
    expect(separator).toHaveAttribute("aria-valuenow", "450"); // 45 % of the window
    expect(separator).toHaveAttribute("aria-valuemax", "450");
    await user.keyboard("{Home}{ArrowLeft}");
    expect(separator).toHaveAttribute("aria-valuenow", "200");
  });
});
