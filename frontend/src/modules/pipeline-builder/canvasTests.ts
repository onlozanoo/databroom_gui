/** What the tests that open the module need: the layout of the canvas, and the module already loaded. */
import { beforeAll } from "vitest";

import "../../test/flow";

// The module and its Markdown parser load when they are first shown: with every test running at once, that takes longer
// than a test waits for something to appear.
beforeAll(async () => {
  await Promise.all([import("./PipelineBuilder"), import("../../ui/MarkdownText")]);
}, 30_000);
