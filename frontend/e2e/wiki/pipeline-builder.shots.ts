import { expect, test } from "./shots";

test("the workflow of the quick start, run", async ({ page, t, example, picture }) => {
  await page.setViewportSize({ width: 1280, height: 940 });
  await example();
  const boxes = page.locator(".react-flow__node-step");
  await expect(boxes).toHaveCount(7);
  await page.getByRole("button", { name: t("pipeline.run"), exact: true }).click();
  const output = boxes.filter({ hasText: t("pipeline.kind_output") });
  await expect(output).toContainText(t("pipeline.rowCount", { count: 3, total: 3 }));
  await page.getByRole("button", { name: t("pipeline.fit") }).click();
  await output.click();
  await expect(page.getByRole("row", { name: "Cali 6" })).toBeVisible();
  await page.getByRole("button", { name: t("pipeline.fit") }).click(); // the panel took some room
  await page.mouse.move(0, 0);
  await picture("quick-start", page.getByRole("main"));
});
