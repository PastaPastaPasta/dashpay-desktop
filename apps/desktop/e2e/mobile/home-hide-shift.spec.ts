import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Hiding the balances masks Home's figures in place: the band keeps the rows it shows, each the same
// size, and nothing under it moves, either way.

function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [Math.round(r.left * 100) / 100, Math.round(r.top * 100) / 100, Math.round(r.width * 100) / 100, Math.round(r.height * 100) / 100];
    };
    // The total's and its price line's text changes width; their place and height do not.
    const lines = [...document.querySelectorAll('[data-testid="hero"] :is(.hero-amount, .hero-sub)')].map((el) => box(el)!.filter((_, i) => i % 2 === 1));
    const rows = [...document.querySelectorAll('[data-testid="hero"] :is(.hero-breakdown, .breakdown-cell)')].map((el) => [el.getAttribute("data-testid") ?? el.className, box(el)]);
    const header = document.querySelector('[data-testid="history-header"]');
    return { lines, rows, shortcuts: box(document.querySelector('[data-testid="shortcut-card"]')), history: box(header), firstHistory: box(header?.nextElementSibling ?? null)?.[1] ?? null };
  });
}

const SCENARIOS = [
  ["funded", "Shielded and Platform both hold funds"],
  ["funded-shielded-zero", "Shielded at zero, Platform holds funds"],
  ["fiat-testnet-dash-only", "Shielded and Platform at zero"],
  ["fiat-testnet-shielded-only", "Dash at zero, Shielded holds funds"],
] as const;

for (const size of [{ width: 360, height: 740 }, { width: 390, height: 844 }])
  for (const scale of ["1", "1.3"])
    for (const [scenario, what] of SCENARIOS)
      test(`A11: at ${size.width} px, text ${scale}, ${what}: the eye moves nothing on Home`, async ({ page }) => {
        await page.setViewportSize(size);
        await openPhone(page, scenario, "light", `&textScale=${scale}`);
        await expect(page.getByTestId("hero-amount")).not.toHaveAttribute("data-settling");
        await page.getByTestId("history-header").waitFor();
        await settle(page);
        const shown = await geometry(page);
        await page.getByTestId("compact-discreet").tap();
        await expect(page.getByTestId("history-hidden")).toBeVisible();
        await settle(page);
        expect(await geometry(page), "hidden").toEqual(shown);
        await page.getByTestId("compact-discreet").tap();
        await expect(page.getByTestId("history-hidden")).toHaveCount(0);
        await settle(page);
        expect(await geometry(page), "shown again").toEqual(shown);
      });
