import { expect, test, type Page } from "./base";
import { LANGS } from "../languageFit";
import { openPhone, settle } from "./phone";

// On a short phone Home's balances are side by side. Whatever the amounts, their unit, the text size and the language,
// each is whole and clear of every glyph and text around it: one that is cut or touches a glyph can be misread.

type Balances = { wrong: string[]; smallest: number };

/** What is wrong with the balances now drawn: a glyph or text over another, closer than 4 px to the next balance's on its
 * line, or out of the strip; and the smallest amount's size. */
const read = (page: Page): Promise<Balances> =>
  page.getByTestId("hero-breakdown").evaluate((strip) => {
    type Part = { cell: number; says: string; box: DOMRect };
    const parts: Part[] = [];
    const cells = [...strip.querySelectorAll(".breakdown-cell")];
    cells.forEach((el, cell) => {
      for (const glyph of el.querySelectorAll(".breakdown-icon, .glyph")) parts.push({ cell, says: glyph.matches(".glyph") ? "its Dash sign" : "its glyph", box: glyph.getBoundingClientRect() });
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const of = node.parentElement!;
        // Text for a screen reader alone is a pixel wide; a balance being hidden or shown is drawn twice.
        if (!node.textContent!.trim() || !of.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || of.closest("[inert]") || of.getBoundingClientRect().width <= 1) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) if (box.width > 1 && box.height > 3) parts.push({ cell, says: `“${node.textContent!.trim()}”`, box });
      }
    });
    const drawn = parts.filter((p) => p.box.width > 0);
    const wrong: string[] = [];
    const line = strip.getBoundingClientRect();
    if (cells.length === 0) wrong.push("no balance is drawn");
    if (strip.scrollWidth > strip.clientWidth) wrong.push(`the strip scrolls sideways: ${strip.scrollWidth} in ${strip.clientWidth}`);
    for (const p of drawn) if (p.box.left < line.left || p.box.right > line.right) wrong.push(`${p.says} of balance ${p.cell} leaves the strip`);
    drawn.forEach((a, i) => {
      for (const b of drawn.slice(i + 1)) {
        const high = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (high < 4) continue;
        const gap = Math.max(a.box.left, b.box.left) - Math.min(a.box.right, b.box.right);
        if (gap < (a.cell === b.cell ? -1 : 4)) wrong.push(`${a.says} of balance ${a.cell} is ${Math.round(gap)} px from ${b.says} of balance ${b.cell}`);
      }
    });
    return { wrong, smallest: Math.min(...[...strip.querySelectorAll(".breakdown-amounts .amount")].map((el) => parseFloat(getComputedStyle(el).fontSize))) };
  });

const SCALES = [1, 1.15, 1.3, 1.5];
const scaleTo = (page: Page, scale: number) => page.evaluate((s) => document.documentElement.style.setProperty("--compact-text-scale", String(s)), scale);

for (const width of [320, 360]) {
  test(`three balances side by side are whole and apart on a phone ${width} wide, at every text size and in every language`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: 640 });
    await openPhone(page, "funded", "light");
    await expect(page.getByTestId("breakdown-platform")).toBeVisible();
    const found: string[] = [];
    for (const lang of ["en", ...LANGS]) {
      await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      for (const scale of SCALES) {
        await scaleTo(page, scale);
        await settle(page);
        found.push(...(await read(page)).wrong.map((what) => `${lang} ×${scale}: ${what}`));
      }
    }
    expect(found).toEqual([]);
  });

  for (const unit of ["dash", "milliDash", "duffs"])
    test(`long amounts in ${unit} step down, or take a second line, on a phone ${width} wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await openPhone(page, "funded", "light", unit === "dash" ? "" : `&unit=${unit}`);
      await expect(page.getByTestId("breakdown-platform")).toBeVisible();
      const found: string[] = [];
      for (const amounts of [null, ["1234.56", "210.25", "10.40"], ["1234.56789012", "210.25000001", "10.40000000"]]) {
        if (amounts)
          await page.getByTestId("hero-breakdown").evaluate((strip, to) => {
            for (const [i, cell] of [...strip.querySelectorAll(".breakdown-cell")].entries()) for (const text of cell.querySelectorAll(".breakdown-amounts .amount-number")) text.textContent = to[i];
          }, amounts);
        for (const scale of SCALES) {
          await scaleTo(page, scale);
          await settle(page);
          const { wrong, smallest } = await read(page);
          found.push(...wrong.map((what) => `${amounts?.[0] ?? "as they are"} ×${scale}: ${what}`));
          if (smallest < 11) found.push(`${amounts?.[0] ?? "as they are"} ×${scale}: an amount is ${smallest} px high`);
        }
      }
      expect(found).toEqual([]);
    });
}
