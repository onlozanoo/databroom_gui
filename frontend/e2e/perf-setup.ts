import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { DATA, PYTHON } from "./fixtures";
import globalSetup from "./global-setup";

/** The setup of the journeys, plus the million rows of the measurements (written once, then kept). */
export default function perfSetup(): void {
  globalSetup();
  execFileSync(PYTHON, [join(import.meta.dirname, "data.py"), DATA, "--million"], { stdio: "inherit" });
}
