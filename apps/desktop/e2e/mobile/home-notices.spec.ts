import { expect, test, type Locator, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Home's notices on a phone, as a designer measures them: one row for each, whose title has room
// above and below whether it takes one line or two.

async function home(page: Page, scenario: string, extra = "") {
  await openPhone(page, scenario, "light", `&safeTop=47&safeBottom=34${extra}`);
  await page.getByTestId("hero-amount").waitFor();
  await settle(page);
}

/** The room above and below a row's text (title and caption), its height, and how many lines its title takes. */
const rowFit = (row: Locator) =>
  row.evaluate((el) => {
    const open = el.querySelector(".home-join-open")!.getBoundingClientRect();
    const box = el.querySelector(".home-notice-text")!;
    const parts = [...box.children].map((c) => c.getBoundingClientRect());
    const text = { top: Math.min(...parts.map((r) => r.top)), bottom: Math.max(...parts.map((r) => r.bottom)) };
    const title = el.querySelector(".home-join-title")!;
    const lines = Math.round(title.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(title).lineHeight));
    return { height: open.height, above: text.top - open.top, below: open.bottom - text.bottom, lines };
  });

for (const [scenario, testId, textScale] of [
  ["restored-waiting-core", "restored-banner", 1],
  ["dropped-one", "dropped-notice", 1],
  ["dropped-one", "dropped-notice", 1.3],
  ["history-gap", "history-gap-notice", 1],
] as const)
  test(`A2-10: ${testId}'s text has room above and below, one line or two (text scale ${textScale})`, async ({ page }) => {
    await home(page, scenario, textScale === 1 ? "" : `&textScale=${textScale}`);
    const fit = await rowFit(page.getByTestId(testId));
    // One line keeps the 48 pt row; more lines grow it, never closer than 12 to its edges.
    if (fit.lines === 1) expect(fit.height).toBeCloseTo(48, 0);
    expect(Math.min(fit.above, fit.below), JSON.stringify(fit)).toBeGreaterThanOrEqual(11.5);
    expect(Math.abs(fit.above - fit.below), JSON.stringify(fit)).toBeLessThanOrEqual(1);
  });

test("A2-04: Shielded couldn't open is one notice row on Home; why, Restart and Report are in its sheet", async ({ page }) => {
  await home(page, "shielded-closed-failed");
  const row = page.getByTestId("shielded-closed-notice");
  await expect(row).toHaveClass(/home-notice/);
  await expect(page.getByTestId("shielded-closed-title")).toHaveText("Shielded couldn't open");
  expect((await rowFit(row)).height).toBeCloseTo(48, 0);
  await expect(page.getByTestId("shielded-closed-text")).toHaveCount(0);
  await expect(page.getByTestId("shielded-closed-restart")).toHaveCount(0);
  await page.getByTestId("shielded-closed-open").tap();
  const sheet = page.getByTestId("shielded-closed-sheet");
  await expect(sheet.getByTestId("shielded-closed-text")).toContainText("Restart to try again");
  await expect(sheet.getByTestId("shielded-closed-restart")).toBeVisible();
  await expect(sheet.getByTestId("shielded-closed-report")).toHaveText("Report a problem");
  await expect(sheet.getByTestId("shielded-closed-issues-hint")).toBeVisible();
});

for (const scenario of ["restored-waiting-core", "restored-waiting-history"])
  test(`A2-01: a restored wallet waiting to sync says so once on Home; the wait and its actions are in the notice's sheet (${scenario})`, async ({ page }) => {
    await home(page, scenario);
    await expect(page.getByTestId("restored-banner")).toHaveClass(/home-notice/);
    await expect(page.getByTestId("restored-state")).toHaveCount(0);
    await expect(page.getByTestId("restored-retry")).toHaveCount(0);
    await page.getByTestId("restored-banner-open").tap();
    const sheet = page.getByTestId("restored-banner-sheet");
    await expect(sheet.getByTestId("restored-state")).toBeVisible();
    await expect(sheet.getByTestId("restored-retry")).toHaveText("Try again");
    await expect(sheet.getByTestId("restored-report")).toHaveText("Report a problem");
  });
