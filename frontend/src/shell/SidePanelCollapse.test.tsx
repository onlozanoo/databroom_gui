import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi, makeProjectWithDataset } from "../test/fakeApi";
import "../test/flow";
import { renderAt } from "../test/render";
import { SIDE_PANEL_COLLAPSED_KEY, useSidePanel } from "./panelWidth";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useSidePanel.setState({ collapsed: {} });
  installFakeApi({ project: makeProjectWithDataset("Ventas") });
});

afterEach(() => vi.unstubAllGlobals());

const panel = () => screen.findByRole("complementary", { name: "Workspace" });
const datasets = () => screen.queryByRole("list", { name: "Datasets" });

describe("the workspace panel in a module that wants the room", () => {
  it("starts collapsed, opens and closes, and remembers the choice", async () => {
    const user = userEvent.setup();
    renderAt("/m/pipeline-builder");
    await panel();
    expect(datasets()).not.toBeInTheDocument();
    expect(screen.queryByRole("separator", { name: "Width of the workspace" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show the workspace panel" }));
    expect(datasets()).toBeInTheDocument();
    expect(screen.getByRole("separator", { name: "Width of the workspace" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide the workspace panel" })).toHaveFocus();
    expect(JSON.parse(localStorage.getItem(SIDE_PANEL_COLLAPSED_KEY)!)).toEqual({ "pipeline-builder": false });

    await user.click(screen.getByRole("button", { name: "Hide the workspace panel" }));
    expect(datasets()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the workspace panel" })).toHaveFocus();
  });

  it("leaves the other modules as they were", async () => {
    renderAt("/m/data-cleaning");
    await panel();
    expect(datasets()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /workspace panel/ })).not.toBeInTheDocument();
  });
});
