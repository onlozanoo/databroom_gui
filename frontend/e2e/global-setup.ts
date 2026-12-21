import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { APP, DATA, PYTHON } from "./fixtures";

/** Checks the app is built and writes the data files the journeys import (once: files already there are kept). */
export default function globalSetup(): void {
  if (!existsSync(join(APP, "index.html"))) {
    throw new Error(`There is no app built in ${APP}: run "npm run e2e", which builds it first.`);
  }
  execFileSync(PYTHON, [join(import.meta.dirname, "data.py"), DATA], { stdio: "inherit" });
}
