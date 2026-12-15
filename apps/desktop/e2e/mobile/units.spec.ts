import { expect, test, type Page } from "@playwright/test";
import { openActivity, openPhone, settle } from "./phone";

// The Dash glyph stands for a whole Dash only: with a smaller unit chosen, every amount writes the
// unit's name, so 0.25 mDASH never reads as 0.25 Đ.

async function inMilliDash(page: Page, extra = "") {
  await openPhone(page, "funded", "light", extra);
  await page.getByTestId("hero-amount").waitFor();
  await page.evaluate(() => {
    const world = window.__dwFixture!.world;
    world.settings.ui = { ...world.settings.ui, unit: "milliDash" };
    window.__dwFixture!.relaunch();
  });
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
}

test("with mDASH chosen, Home's total, its balances, History, Details' fee and the balances sheet write the unit, no glyph", async ({ page }) => {
  await inMilliDash(page);
  const hero = page.getByTestId("hero-amount");
  await expect(hero.locator(".amount-unit")).toHaveText(" mtDASH");
  await expect(hero.locator(".glyph")).toHaveCount(0);
  await expect(page.getByTestId("hero-breakdown").locator(".glyph")).toHaveCount(0);
  await expect(page.getByTestId("hero-breakdown").locator(".amount-unit").first()).toHaveText(" mtDASH");
  const row = page.locator(".page-overview .tx-row").first();
  await expect(row.locator(".tx-row-amount .amount-unit")).toHaveText(" mtDASH");
  await expect(row.locator(".glyph")).toHaveCount(0);

  await page.getByTestId("breakdown-core").tap();
  const sheet = page.getByTestId("balance-info-sheet");
  await expect(sheet.getByTestId("exact-total").locator(".amount-unit")).toHaveText(" mtDASH");
  await expect(sheet.locator(".glyph")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toHaveCount(0);

  await openActivity(page);
  await page.locator("button.tx-row", { has: page.locator(".tx-row-amount", { hasText: /^\u2066?[-−]/ }) }).first().tap();
  await page.getByTestId("tx-detail-facts").waitFor();
  await page.getByTestId("tx-detail-technical").tap();
  const details = page.getByTestId("tx-detail-technical-sheet");
  await expect(details.locator(".detail-list .amount-unit").first()).toHaveText(" mtDASH");
  await expect(details.locator(".glyph")).toHaveCount(0);
});

for (const width of [360, 390])
  test(`at ${width} wide and text 1.3 in mDASH, Home's total stays on the screen and its captions keep their bare figures`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await inMilliDash(page, "&textScale=1.3");
    const total = await page.getByTestId("hero-amount").locator(".amount").boundingBox();
    expect(total!.x).toBeGreaterThanOrEqual(16);
    expect(total!.x + total!.width).toBeLessThanOrEqual(width - 16);
    const caption = page.getByTestId("breakdown-core").locator(".breakdown-subtitle");
    await expect(caption).toHaveText(/^[\d.,\s]+ pending$/);
    await expect(caption.locator(".amount")).toHaveCount(0);
    // At 390 the caption has its line; at 360 the row's figure, with the unit written out, leaves it two.
    const lines = await caption.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
    expect(lines).toBe(width === 390 ? 1 : 2);
  });
