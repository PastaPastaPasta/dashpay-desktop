import { expect, test, type Locator, type Page } from "@playwright/test";
import { authorize, buttonsOverText } from "../helpers";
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
    // Its title and caption, and its button when the button sits under the title.
    const stackedButton = el.querySelector(".home-join-open[data-stacked] > .home-notice-action");
    const parts = [...box.children, ...(stackedButton ? [stackedButton] : [])].map((c) => c.getBoundingClientRect());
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

test("A2-04: a Report that fails after the sheet closed still names the issues page when it opens again", async ({ page }) => {
  await home(page, "shielded-closed-damaged", "&hold=open_project_link");
  await page.evaluate(() => (window.__dwFixture!.world.linkOpenFails = true));
  await page.getByTestId("shielded-closed-open").tap();
  const sheet = page.getByTestId("shielded-closed-sheet");
  await sheet.getByTestId("shielded-closed-report").tap();
  await expect(sheet.getByTestId("shielded-closed-report")).toBeDisabled();
  await sheet.locator(".sheet-close").tap();
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => window.__dwFixture!.release("open_project_link"));
  await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.linksOpened)).toEqual(["issues"]);
  await page.getByTestId("shielded-closed-open").tap();
  await expect(sheet.getByTestId("shielded-closed-link")).toBeVisible();
  await expect(sheet.getByTestId("shielded-closed-report")).toBeEnabled();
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

/** Where a row's button sits against its title: beside it (and how many lines the title takes), or under
 * it from its leading edge. */
const buttonPlace = (row: Locator) =>
  row.evaluate((el) => {
    const open = el.querySelector(".home-join-open")!;
    const title = el.querySelector(".home-join-title")!;
    const t = title.getBoundingClientRect();
    const b = el.querySelector(".home-notice-action")!.getBoundingClientRect();
    const lines = Math.round(t.height / Number.parseFloat(getComputedStyle(title).lineHeight));
    return { stacked: open.hasAttribute("data-stacked"), lines, under: b.top >= t.bottom - 0.5, leading: Math.abs(b.left - t.left) <= 0.5, beside: b.left >= t.right - 0.5 };
  });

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
        // Beside its button a title takes at most two lines; one that would take more has the row's width,
        // its button under it from its leading edge. A 390 phone at the usual text size keeps every button beside.
        const place = await buttonPlace(row);
        if (place.stacked) expect(place, `${testId}`).toMatchObject({ under: true, leading: true });
        else expect(place, `${testId}`).toMatchObject({ beside: true, lines: expect.any(Number) });
        if (!place.stacked) expect(place.lines, `${testId}`).toBeLessThanOrEqual(2);
        if (width === 390 && textScale === 1) expect(place.stacked, `${testId}`).toBe(false);
        // Something that failed, can't be confirmed or is late: the warning disc, as other failure notices.
        await expect(row.locator(".vbadge")).toHaveClass(/is-reward/);
      }
    });

/** A title's amount: whether it sits whole on one line, its figure never split from its mark. */
const amountWhole = (row: Locator) =>
  row.locator(".home-join-title .amount").evaluate((el) => ({ text: el.textContent, lines: el.getClientRects().length, wrap: getComputedStyle(el).whiteSpace }));

test("A2-02: in a wrapped title at 360 wide and text scale 1.3, an amount, short or long, keeps its figure and mark on one line", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await home(page, "home-pending-failed", "&textScale=1.3");
  const row = page.getByTestId("pending-failed");
  expect(await row.locator(".home-join-title").evaluate((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
  expect(await amountWhole(row)).toMatchObject({ lines: 1, wrap: "nowrap" });
  // The longest figure a unit gives: in duffs.
  await fromMore(page, "settings-general");
  await page.getByTestId("settings-unit-row").tap();
  await page.getByTestId("settings-unit-duffs").tap();
  await tab(page, "home");
  const long = await amountWhole(page.getByTestId("pending-failed"));
  expect(long.text).toMatch(/100.000.000/);
  expect(long).toMatchObject({ lines: 1, wrap: "nowrap" });
});

test("A2-02: a move another version started, which this one won't finish, shows its title whole at 360 wide and text scale 1.3", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await home(page, "shielded-move-unreadable", "&textScale=1.3");
  const row = page.getByTestId("shielded-move-unreadable");
  await expect(row).toBeVisible();
  expect(await titleWhole(row)).toEqual({ clamp: "none", whole: true });
});

test("A2-02: across a resize the first frame at the new width already has the button where it ends up", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await home(page, "shielded-checking");
  const row = page.getByTestId("pending-checking");
  await expect(row).toBeVisible();
  // Each frame's width and arrangement as painted: read just after the frame (a task queued in its
  // animation callback runs once it has been laid out and drawn).
  await page.evaluate(() => {
    const log: { width: number; stacked: boolean }[] = [];
    (window as unknown as { frames_: typeof log }).frames_ = log;
    const open = document.querySelector('[data-testid="pending-checking"] .home-join-open')!;
    const tick = () => {
      // The width this frame is laid out at, and the arrangement it was drawn with.
      const width = document.documentElement.clientWidth;
      setTimeout(() => log.push({ width, stacked: open.hasAttribute("data-stacked") }), 0);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (const width of [320, 412]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(400);
    const frames = await page.evaluate(() => (window as unknown as { frames_: { width: number; stacked: boolean }[] }).frames_);
    const at = frames.filter((f) => f.width === width);
    expect(at.length, `frames at ${width}`).toBeGreaterThan(2);
    expect(at[0].stacked, `the first frame at ${width}`).toBe(at[at.length - 1].stacked);
  }
  const frames = await page.evaluate(() => (window as unknown as { frames_: { width: number; stacked: boolean }[] }).frames_);
  expect(frames.find((f) => f.width === 320)?.stacked).toBe(true);
  expect(frames.find((f) => f.width === 412)?.stacked).toBe(false);
});

/** A move out of Shielded left for the user to finish: its row has a caption (where the rest goes) and Finish. */
async function moveLeftToFinish(page: Page, extra: string) {
  await home(page, "shielded-nine-notes-stops", extra);
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").tap();
  await page.getByTestId("transfer-picker-shielded").tap();
  await page.getByTestId("transfer-max").tap();
  await page.getByTestId("transfer-continue").tap();
  await expect(page.getByTestId("shielded-quote")).toBeVisible();
  await authorize(page, page.getByTestId("shielded-go"));
  await expect(page.getByTestId("shielded-move-needsUser")).toBeVisible();
  await settle(page);
}

for (const lang of ["en", "ar"])
  for (const width of [360, 390])
    for (const textScale of [1, 1.3])
      test(`A2-02: no button is drawn over a row's words; beside its title a button shares the title's line and the caption runs under both (${lang}, ${width} wide, text scale ${textScale})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.clock.install();
        const extra = `${lang === "en" ? "" : `&lang=${lang}`}${textScale === 1 ? "" : `&textScale=${textScale}`}`;
        const rows: [string, () => Promise<void>][] = [
          ["pending-failed", () => home(page, "home-pending-failed", extra)],
          ["pending-checking", () => home(page, "shielded-checking", extra)],
          // Finish is off until Shielded has synced: why is the row's second line.
          ["pending-late", async () => (await home(page, "shielded-syncing-pending", extra), await page.clock.runFor(21 * 60_000))],
          ["shielded-move-needsUser", () => moveLeftToFinish(page, extra)],
        ];
        for (const [testId, open] of rows) {
          await open();
          const row = page.getByTestId(testId);
          await expect(row.locator(".home-join-title")).toBeVisible();
          const at = await row.evaluate((el) => {
            const open = el.querySelector(".home-join-open")!;
            const caption = el.querySelector(".home-notice-caption")?.getBoundingClientRect();
            const top = open.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(open).paddingTop);
            const gap = Number.parseFloat(getComputedStyle(open).rowGap) || 0;
            return { stacked: open.hasAttribute("data-stacked"), rtl: getComputedStyle(el).direction === "rtl", caption: caption && { top: caption.top, left: caption.left, right: caption.right }, line: caption && (top + caption.top - gap) / 2 };
          });
          for (const b of await buttonsOverText(row, ".home-join-title, .home-notice-caption", ".home-notice-action, .home-join-dismiss")) {
            const what = `${testId}: ${b.button} ${JSON.stringify({ ...at, box: b.box })}`;
            expect.soft(b.over, what).toEqual([]);
            if (b.button.includes("dismiss") || (!at.stacked && !at.caption)) expect.soft(b.offCentre, what).toBeLessThanOrEqual(1);
            else if (!at.stacked && at.caption) {
              // The title's line is as tall as the button, which ends where the caption starts; the caption
              // runs from the title's leading edge to the button's trailing one.
              expect.soft(Math.abs((b.box.top + b.box.bottom) / 2 - at.line!), what).toBeLessThanOrEqual(1);
              expect.soft(b.box.bottom, what).toBeLessThanOrEqual(at.caption.top + 0.5);
              expect.soft(Math.abs(at.rtl ? at.caption.left - b.box.left : at.caption.right - b.box.right), what).toBeLessThanOrEqual(0.5);
            }
          }
          // Focused from the keyboard, the button's ring is drawn over none of the row's words either.
          const action = row.locator(".home-notice-action");
          if (at.caption && !at.stacked && (await action.isEnabled())) {
            await action.focus();
            await page.keyboard.press("Tab");
            await page.keyboard.press("Shift+Tab");
            await expect(action).toBeFocused();
            const [ring] = await buttonsOverText(row, ".home-join-title, .home-notice-caption", ".home-notice-action");
            expect.soft(ring.ring, testId).toBeGreaterThan(0);
            expect.soft(ring.over, `${testId}: focused ${JSON.stringify(ring)}`).toEqual([]);
            await page.keyboard.press("Escape");
          }
        }
        // The address is one line, its middle elided to the room it has: enough of its start and its end to check it by.
        const address = page.getByTestId("shielded-move-needsUser").locator(".address-line");
        const shown = await address.evaluate((el) => {
          const head = el.querySelector(".address-line-head")!;
          const cut = head.getAttribute("data-cut");
          return { height: el.getBoundingClientRect().height, line: Number.parseFloat(getComputedStyle(el).lineHeight), head: cut ? cut.replace(/…$/, "").length : head.textContent!.length, tail: el.querySelector(".address-line-tail")!.textContent!.length };
        });
        expect(shown.height, JSON.stringify(shown)).toBeLessThanOrEqual(shown.line + 0.5);
        expect(shown, JSON.stringify(shown)).toMatchObject({ head: expect.any(Number), tail: 8 });
        expect(shown.head, JSON.stringify(shown)).toBeGreaterThanOrEqual(6);
      });
