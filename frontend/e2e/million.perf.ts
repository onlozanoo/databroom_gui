import { execFileSync } from "node:child_process";

import { expect, test, type Server } from "./fixtures";
import { chooseFile, expectRows, openOperation, statusBar, step } from "./steps";
import { number } from "./texts";

/*
 * GUI-100-006: what a million rows cost (npm run perf). With each engine: importing the file whole, scrolling the
 * table to its middle and its end, applying a step to every row, the Profile of all the data, the Code module opened
 * for the first time (with CodeMirror), saving, and opening the project again after the app was restarted. The
 * limits are the ones TESTING.md accepts.
 */

const ROWS = 1_000_000;
const UNIQUE = 990_000; // data.py: one row in a hundred repeats the one before it

/** Accepted seconds (TESTING.md): ten times or more what a desktop of 2021 takes, so a slower computer passes too. */
const LIMITS = {
  open: 10, // the file chosen: read to count its rows, and its first rows shown
  import: 10,
  scrollMiddle: 2,
  scrollEnd: 2,
  step: 15,
  profile: 15,
  code: 10,
  save: 5,
  reopen: 15,
} as const;
type Measure = keyof typeof LIMITS;
/** Accepted peak memory of the server, in MB (TESTING.md). */
const PEAK_LIMIT = 1024;

/**
 * The server's memory in MB, now and at its peak, to say what a million rows hold. On Windows the venv's python.exe
 * is a launcher that runs the interpreter as its child, so the processes under it count too.
 */
function memory(server: Server): { now: number; peak: number } {
  const pid = server.pid;
  if (!pid) return { now: Number.NaN, peak: Number.NaN };
  if (process.platform === "win32") {
    const script =
      `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); ` +
      "do { $new = @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | " +
      "ForEach-Object ProcessId); $ids += $new } while ($new.Count); " +
      "$tree = $all | Where-Object { $ids -contains $_.ProcessId }; " +
      "\"$(($tree | Measure-Object WorkingSetSize -Sum).Sum) $(($tree | Measure-Object PeakWorkingSetSize -Sum).Sum)\"";
    const [now, peakKb] = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim().split(" ");
    return { now: Math.round(Number(now) / 2 ** 20), peak: Math.round(Number(peakKb) / 1024) };
  }
  const status = execFileSync("cat", [`/proc/${pid}/status`], { encoding: "utf8" });
  const kb = (field: string) => Number(status.match(new RegExp(`${field}:\\s+(\\d+)`))?.[1] ?? Number.NaN);
  return { now: Math.round(kb("VmRSS") / 1024), peak: Math.round(kb("VmHWM") / 1024) };
}

for (const engine of ["pandas", "polars"] as const) {
  test(`a million rows with ${engine}`, async ({ page, t, api, server, operation }) => {
    // a server of its own, so the memory is this engine's
    await server.kill();
    await server.start();
    const seconds: Partial<Record<Measure, number>> = {};
    const megabytes: Record<string, { now: number; peak: number }> = { start: memory(server) };
    const measure = async (name: Measure, work: () => Promise<void>) => {
      const start = performance.now();
      await work();
      seconds[name] = Math.round((performance.now() - start) / 100) / 10;
    };
    const name = `Millón ${engine}`;
    await api("POST", "/projects", { parent: server.projects, name, discard: true });
    await page.goto("/m/data-cleaning");

    // the whole file: not more than 1,000,000 rows, so no sample is proposed
    let dialog = page.getByRole("dialog");
    await measure("open", async () => {
      dialog = await chooseFile(page, t, "millon.csv");
      await expect(dialog.getByRole("group", { name: t("sample.legend") }).getByText(t("sample.counting"))).toBeHidden({ timeout: 120_000 });
      await expect(dialog.getByRole("columnheader", { name: "cliente" })).toBeVisible();
    });
    await dialog.getByRole("combobox", { name: t("settings.engineShort") }).selectOption(engine);
    const rows = dialog.getByRole("group", { name: t("sample.legend") });
    await expect(rows.getByText(t("sample.counting"))).toBeHidden({ timeout: 120_000 });
    await expect(rows.getByRole("textbox", { name: t("sample.box") })).toHaveValue(number(t, ROWS));
    await measure("import", async () => {
      await dialog.getByRole("button", { name: t("import.action"), exact: true }).click();
      await expect(dialog).toBeHidden({ timeout: 300_000 });
      await expectRows(page, t, ROWS);
    });
    megabytes.imported = memory(server);

    // the table: to the middle and to the end of the million
    const table = page.locator("[data-virtual-scroll]");
    const loaded = (row: number) => page.locator(`tr:not([aria-busy]) th[data-row="${row}"]`);
    await measure("scrollMiddle", async () => {
      await table.evaluate((element) => (element.scrollTop = element.scrollHeight / 2));
      await expect(page.locator("tr[aria-busy]")).toHaveCount(0, { timeout: 60_000 });
    });
    await measure("scrollEnd", async () => {
      await table.evaluate((element) => (element.scrollTop = element.scrollHeight));
      await expect(loaded(ROWS - 1)).toBeVisible({ timeout: 60_000 });
    });

    // a step on every row
    const duplicates = await operation("drop_duplicates");
    const remove = await openOperation(page, t, "clean", duplicates);
    await measure("step", async () => {
      await remove.getByRole("button", { name: t("operations.apply") }).click();
      await expect(remove).toBeHidden({ timeout: 300_000 });
      await expect(step(page, t, 1, duplicates)).toBeVisible();
      await expectRows(page, t, UNIQUE);
    });
    megabytes.step = memory(server);

    // the profile of all the data
    await measure("profile", async () => {
      await page.getByRole("tablist", { name: t("profile.tabs") }).getByRole("tab", { name: t("profile.tab_profile") }).click();
      await expect(page.getByText(t("profile.basis", { count: UNIQUE, total: number(t, UNIQUE) }))).toBeVisible({ timeout: 300_000 });
    });
    megabytes.profile = memory(server);

    // the Code module, opened for the first time: its code and CodeMirror load then
    await measure("code", async () => {
      await page.getByRole("navigation", { name: t("topbar.modules") }).getByRole("link", { name: t("modules.code.title") }).click();
      await expect(page.locator(".cm-content")).toContainText("drop_duplicates", { timeout: 120_000 });
    });

    await measure("save", async () => {
      await page.getByRole("banner").getByRole("button", { name: t("topbar.save"), exact: true }).click();
      await expect(page.getByRole("banner").getByRole("status")).toBeHidden({ timeout: 120_000 });
    });

    // the app started again, and the project opened from Home: the file read and the step applied to every row
    await server.kill();
    await server.start();
    megabytes.restarted = memory(server);
    await page.goto("/");
    await measure("reopen", async () => {
      await page.getByRole("table").getByRole("button", { name, exact: true }).click();
      await page.getByRole("dialog", { name: t("modulePicker.title") }).getByRole("button", { name: t("modulePicker.open") }).click();
      await expectRows(page, t, UNIQUE);
      await expect(statusBar(page, t)).toBeVisible();
    });
    megabytes.reopened = memory(server);

    const report = { engine, seconds, limits: LIMITS, megabytes, peakLimit: PEAK_LIMIT };
    console.log(JSON.stringify(report));
    await test.info().attach(`million-${engine}.json`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    for (const [measured, limit] of Object.entries(LIMITS)) {
      expect.soft(seconds[measured as Measure], `${measured} (seconds)`).toBeLessThanOrEqual(limit);
    }
    for (const [moment, { peak }] of Object.entries(megabytes)) {
      expect.soft(peak, `peak memory at ${moment} (MB)`).toBeLessThanOrEqual(PEAK_LIMIT);
    }
  });
}
