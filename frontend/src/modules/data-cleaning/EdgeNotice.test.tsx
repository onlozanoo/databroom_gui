import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Database } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeNotice, type NoticeState } from "./EdgeNotice";

afterEach(() => vi.useRealTimers());

function setup(props: { state?: NoticeState; status?: string } = {}) {
  render(
    <>
      <button type="button">outside</button>
      <EdgeNotice name="Dataset sample" summary="Sample: first 8 rows" icon={Database} {...props}>
        {(close) => (
          <button type="button" onClick={close}>
            Change
          </button>
        )}
      </EdgeNotice>
    </>,
  );
  const tab = screen.getByRole("button", { name: "Sample: first 8 rows" });
  return { tab, root: tab.parentElement!, box: () => screen.queryByRole("region", { name: "Dataset sample" }) };
}

describe("EdgeNotice", () => {
  it("is only a tab until it is clicked, not under the pointer alone", async () => {
    const user = userEvent.setup();
    const { tab, box } = setup();
    expect(tab).toHaveTextContent("");
    expect(tab).toHaveAttribute("aria-expanded", "false");
    await user.hover(tab);
    expect(box()).not.toBeInTheDocument();
    await user.click(tab);
    expect(box()).toBeInTheDocument();
    expect(tab).toHaveAttribute("aria-controls", box()!.id);
    await user.click(tab);
    expect(box()).not.toBeInTheDocument();
  });

  it("closes when the pointer leaves the box, unless it comes back at once", () => {
    vi.useFakeTimers();
    const { tab, root, box } = setup();
    fireEvent.click(tab);
    fireEvent.pointerLeave(root, { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(100));
    fireEvent.pointerEnter(root, { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(1000));
    expect(box()).toBeInTheDocument();
    fireEvent.pointerLeave(root, { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(250));
    expect(box()).not.toBeInTheDocument();
  });

  it("stays after a tap on a touch screen and closes with one outside", () => {
    vi.useFakeTimers();
    const { tab, root, box } = setup();
    fireEvent.click(tab);
    fireEvent.pointerLeave(root, { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(1000));
    expect(box()).toBeInTheDocument();
    fireEvent.pointerDown(within(box()!).getByRole("button"));
    expect(box()).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));
    expect(box()).not.toBeInTheDocument();
  });

  it("works with the keyboard: Enter opens it, Escape and leaving it close it", async () => {
    const user = userEvent.setup();
    const { tab, box } = setup();
    tab.focus();
    await user.keyboard("{Enter}");
    await user.tab();
    expect(within(box()!).getByRole("button", { name: "Change" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(box()).not.toBeInTheDocument();
    expect(tab).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "outside" })).toHaveFocus();
    expect(box()).not.toBeInTheDocument();
  });

  it("gives the focus back to its tab when an action closes it", async () => {
    const user = userEvent.setup();
    const { tab, box } = setup();
    await user.click(tab);
    await user.click(within(box()!).getByRole("button", { name: "Change" }));
    expect(box()).not.toBeInTheDocument();
    expect(tab).toHaveFocus();
  });

  it("marks what its action is doing on the tab, and says it while the box is closed", () => {
    const { tab } = setup({ state: "failed", status: "Step 2 fails" });
    expect(tab.querySelector("[data-state]")).toHaveAttribute("data-state", "failed");
    expect(screen.getByRole("status")).toHaveTextContent("Step 2 fails");
  });
});
