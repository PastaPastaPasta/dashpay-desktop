import { expect, test, type Page } from "@playwright/test";
import { openActivity, openPhone, settle } from "./phone";

// The Dash glyph stands for a whole Dash only: with a smaller unit chosen, every amount writes the
// unit's name, so 0.25 mDASH never reads as 0.25 Đ.

async function inMilliDash(page: Page, extra = "") {
  await openPhone(page, "funded", "light", extra);
  await page.getByTestId("hero-amount").waitFor();
  // A mark on the page before the relaunch: the relaunched page has none, so nothing below reads the old one.
  await page.evaluate(() => {
    const world = window.__dwFixture!.world;
    world.settings.ui = { ...world.settings.ui, unit: "milliDash" };
    (window as unknown as { beforeRelaunch?: true }).beforeRelaunch = true;
    window.__dwFixture!.relaunch();
  });
  await page.waitForFunction(() => !(window as unknown as { beforeRelaunch?: true }).beforeRelaunch && !!document.querySelector('[data-testid="hero-amount"] .amount-unit'));
  await settle(page);
}

/** The words of `selector`'s matches that a line break splits across two shown lines. */
function brokenWords(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) continue;
      const text = el.firstChild?.nodeType === Node.TEXT_NODE ? (el.firstChild as Text) : null;
      if (!text) continue;
      let at = 0;
      for (const word of (text.data.match(/\S+/g) ?? [])) {
        const start = text.data.indexOf(word, at);
        at = start + word.length;
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, at);
        // A word the title's last shown line elides is cut, not broken: only the lines shown count.
        const shown = [...range.getClientRects()].filter((q) => q.bottom <= r.bottom + 1);
        if (new Set(shown.map((q) => Math.round(q.top))).size > 1) out.push(`${text.data}: ${word}`);
      }
    }
    return out;
  }, selector);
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
  test(`at ${width} wide and text 1.3 in mDASH, Home's total stays on the screen and a caption's figure keeps its unit, never broken from it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await inMilliDash(page, "&textScale=1.3");
    const total = await page.getByTestId("hero-amount").locator(".amount").boundingBox();
    expect(total!.x).toBeGreaterThanOrEqual(16);
    expect(total!.x + total!.width).toBeLessThanOrEqual(width - 16);
    const caption = page.getByTestId("breakdown-core").locator(".breakdown-subtitle");
    await expect(caption).toHaveText(/^[\d.,\s]+ mtDASH pending$/);
    const amount = caption.locator(".amount");
    await expect(amount).toHaveCount(1);
    await expect(amount.locator(".amount-unit")).toHaveText(" mtDASH");
    // The caption may wrap between its amount and "pending", never inside the amount.
    expect(await amount.evaluate((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size)).toBe(1);
  });

for (const scale of ["1", "1.3"])
  test(`at text ${scale} in mDASH, every unit written out is 11 px at the least and sits in its figure's box`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await inMilliDash(page, `&textScale=${scale}`);
    const units = (where: string) =>
      page.evaluate((w) => {
        const out: string[] = [];
        for (const unit of document.querySelectorAll<HTMLElement>(".amount-unit")) {
          const r = unit.getBoundingClientRect();
          if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) continue;
          const box = unit.closest(".amount")!.getBoundingClientRect();
          const size = parseFloat(getComputedStyle(unit).fontSize);
          const inside = r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
          if (size < 11 || !inside) out.push(`${w} ${unit.closest(".amount")!.className}: ${size}px${inside ? "" : ", outside its amount"}`);
        }
        return out;
      }, where);
    expect(await units("Home")).toEqual([]);
    await page.getByTestId("breakdown-core").tap();
    await page.getByTestId("balance-info-sheet").waitFor();
    expect(await units("Balances")).toEqual([]);
    await page.getByTestId("balance-info-sheet").getByRole("button", { name: "Close" }).tap();
    await openActivity(page);
    await page.locator("button.tx-row").first().waitFor();
    expect(await units("Activity")).toEqual([]);
    await page.locator("button.tx-row").first().tap();
    await page.getByTestId("tx-detail-amount").waitFor();
    expect(await units("Details")).toEqual([]);
  });

test("at 360 wide and text 1.3 in mDASH, a transaction's heading shows its figure whole, and History's titles break only between words", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await inMilliDash(page, "&textScale=1.3");
  expect(await brokenWords(page, ".page-overview .tx-row-title")).toEqual([]);
  await openActivity(page);
  await page.locator("button.tx-row").first().waitFor();
  expect(await brokenWords(page, ".page-activity .tx-row-title")).toEqual([]);
  const amounts = await page.locator(".page-activity .tx-row-amount").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth + 1 })));
  expect(amounts.length).toBeGreaterThan(0);
  expect(amounts.filter((a) => a.clipped || !a.text?.includes("mtDASH"))).toEqual([]);
  await page.locator("button.tx-row", { has: page.locator(".tx-row-amount", { hasText: /^\u2066?\+/ }) }).first().tap();
  const heading = page.getByTestId("tx-detail-amount");
  await expect(heading).toHaveText(/^\u2066?\+[\d.,\s]+ mtDASH$/);
  const fit = await heading.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const parent = el.parentElement!;
    return { inside: box.left >= 0 && box.right <= innerWidth, whole: el.scrollWidth <= el.clientWidth + 1 && parent.scrollWidth <= parent.clientWidth + 1 };
  });
  expect(fit).toEqual({ inside: true, whole: true });
});
