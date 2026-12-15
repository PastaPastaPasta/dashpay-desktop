// A phone's row for a move left to finish while its × runs: the × looks off (the app's disabled
// opacity), keeps its place and its focus, and a failed × leaves focus on it.

import { expect, test, type Page } from "@playwright/test";
import { seriousAxeViolations } from "../axe";
import { authorize } from "../helpers";
import { openPhone, settle } from "./phone";

const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? null);

test("a phone's × while it runs looks off, keeps its place and focus, and keeps focus once it fails", async ({ page }, info) => {
  await openPhone(page, "shielded-nine-notes-stops", "light", "&hold=shielded_move_dismiss", info.project.name.startsWith("android") ? "android" : "ios");
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").tap();
  await page.getByTestId("transfer-picker-shielded").tap();
  await page.getByTestId("transfer-max").tap();
  await page.getByTestId("transfer-continue").tap();
  await expect(page.getByTestId("shielded-quote")).toBeVisible();
  await authorize(page, page.getByTestId("shielded-go"));
  const x = page.getByTestId("shielded-move-needsUser-dismiss");
  await expect(x).toBeVisible();
  await settle(page);
  const idle = await x.boundingBox();
  const idleOpacity = await x.evaluate((el) => getComputedStyle(el).opacity);
  await page.evaluate(() => window.__dwFixture!.fail("shielded_move_dismiss", "none"));
  await x.focus();
  await page.keyboard.press("Enter");
  await expect(x).toHaveAttribute("aria-disabled", "true");
  await settle(page);
  expect(await focused(page)).toBe("shielded-move-needsUser-dismiss");
  expect(await x.boundingBox()).toEqual(idle);
  const busyOpacity = await x.evaluate((el) => getComputedStyle(el).opacity);
  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dw-opacity-disabled").trim());
  expect([Number(idleOpacity), Number(busyOpacity)]).toEqual([1, Number(token)]);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.evaluate(() => window.__dwFixture!.release("shielded_move_dismiss"));
  await expect(x).not.toHaveAttribute("aria-disabled", "true");
  expect(await focused(page)).toBe("shielded-move-needsUser-dismiss");
});
