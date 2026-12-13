import { expect, test, type Page } from "@playwright/test";
import { SCENARIO_NAMES } from "../../src/fixture/scenarios";
import { openPhone, settle } from "./phone";

// Home's rows add up to the total it shows, in every fixture scenario: each row rounded half up at
// the total's decimals, the largest remainders taking what the rounding still needs, and what is on
// its way to a balance counted in that balance's row.

/** The hero's figure and the figures of the rows that show one, as digits; null with no breakdown. */
function figures(page: Page) {
  return page.evaluate(() => {
    const hero = document.querySelector('[data-testid="hero-amount"]');
    const rows = [...document.querySelectorAll('[data-testid="hero-breakdown"] .breakdown-cell .breakdown-amount')].map((el) => el.textContent ?? "");
    if (!hero || hero.hasAttribute("data-settling") || rows.length === 0) return null;
    const digits = (text: string) => text.replace(/[^\d.]/g, "");
    return { total: digits(hero.textContent ?? ""), rows: rows.map(digits).filter((d) => /\d/.test(d)) };
  });
}

/** `digits` as whole steps of the total's last decimal. */
function steps(digits: string, places: number): bigint {
  const [whole, part = ""] = digits.split(".");
  return BigInt(whole + part.padEnd(places, "0").slice(0, places));
}

const CHUNK = 22;
for (let start = 0; start < SCENARIO_NAMES.length; start += CHUNK) {
  const chunk = SCENARIO_NAMES.slice(start, start + CHUNK);
  test(`Home's rows add up to its total: scenarios ${start + 1} to ${start + chunk.length}`, async ({ page }) => {
    test.setTimeout(chunk.length * 6_000);
    for (const scenario of chunk) {
      await openPhone(page, scenario);
      await settle(page);
      if ((await page.getByTestId("hero-breakdown").count()) === 0) continue;
      await expect.poll(() => figures(page).then((f) => f !== null)).toBe(true);
      const shown = (await figures(page))!;
      const places = (shown.total.split(".")[1] ?? "").length;
      const sum = shown.rows.reduce((a, row) => a + steps(row, places), 0n);
      expect(`${sum}`, `${scenario}: ${shown.rows.join(" + ")} against ${shown.total}`).toBe(`${steps(shown.total, places)}`);
    }
  });
}
