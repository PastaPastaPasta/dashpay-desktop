import { expect, test, type Page } from "./base";
import { LANGS } from "../languageFit";
import { openPhone, settle } from "./phone";

// On a short phone Home's balances are one line, side by side. Whatever the amounts, the text size and the language, each
// is whole and clear of the next balance's glyph: an amount that touches one can be misread.

/** What is wrong with the line now drawn: an amount closer than 4 px to its neighbour, or out of the line. */
const wrong = (page: Page) =>
  page.getByTestId("hero-breakdown").evaluate((strip) => {
    const drawn = [...strip.querySelectorAll(".breakdown-cell")].map((cell) => {
      const boxes = [...cell.querySelectorAll(".breakdown-icon, .glyph")].map((el) => el.getBoundingClientRect());
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const el = node.parentElement!;
        // Text for a screen reader alone is a pixel wide; a balance being hidden or shown is drawn twice.
        if (!node.textContent!.trim() || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest("[inert]") || el.getBoundingClientRect().width <= 1) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        boxes.push(...[...range.getClientRects()].filter((r) => r.width > 1 && r.height > 3));
      }
      const seen = boxes.filter((b) => b.width > 0);
      return { name: cell.getAttribute("data-testid"), left: Math.min(...seen.map((b) => b.left)), right: Math.max(...seen.map((b) => b.right)) };
    });
    const line = strip.getBoundingClientRect();
    const order = drawn.toSorted((a, b) => a.left - b.left);
    return [
      ...order.slice(1).flatMap((cell, i) => (cell.left - order[i].right < 4 ? [`${cell.name} is ${Math.round(cell.left - order[i].right)} px after ${order[i].name}`] : [])),
      ...order.flatMap((cell) => (cell.left < line.left || cell.right > line.right ? [`${cell.name} leaves the line`] : [])),
    ];
  });

for (const width of [320, 360])
  test(`three balances side by side are whole and apart on a phone ${width} wide, at every text size and in every language`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: 640 });
    await openPhone(page, "funded", "light");
    await expect(page.getByTestId("breakdown-platform")).toBeVisible();
    const found: string[] = [];
    for (const lang of ["en", ...LANGS]) {
      await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      for (const scale of [1, 1.15, 1.3, 1.5]) {
        await page.evaluate((s) => document.documentElement.style.setProperty("--compact-text-scale", String(s)), scale);
        await settle(page);
        found.push(...(await wrong(page)).map((what) => `${lang} ×${scale}: ${what}`));
      }
    }
    // Longer amounts than the fixture's, in the same line.
    await page.getByTestId("hero-breakdown").evaluate((strip) => {
      const amounts = ["1234.56", "210.25", "10.40"];
      for (const [i, cell] of [...strip.querySelectorAll(".breakdown-cell")].entries()) for (const text of cell.querySelectorAll(".breakdown-amounts .amount-number")) text.textContent = amounts[i];
    });
    await settle(page);
    found.push(...(await wrong(page)).map((what) => `longer amounts ×1.5: ${what}`));
    expect(found).toEqual([]);
  });
