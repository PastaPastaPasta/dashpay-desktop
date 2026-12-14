import { expect, test, type Page } from "@playwright/test";
import { longPress, openPhone, settle, tab } from "./phone";

// Home as a designer reads it: one balance draws no row that repeats the total; the day starts where
// History's title does; the header's three controls are one size on one centre line; every card is
// drawn the same, History's with equal room over its first row and under its last; every row keeps
// its amount and its value, a receipt worth less than a duff included; a move is tinted like the
// other rows; and the band fades out beside the action card instead of ending in an edge.

async function home(page: Page, scenario: string, theme: "light" | "dark" = "light") {
  await openPhone(page, scenario, theme, "&safeTop=47&safeBottom=34");
  await page.getByTestId("hero-amount").waitFor();
  await page.locator(".page-overview .tx-row").first().waitFor();
  await settle(page);
}

const top = (page: Page, testId: string) => page.getByTestId(testId).evaluate((el) => Math.round(el.getBoundingClientRect().top));

/** Home shown again (a tab away and back): its band fits the balances it has now. */
async function homeAgain(page: Page) {
  await tab(page, "activity");
  await page.getByTestId("page-activity").waitFor();
  await tab(page, "home");
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
}

test("a wallet with one balance draws no row under its total, and keeps no room for one", async ({ page }) => {
  await home(page, "fiat-testnet-dash-only");
  await homeAgain(page);
  const alone = await top(page, "shortcut-card");
  await home(page, "fiat-testnet-shielded-only");
  await homeAgain(page);
  await expect(page.getByTestId("hero-amount")).toContainText("17.04");
  await expect(page.getByTestId("hero-breakdown")).toHaveCount(0);
  await expect(page.getByTestId("hero-room")).toHaveCount(0);
  expect(await top(page, "shortcut-card")).toBe(alone);
});

test("on the view that first read them, a wallet with one balance shows the balances that read zero as zero rows, never blank room, and draws none once Home is shown again", async ({ page }) => {
  await home(page, "fiat-testnet-shielded-only");
  await expect(page.getByTestId("hero-amount")).toContainText("17.04");
  const cells = page.locator('[data-testid="hero-breakdown"] .breakdown-cell');
  await expect(cells).toHaveCount(3);
  expect(await cells.evaluateAll((els) => els.map((el) => el.dataset.testid))).toEqual(["breakdown-core", "breakdown-shielded", "breakdown-platform"]);
  for (const pool of ["core", "platform"]) await expect(page.getByTestId(`breakdown-${pool}`).locator(".breakdown-amount")).toHaveText(/^[^1-9]*0[^1-9]*$/);
  await expect(page.getByTestId("hero-room")).toHaveCount(0);
  await homeAgain(page);
  await expect(page.getByTestId("hero-breakdown")).toHaveCount(0);
  await expect(page.getByTestId("hero-room")).toHaveCount(0);
});

test("a long press on the total of a wallet with one balance opens that balance's sheet, on the view that draws its zero rows too", async ({ page }) => {
  await home(page, "fiat-testnet-shielded-only");
  await expect(page.getByTestId("breakdown-platform")).toBeVisible();
  await longPress(page, "hero-amount");
  const sheet = page.getByTestId("balance-info-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.detail-row[aria-current="true"]')).toContainText("Shielded");
});

for (const theme of ["light", "dark"] as const)
  test(`${theme}: the day starts at History's edge, the header's controls match, and the cards are one style`, async ({ page }) => {
    await home(page, "fiat-testnet-home-rows", theme);
    const m = await page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const style = (sel: string) => getComputedStyle(document.querySelector(sel)!);
      const discs = [document.querySelector(".compact-profile > .contact-avatar")!, ...document.querySelectorAll(".compact-topbar .compact-icon-button:not(.compact-profile)")].map((el) => {
        const r = el.getBoundingClientRect();
        const inset = el.classList.contains("contact-avatar") ? 0 : 4;
        const bg = el.classList.contains("contact-avatar") ? getComputedStyle(el).backgroundColor : getComputedStyle(el, "::before").backgroundColor;
        return { size: r.width - 2 * inset, y: r.top + r.height / 2, bg };
      });
      const rows = document.querySelector(".page-overview .tx-group-rows")!.getBoundingClientRect();
      const items = [...document.querySelectorAll(".page-overview .tx-group:first-child .tx-row")].map((r) => r.getBoundingClientRect());
      return {
        discs,
        history: box('[data-testid="history-header"]').left,
        day: box(".page-overview .tx-group-day").left,
        card: { shadow: style('[data-testid="shortcut-card"]').boxShadow, radius: style('[data-testid="shortcut-card"]').borderRadius },
        list: { shadow: style(".page-overview .tx-group-rows").boxShadow, radius: style(".page-overview .tx-group-rows").borderRadius },
        over: items[0].top - rows.top,
        under: rows.bottom - items[items.length - 1].bottom,
      };
    });
    expect(m.day).toBe(m.history);
    expect(m.discs.length).toBe(3);
    for (const d of m.discs) {
      expect(d.size).toBe(m.discs[1].size);
      expect(Math.abs(d.y - m.discs[1].y)).toBeLessThanOrEqual(0.5);
      expect(d.bg).toBe(m.discs[1].bg);
    }
    expect(m.list).toEqual(m.card);
    expect(Math.abs(m.over - m.under)).toBeLessThanOrEqual(0.5);
  });

test("every History row keeps its amount and its value; a receipt worth less than a duff never reads as zero", async ({ page }) => {
  await home(page, "fiat-testnet-home-rows");
  const rows = await page.locator(".page-overview .tx-group:first-child .tx-row").evaluateAll((list) =>
    list.map((row) => ({ amount: row.querySelector(".tx-row-amount")?.textContent ?? "", fiat: row.querySelector(".tx-row-fiat")?.textContent ?? null })),
  );
  expect(rows.length).toBeGreaterThan(3);
  for (const r of rows) {
    expect(r.fiat, r.amount).not.toBeNull();
    expect(r.amount).not.toMatch(/^[+−-]?0\.00\D*$/);
  }
  expect(rows.map((r) => r.amount)).toContainEqual(expect.stringContaining("< 0.00000001"));
  expect(rows.find((r) => r.amount.includes("< 0.00000001"))!.fiat).toBe("< $0.01");
});

test("a move between balances is tinted like the other rows, not grey", async ({ page }) => {
  await home(page, "fiat-testnet-home-rows");
  const move = page.locator(".page-overview .tx-row", { has: page.locator(".tx-row-title", { hasText: /^Shield$/ }) }).locator(".tx-row-icon");
  await expect(move).toHaveClass(/is-accent/);
  await expect(move).not.toHaveClass(/is-neutral/);
});

test("the band fades into the page beside the action card instead of ending in an edge", async ({ page }) => {
  await home(page, "fiat-testnet");
  const m = await page.evaluate(() => {
    const band = document.querySelector(".page-overview .hero-band")!;
    const card = document.querySelector('[data-testid="shortcut-card"]')!.getBoundingClientRect();
    return { image: getComputedStyle(band).backgroundImage, bottom: band.getBoundingClientRect().bottom, card: card.top, overlap: getComputedStyle(band).getPropertyValue("--ph-card-overlap").trim() };
  });
  expect(m.image.match(/linear-gradient/g)?.length).toBe(2);
  expect(m.image).toMatch(/(transparent|rgba\(0, 0, 0, 0\))\)$/);
  expect(Math.round(m.bottom - m.card)).toBe(parseFloat(m.overlap));
});
