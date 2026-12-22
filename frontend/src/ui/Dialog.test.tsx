import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import { expect, it } from "vitest";

import { Dialog } from "./Dialog";

function App() {
  const [shown, setShown] = useState<"first" | "second" | null>(null);
  return (
    <>
      <button type="button" onClick={() => setShown("first")}>
        Rename
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>Export</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <DropdownMenu.Item onSelect={() => setShown("first")}>Data…</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {shown && (
        <Dialog key={shown} open onOpenChange={() => setShown(null)} title={shown}>
          <button type="button" onClick={() => setShown("second")}>
            Next
          </button>
        </Dialog>
      )}
    </>
  );
}

const later = () => act(() => new Promise((done) => setTimeout(done, 20))); // Radix moves the focus in a timeout

it("gives the focus back to the button that opened it", async () => {
  const user = userEvent.setup();
  render(<App />);
  const button = screen.getByRole("button", { name: "Rename" });
  await user.click(button);
  expect(screen.getByRole("dialog", { name: "first" })).toContainElement(document.activeElement as HTMLElement);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(button).toHaveFocus());
});

it("gives it to the button of the menu when an item opened it", async () => {
  const user = userEvent.setup();
  render(<App />);
  screen.getByRole("button", { name: "Export" }).focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("menuitem", { name: "Data…" }));
  await screen.findByRole("dialog", { name: "first" });
  await later();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("button", { name: "Export" })).toHaveFocus());
});

it("leaves it in the dialog that replaces it", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Rename" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await later();
  expect(screen.getByRole("dialog", { name: "second" })).toContainElement(document.activeElement as HTMLElement);
});
