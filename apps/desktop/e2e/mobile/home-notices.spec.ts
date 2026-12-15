import { expect, test, type Locator, type Page } from "@playwright/test";
import { fromMore, openPhone, settle, tab } from "./phone";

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
  ["home-pending-failed", "pending-failed", 1],
  ["home-pending-failed", "pending-failed", 1.3],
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

for (const textScale of [1, 1.3])
  test(`A2-02: an action that is off says why on its row's second line; the title keeps its width and nothing leaves the card (text scale ${textScale})`, async ({ page }) => {
    // A shield on its way while Shielded syncs, past its time: Finish is off until Shielded has synced.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.clock.install();
    await home(page, "shielded-syncing-pending", textScale === 1 ? "" : `&textScale=${textScale}`);
    await page.clock.runFor(21 * 60_000);
    const row = page.getByTestId("pending-late");
    await expect(row.getByTestId("pending-late-action")).toBeDisabled();
    const why = row.locator(".home-notice-why");
    await expect(why).not.toBeEmpty();
    await expect(row.getByTestId("pending-late-action")).toHaveAttribute("aria-describedby", (await why.getAttribute("id"))!);
    const fit = await row.evaluate((el) => {
      const card = el.getBoundingClientRect();
      const title = el.querySelector(".home-join-title")!.getBoundingClientRect();
      const reason = el.querySelector(".home-notice-why")!.getBoundingClientRect();
      return { title: title.width, inside: reason.left >= card.left && reason.right <= card.right + 0.5 && reason.bottom <= card.bottom + 0.5, own: el.querySelectorAll(".dash-button-why").length };
    });
    expect(fit.title).toBeGreaterThan(40);
    expect(fit).toMatchObject({ inside: true, own: 0 });
  });

test("A2-02: with the unit set to mDASH, a transfer's line names mDASH to a screen reader", async ({ page }) => {
  await home(page, "home-pending-failed");
  await fromMore(page, "settings-general");
  await page.getByTestId("settings-unit-row").tap();
  await page.getByTestId("settings-unit-milliDash").tap();
  await tab(page, "home");
  await expect(page.getByTestId("pending-failed").getByRole("status")).toContainText(/\bmt?DASH\b/);
});

/** Whether a row's title shows whole: no clamp, nothing scrolled away. */
const titleWhole = (row: Locator) =>
  row.locator(".home-join-title").evaluate((el) => ({ clamp: getComputedStyle(el).webkitLineClamp, whole: el.scrollHeight <= el.clientHeight + 0.5 }));

for (const width of [360, 390])
  for (const textScale of [1, 1.3])
    test(`A2-02: a row with its own button opens no sheet, so its title is never cut (${width} wide, text scale ${textScale})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.clock.install();
      const extra = textScale === 1 ? "" : `&textScale=${textScale}`;
      for (const [scenario, testId, late] of [
        ["home-pending-failed", "pending-failed", false],
        ["shielded-checking", "pending-checking", false],
        ["shielded-syncing-pending", "pending-late", true],
      ] as const) {
        await home(page, scenario, extra);
        if (late) await page.clock.runFor(21 * 60_000);
        const row = page.getByTestId(testId);
        await expect(row).toBeVisible();
        expect(await titleWhole(row), `${testId}`).toEqual({ clamp: "none", whole: true });
        // Something that failed, can't be confirmed or is late: the warning disc, as other failure notices.
        await expect(row.locator(".vbadge")).toHaveClass(/is-reward/);
      }
    });
