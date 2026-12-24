import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "../i18n";
import { installFakeApi } from "../test/fakeApi";
import { renderAt } from "../test/render";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
});

afterEach(() => vi.unstubAllGlobals());

it("keeps the parameters of this computer, with a name each", async () => {
  const user = userEvent.setup();
  const api = installFakeApi({ project: null });
  api.parameters = [{ id: "tax", type: "float", default: 21 }];
  renderAt("/settings");
  const section = within(await screen.findByRole("group", { name: "Parameters of this computer" }));
  expect(await section.findByText("21")).toBeInTheDocument();
  await user.click(section.getByRole("button", { name: "New parameter of this computer" }));
  const form = within(section.getByRole("form"));
  // it is only a value: the rules are of each workflow
  expect(form.queryByText("Rules of its value")).toBeNull();
  await user.type(form.getByRole("textbox", { name: /^Name/ }), "tax");
  await user.selectOptions(form.getByRole("combobox", { name: "Type" }), "Text");
  await user.type(form.getByRole("textbox", { name: "Value" }), "high");
  await user.click(form.getByRole("button", { name: "Keep it" }));
  expect(await section.findByRole("alert")).toHaveTextContent("There is already a parameter tax.");
  await user.type(form.getByRole("textbox", { name: /^Name/ }), "_level");
  await user.click(form.getByRole("button", { name: "Keep it" }));
  await waitFor(() => expect(api.parameters).toEqual([
    { id: "tax", type: "float", default: 21 }, { id: "tax_level", type: "string", default: "high" },
  ]));
  await user.click(await section.findByRole("button", { name: "Remove tax" }));
  await waitFor(() => expect(api.parameters.map((item) => item.id)).toEqual(["tax_level"]));
});
