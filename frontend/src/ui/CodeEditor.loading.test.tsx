import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { CodeEditor } from "./CodeEditor";

// Alone in its file: Vitest gives each file its own modules, so this is the first editor and CodeMirror is not loaded
it("shows the code as text while CodeMirror loads, then the editor", async () => {
  const { container } = render(<CodeEditor value={"x = 1\n"} language="pandas" label="Code" readOnly />);
  expect(container.querySelector("pre[aria-busy='true']")).toHaveTextContent("x = 1");
  expect(screen.queryByRole("textbox", { name: "Code" })).not.toBeInTheDocument();
  expect(await screen.findByRole("textbox", { name: "Code" })).toBeInTheDocument();
  expect(container.querySelector("pre[aria-busy='true']")).toBeNull();
});
