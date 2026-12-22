import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Changes the module with the menu of the top bar. ``title``: the module's, in the language of the test. */
export async function openModule(user: UserEvent, title: string): Promise<void> {
  await user.click(await screen.findByRole("button", { name: /^(Módulo|Module): / }));
  await user.click(await screen.findByRole("menuitem", { name: title }));
}
