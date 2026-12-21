import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CodeEditor } from "./CodeEditor";

describe("CodeEditor", () => {
  it("lets the keyboard reach the code, read-only or not, to read and scroll it", async () => {
    const { rerender } = render(<CodeEditor value={"x = 1\n"} language="pandas" label="Code" readOnly />);
    const code = await screen.findByRole("textbox", { name: "Code" });
    expect(code).toHaveAttribute("aria-readonly", "true");
    expect(code).toHaveAttribute("tabindex", "0");
    expect(code).not.toHaveAttribute("contenteditable", "true");

    rerender(<CodeEditor value={"x = 1\n"} language="pandas" label="Code" />);
    expect(screen.getByRole("textbox", { name: "Code" })).toHaveAttribute("contenteditable", "true");
    expect(screen.getByRole("textbox", { name: "Code" })).toHaveAttribute("tabindex", "0");
  });
});
