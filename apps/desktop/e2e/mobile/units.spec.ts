import { expect, test, type Page } from "@playwright/test";
import { openActivity, openPhone, settle } from "./phone";

// The Dash glyph stands for a whole Dash only: with a smaller unit chosen, every amount writes the
// unit's name, so 0.25 mDASH never reads as 0.25 Đ.

async function inUnit(page: Page, unit: "milliDash" | "microDash" | "duffs", extra = "") {
  await openPhone(page, "funded", "light", extra);
  await page.getByTestId("hero-amount").waitFor();
  // A mark on the page before the relaunch: the relaunched page has none, so nothing below reads the old one.
  await page.evaluate((u) => {
    const world = window.__dwFixture!.world;
    world.settings.ui = { ...world.settings.ui, unit: u };
    (window as unknown as { beforeRelaunch?: true }).beforeRelaunch = true;
    window.__dwFixture!.relaunch();
  }, unit);
  await page.waitForFunction(() => !(window as unknown as { beforeRelaunch?: true }).beforeRelaunch && !!document.querySelector('[data-testid="hero-amount"] .amount-unit'));
  await settle(page);
}

const inMilliDash = (page: Page, extra = "") => inUnit(page, "milliDash", extra);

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

/** Every History row of the page, each scrolled into view: its title's words split across two shown lines,
 * how far its figure stops from the row's and the card's edges, and where its unit sits. */
function rowsLook(page: Page) {
  return page.evaluate(async () => {
    const rows: { title: string; broken: string[]; toRow: number; toCard: number; under: boolean | null }[] = [];
    for (const row of document.querySelectorAll<HTMLElement>(".page-activity button.tx-row")) {
      row.scrollIntoView({ block: "center" });
      await new Promise((done) => requestAnimationFrame(() => done(null)));
      const title = row.querySelector<HTMLElement>(".tx-row-title")!;
      const box = title.getBoundingClientRect();
      const text = title.firstChild?.nodeType === Node.TEXT_NODE ? (title.firstChild as Text) : null;
      const broken: string[] = [];
      let at = 0;
      for (const word of text?.data.match(/\S+/g) ?? []) {
        const start = text!.data.indexOf(word, at);
        at = start + word.length;
        const range = document.createRange();
        range.setStart(text!, start);
        range.setEnd(text!, at);
        // A word the title's last shown line elides is cut, not broken: only the lines shown count.
        const shown = [...range.getClientRects()].filter((q) => q.bottom <= box.bottom + 1);
        if (new Set(shown.map((q) => Math.round(q.top))).size > 1) broken.push(word);
      }
      const figure = row.querySelector<HTMLElement>(".tx-row-amount .amount-number")!.getBoundingClientRect();
      const unit = row.querySelector<HTMLElement>(".tx-row-amount .amount-unit")?.getBoundingClientRect();
      const edge = row.getBoundingClientRect().right;
      const card = row.closest<HTMLElement>(".tx-group")!.getBoundingClientRect().right;
      const right = Math.max(figure.right, unit?.right ?? 0);
      rows.push({ title: text?.data ?? "", broken, toRow: Math.round((edge - right) * 10) / 10, toCard: Math.round((card - right) * 10) / 10, under: unit ? unit.top >= figure.bottom - 2 : null });
    }
    return { rows };
  });
}

for (const unit of ["milliDash", "microDash", "duffs"] as const)
  for (const width of [360, 390])
    for (const scale of ["1", "1.3"])
      test(`${unit} at ${width} wide and text ${scale}: titles break only between words, every figure keeps the row's and the card's margins, one unit placement per list, and the widest figure's heading fits`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await inUnit(page, unit, scale === "1" ? "" : `&textScale=${scale}`);
        await openActivity(page);
        await page.locator("button.tx-row").first().waitFor();
        const look = await rowsLook(page);
        expect(look.rows.length).toBeGreaterThan(20);
        expect(look.rows.filter((r) => r.broken.length > 0).map((r) => `${r.title}: ${r.broken.join(" ")}`)).toEqual([]);
        expect(look.rows.filter((r) => r.toRow < 10 || r.toCard < 16).map((r) => `${r.title}: ${r.toRow}/${r.toCard}`)).toEqual([]);
        // One placement for the whole list: under its figure in a list narrower than 22.5em (360 wide, or
        // text 1.3), beside it in a wider one (390 wide at text 1).
        expect([...new Set(look.rows.map((r) => r.under))]).toEqual([!(width === 390 && scale === "1")]);

        // The widest figure's heading: one line inside the sheet's 16 px gutters, its unit 11 px at the least.
        const widest = await page.locator(".page-activity button.tx-row").evaluateAll((els) =>
          els.reduce((best, el, i, all) => (el.querySelector(".amount-number")!.getBoundingClientRect().width > all[best].querySelector(".amount-number")!.getBoundingClientRect().width ? i : best), 0),
        );
        const row = page.locator(".page-activity button.tx-row").nth(widest);
        await row.scrollIntoViewIfNeeded();
        await row.tap();
        const heading = page.getByTestId("tx-detail-amount");
        await heading.waitFor();
        await settle(page);
        const fit = await heading.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const sheet = (el.closest<HTMLElement>(".sheet-body") ?? document.body).getBoundingClientRect();
          const unit = el.querySelector<HTMLElement>(".amount-unit")!;
          return {
            inside: box.left >= sheet.left + 15.5 && box.right <= sheet.right - 15.5,
            // One line: every part of the amount shares the line's band (a smaller unit sits lower in it).
            oneLine: !el.hasAttribute("data-unit-under") && Math.max(...[...el.getClientRects()].map((r) => r.top)) < Math.min(...[...el.getClientRects()].map((r) => r.bottom)),
            unitAtLeast11: parseFloat(getComputedStyle(unit).fontSize) >= 11,
          };
        });
        expect(fit).toEqual({ inside: true, oneLine: true, unitAtLeast11: true });
      });
