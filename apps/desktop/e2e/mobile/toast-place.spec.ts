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
  // Its 200 ms entrance starts 6 px low, and a sheet just opened is still rising: measured where both rest.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)));
  const t = (await toast.boundingBox())!;
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="compact-topbar"] :is(button, a, h1, h2, img, svg, .compact-topbar-title), .tab-bar, .action-bar, .pay-footer, .sheet :is(button, h1, h2, input, [role="button"])')]
      // Behind an open sheet the page is dimmed and inert: what is there is not being read or pressed.
      .filter((e) => !e.closest('[aria-hidden="true"], [inert]') && getComputedStyle(e).visibility !== "hidden" && !(document.querySelector(".sheet-scrim") && !e.closest(".sheet")))
      .map((e) => {
        // What a sheet's body has scrolled out of view is not covered: only the part it shows counts.
        const r = e.getBoundingClientRect();
        const clip = getComputedStyle(e).position === "fixed" ? undefined : e.closest(".sheet-body")?.getBoundingClientRect();
        const top = clip ? Math.max(r.top, clip.top) : r.top;
        const bottom = clip ? Math.min(r.bottom, clip.bottom) : r.bottom;
        return { id: e.getAttribute("data-testid") ?? e.className.toString(), left: r.left, right: r.right, top, bottom, width: r.width, height: bottom - top };
      })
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

for (const os of ["ios", "android"] as const)
  test(`with a sheet open, the toast covers none of the sheet's title or controls (${os})`, async ({ page }, info) => {
    test.skip(info.project.name !== (os === "ios" ? "iphone-webkit" : "android-chromium"));
    await openPhone(page, "funded", "light", ISLAND, os);
    await page.getByTestId("shortcut-transfer").tap();
    await page.getByTestId("transfer-from").waitFor();
    await receive(page);
    await clearOf(page);
    if (process.env.DW_WRITE_SCREENSHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: `test-results/toast-sheet-${os}.png` }));
    await page.getByTestId("transfer-sheet").getByRole("button", { name: "Close" }).first().tap();
    await page.getByTestId("tab-activity").tap();
    await page.locator("[data-txid]").first().tap();
    await page.getByTestId("tx-detail").waitFor();
    await receive(page);
    await clearOf(page);
  });

test("over a tall sheet at a large text size, a long toast stays one line in the band above it, on screen", async ({ page }, info) => {
  test.skip(info.project.name !== "android-chromium");
  // A payment to the other wallet, named in the toast: at a larger text size its words are wider than the screen.
  await openPhone(page, "two-wallets", "light", `${ISLAND}&textScale=1.6`, "android");
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").waitFor();
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    const other = f.world.wallets[1].summary;
    other.name = "Savings for the summer holidays";
    f.receivePayment(123_456_789_012, other.walletId);
  });
  await clearOf(page);
  const toast = page.locator(".toast").first();
  const box = (await toast.boundingBox())!;
  const sheet = (await page.getByTestId("transfer-sheet").boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.y + box.height).toBeLessThanOrEqual(sheet.y);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  const line = await toast.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(box.height).toBeLessThanOrEqual(line + 4);
  expect(await toast.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});
