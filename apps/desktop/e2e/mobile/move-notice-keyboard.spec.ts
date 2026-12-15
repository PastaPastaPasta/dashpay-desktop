// A phone's row for a move left to finish while its × runs: the × looks off (its glyph at the app's
// disabled opacity, its focus ring full), keeps its place and its focus, and a failed × leaves focus on it.

import { expect, test, type Page } from "@playwright/test";
import { seriousAxeViolations } from "../axe";
import { authorize, focusRing } from "../helpers";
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
  const glyph = x.locator(".vicon");
  const idleOpacity = await glyph.evaluate((el) => getComputedStyle(el).opacity);
  await page.evaluate(() => window.__dwFixture!.fail("shielded_move_dismiss", "none"));
  // A hardware keyboard's focus (the ring shows only after Tab): back one stop and on again.
  await x.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await focused(page)).toBe("shielded-move-needsUser-dismiss");
  await page.keyboard.press("Enter");
  await expect(x).toHaveAttribute("aria-disabled", "true");
  await settle(page);
  expect(await focused(page)).toBe("shielded-move-needsUser-dismiss");
  expect(await x.boundingBox()).toEqual(idle);
  // Its glyph looks off; the button and the focus ring a keyboard put there stay full.
  expect(await focusRing(x)).toEqual({ opacity: 1, focusVisible: true, outline: "solid" });
  const busyOpacity = await glyph.evaluate((el) => getComputedStyle(el).opacity);
  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--dw-opacity-disabled").trim());
  expect([Number(idleOpacity), Number(busyOpacity)]).toEqual([1, Number(token)]);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.evaluate(() => window.__dwFixture!.release("shielded_move_dismiss"));
  await expect(x).not.toHaveAttribute("aria-disabled", "true");
  expect(await focused(page)).toBe("shielded-move-needsUser-dismiss");
});

async function moveLeftToFinish(page: Page, os: "ios" | "android") {
  await openPhone(page, "shielded-nine-notes-stops", "light", "", os);
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").tap();
  await page.getByTestId("transfer-picker-shielded").tap();
  await page.getByTestId("transfer-max").tap();
  await page.getByTestId("transfer-continue").tap();
  await expect(page.getByTestId("shielded-quote")).toBeVisible();
  await authorize(page, page.getByTestId("shielded-go"));
  await expect(page.getByTestId("shielded-move-needsUser-dismiss")).toBeVisible();
}

/** Where focus is: on Home, visible, never the page itself. */
const focusOnHome = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    if (!at || at === document.body) return "the page";
    const box = at.getBoundingClientRect();
    return at.closest("main") && box.width > 0 && box.height > 0 ? "on Home" : `elsewhere: ${at.dataset.testid ?? at.tagName}`;
  });

test("a phone's × that stops the move puts focus on Home, not on the page", async ({ page }, info) => {
  await moveLeftToFinish(page, info.project.name.startsWith("android") ? "android" : "ios");
  const x = page.getByTestId("shielded-move-needsUser-dismiss");
  await x.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("shielded-move-needsUser")).toHaveCount(0);
  await expect.poll(() => focusOnHome(page)).toBe("on Home");
});
