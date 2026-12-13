import { expect, test, type Page } from "@playwright/test";
import { openPhone, tab } from "./phone";

// A toast covers nothing the user is reading or pressing: not the header's logo, title or buttons, not the
// tab bar or a pinned action. On iOS as on Android it is a pill above the tab bar (or the pinned action),
// clear of the home indicator, with the notch / Dynamic Island inset at the top left alone.

const ISLAND = "&safeTop=59&safeBottom=34";

async function receive(page: Page) {
  await page.evaluate(() => window.__dwFixture!.receivePayment(150_000_000));
}

async function clearOf(page: Page) {
  const toast = page.locator(".toast").first();
  await expect(toast).toBeVisible();
  const t = (await toast.boundingBox())!;
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="compact-topbar"] :is(button, a, h1, h2, img, svg, .compact-topbar-title), .tab-bar, .action-bar')]
      .filter((e) => !e.closest('[aria-hidden="true"]') && getComputedStyle(e).visibility !== "hidden")
      .map((e) => ({ id: e.getAttribute("data-testid") ?? e.className.toString(), ...JSON.parse(JSON.stringify(e.getBoundingClientRect())) as DOMRect }))
      .filter((b) => b.width > 1 && b.height > 1),
  );
  const over = blocks.filter((b) => t.x < b.right && t.x + t.width > b.left && t.y < b.bottom && t.y + t.height > b.top).map((b) => b.id);
  expect(over).toEqual([]);
  const view = page.viewportSize()!;
  expect(t.y + t.height).toBeLessThanOrEqual(view.height - 34);
}

for (const os of ["ios", "android"] as const)
  for (const theme of ["light", "dark"] as const)
    test(`the Received toast covers no header, tab bar or pinned action (${os}, ${theme})`, async ({ page }, info) => {
      test.skip(info.project.name !== (os === "ios" ? "iphone-webkit" : "android-chromium"));
      await openPhone(page, "funded", theme, ISLAND, os);
      await page.getByTestId("hero").waitFor();
      await receive(page);
      await clearOf(page);
      if (process.env.DW_WRITE_SCREENSHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: `test-results/toast-home-${os}-${theme}.png` }));
      await tab(page, "activity");
      await receive(page);
      await clearOf(page);
      await tab(page, "home");
      await page.getByTestId("shortcut-send").tap();
      await page.getByTestId("pay-address").waitFor();
      await receive(page);
      await clearOf(page);
      if (process.env.DW_WRITE_SCREENSHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: `test-results/toast-send-${os}-${theme}.png` }));
    });
