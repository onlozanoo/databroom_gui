import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "../../i18n";
import { installFakeApi, makePreview, makeProjectWithDataset } from "../../test/fakeApi";
import { renderAt } from "../../test/render";
import { useWorkspaceDialogs } from "../../workspace/store";
import { useHistoryView } from "../../workspace/historyView";

const REASON = "ComputeError: could not parse `n/d` as dtype `i64` at column 'code'";

beforeEach(async () => {
  await i18n.changeLanguage("es");
  useHistoryView.setState({ view: null });
  useWorkspaceDialogs.setState({ dialog: null, importFolder: null });
});

afterEach(() => vi.unstubAllGlobals());

function setup(path = "/m/data-cleaning") {
  const project = makeProjectWithDataset("Ventas", [{ id: "st_1", enabled: true, function: "clean_columns", args: [], kwargs: {} }]);
  project.manifest.datasets[0].engine = "polars";
  project.fallbacks = { ds_1: { reason: REASON } };
  const api = installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
  const user = userEvent.setup();
  renderAt(path);
  return { api, user };
}

describe("a source polars cannot read directly", () => {
  it("says so with the reason and keeps a Parquet copy in the project", async () => {
    const { api, user } = setup();
    await user.click(await screen.findByRole("button", { name: "Polars no pudo leer este archivo directamente" }));
    const notice = await screen.findByRole("region", { name: "Lectura con pandas" });
    expect(within(notice).getByText("Polars no pudo leer este archivo directamente")).toBeInTheDocument();
    expect(within(notice).getByText(`Motivo: ${REASON}`)).toBeInTheDocument();
    await user.click(within(notice).getByRole("button", { name: "Guardar una copia Parquet en el proyecto" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Lectura con pandas" })).not.toBeInTheDocument());
    expect(api.calls.find((call) => call.method === "POST" && call.url.endsWith("/parquet-copy"))?.url)
      .toBe("/api/datasets/ds_1/parquet-copy");
    expect(screen.getByRole("button", { name: "Deshacer (Ctrl+Z)" })).toBeEnabled();
  });

  it("is not shown for a file read directly", async () => {
    const project = makeProjectWithDataset("Ventas");
    installFakeApi({ project, previews: { ds_1: makePreview("ds_1") } });
    renderAt("/m/data-cleaning");
    await screen.findByRole("grid");
    expect(screen.queryByRole("button", { name: /^Polars no pudo/ })).not.toBeInTheDocument();
  });

  it("is told in the source of the Code module", async () => {
    setup("/m/code");
    expect(await screen.findByText("Lectura")).toBeInTheDocument();
    expect(screen.getByText(/^Polars no pudo leer este archivo directamente \(ComputeError/)).toBeInTheDocument();
  });
});
