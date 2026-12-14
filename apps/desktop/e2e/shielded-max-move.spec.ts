import { expect, test, type Page } from "@playwright/test";
import { seriousAxeViolations } from "./axe";
import { authorize, fixtureUrl, fontsReady, openTransfer, THEMES, trackPageErrors, type Theme } from "./helpers";
import { callsOf, lastGrant, reconciles } from "./transfer";
import { expectSameParts, partBoxes } from "./mobile/moneyGeometry";

// Transfer ▸ Shielded → Dash wallet over more notes than one transition takes: Max is the whole balance
// less every transition's fee, reviewed and authorised once, one row in Activity; a balance too split for
// the ceiling of transitions says what Max can take; a move stopped part way is finished from Home.

/** The fixture's fee of a withdrawal spending `notes` notes (fixture/shielded.ts, protocol 13): proof
 * verification, each action's processing and storage, and the withdrawal document. */
const fee = (notes: number) => 100_000_000n + 31_425_600n * BigInt(Math.max(notes, 2)) + 112_340_000n;
/** Seven and a half in nine notes: Max, in whole duffs. */
const WHOLE = (750_000_000_000n - fee(6) - fee(3)) / 1000n;
const shown = (duffs: bigint) => (Number(duffs) / 1e8).toFixed(8);

async function shot(page: Page, name: string) {
  const dir = process.env.DW_SHOTS;
  if (dir) {
    await fontsReady(page);
    await page.screenshot({ path: `${dir}/${name}.png` });
  }
}

async function open(page: Page, scenario: string, theme: Theme = "light") {
  const errors = trackPageErrors(page);
  await page.goto(fixtureUrl(scenario, theme));
  await page.getByTestId("hero").waitFor();
  return errors;
}

const moveState = (page: Page) => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves?.map((m) => m.steps.every((s) => s.done)) ?? []);

for (const theme of THEMES) {
  test(`Max from Shielded is the whole balance less every transition's fee, reviewed and sent as one (${theme})`, async ({ page }) => {
    const errors = await open(page, "shielded-nine-notes", theme);
    await openTransfer(page, "shieldedToCore");
    await expect(page.getByTestId("transfer-from")).toContainText("7.50000000");
    await expect(page.getByTestId("transfer-from")).not.toContainText(" of ");
    await shot(page, `${theme}-desktop-form`);
    await page.getByTestId("transfer-max").click();
    await expect(page.getByTestId("transfer-amount")).toHaveValue(shown(WHOLE));
    await expect(page.getByTestId("transfer-continue")).toBeEnabled();
    await shot(page, `${theme}-desktop-max`);
    await page.getByTestId("transfer-continue").click();
    const review = page.getByTestId("shielded-quote");
    await expect(review).toBeVisible();
    // What leaves rounds up to the duff.
    await expect(page.getByTestId("shielded-quote-fee")).toContainText(shown((fee(6) + fee(3) + 999n) / 1000n));
    await reconciles(review);
    await shot(page, `${theme}-desktop-review`);
    expect(await seriousAxeViolations(page)).toEqual([]);
    if (theme === "light") {
      await authorize(page, page.getByTestId("shielded-go"));
      await expect(page.getByTestId("shielded-outcome-title")).toBeVisible();
      expect(await lastGrant(page)).toEqual({ kind: "platformOp", maxDuffs: 0, maxCredits: String(WHOLE * 1000n + fee(6) + fee(3)) });
      expect(await callsOf(page, "shielded_move")).toBe(1);
      expect(await moveState(page)).toEqual([true]);
      await shot(page, `${theme}-desktop-done`);
    }
    expect(errors).toEqual([]);
  });
}

test("Activity shows the move as one row of the whole amount", async ({ page }) => {
  await open(page, "shielded-nine-notes");
  await openTransfer(page, "shieldedToCore");
  await page.getByTestId("transfer-max").click();
  await page.getByTestId("transfer-continue").click();
  await authorize(page, page.getByTestId("shielded-go"));
  await expect(page.getByTestId("shielded-outcome-title")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("sidebar-activity").click();
  const rows = page.locator('.tx-row[data-txid^="shielded:withdrawal:"]');
  await expect(rows).toHaveCount(1);
});

for (const theme of THEMES)
  test(`a balance too split for eight transitions: From says what Max can take of it (${theme})`, async ({ page }) => {
    await open(page, "shielded-many-notes", theme);
    await openTransfer(page, "shieldedToCore");
    const most = (8n * (60_000_000_000n - fee(6))) / 1000n;
    await expect(page.getByTestId("transfer-from")).toContainText(`${shown(most)} of 6.60000000 tDASH`);
    await page.getByTestId("transfer-max").click();
    await expect(page.getByTestId("transfer-amount")).toHaveValue(shown(most));
    await shot(page, `${theme}-desktop-of`);
  });

test("a move stopped part way is pending, and finishes from Home under a grant of what is left", async ({ page }) => {
  const errors = await open(page, "shielded-nine-notes-stops");
  await openTransfer(page, "shieldedToCore");
  await page.getByTestId("transfer-max").click();
  await page.getByTestId("transfer-continue").click();
  await authorize(page, page.getByTestId("shielded-go"));
  // Pending, as any move whose end is not known yet: the sheet closes on its toast, never "done".
  await expect(page.getByTestId("transfer-body")).toHaveCount(0);
  await expect(page.getByTestId("shielded-outcome-title")).toHaveCount(0);
  expect(await moveState(page)).toEqual([false]);
  await shot(page, "light-desktop-stopped");
  // The wallet finishes it by itself where the vault issues a grant with no credential; else Home asks.
  const line = page.getByTestId("shielded-move-needsUser");
  await expect.poll(async () => (await moveState(page))[0] || (await line.isVisible())).toBe(true);
  if (!(await moveState(page))[0]) {
    await expect(line).toContainText("is still in Shielded");
    // Where the rest goes: on the line, and in the prompt Finish opens.
    const address = await page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves![0].address);
    await expect(page.getByTestId("shielded-move-needsUser-to")).toHaveAttribute("title", address);
    await shot(page, "light-desktop-resume");
    await authorize(page, async () => {
      await page.getByTestId("shielded-move-needsUser-action").click();
      await expect(page.getByTestId("grant-to-address")).toHaveAttribute("title", address);
    });
    await expect.poll(() => moveState(page)).toEqual([true]);
  }
  // Either way, under a grant of exactly what is left of the reviewed total: the second transition's amount and fee.
  const rest = WHOLE * 1000n - (600_000_000_000n - fee(6)) + fee(3);
  expect(await lastGrant(page)).toEqual({ kind: "platformOp", maxDuffs: 0, maxCredits: String(rest) });
  expect(await callsOf(page, "shielded_move_finish")).toBe(1);
  await expect(line).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Home's × on a move's line stops the move: what is left stays in Shielded, nothing more is signed", async ({ page }) => {
  const errors = await open(page, "shielded-nine-notes-stops");
  expect(await page.evaluate(() => window.__dwFixture!.world.paymentAuth)).toBe(true);
  await openTransfer(page, "shieldedToCore");
  await page.getByTestId("transfer-max").click();
  await page.getByTestId("transfer-continue").click();
  await authorize(page, page.getByTestId("shielded-go"));
  await expect(page.getByTestId("transfer-body")).toHaveCount(0);
  const line = page.getByTestId("shielded-move-needsUser");
  await expect(line).toContainText("is still in Shielded");
  await page.getByTestId("shielded-move-needsUser-dismiss").click();
  await expect(line).toHaveCount(0);
  expect(await callsOf(page, "shielded_move_dismiss")).toBe(1);
  expect(await callsOf(page, "shielded_move_finish")).toBe(0);
  expect(await page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves!.map((m) => m.dismissed))).toEqual([true]);
  expect(await moveState(page)).toEqual([false]);
  expect(errors).toEqual([]);
});

test('the window: From with and without "X of Y", empty and after Max, moves no part of the sheet', async ({ page }) => {
  const parts = { from: '[data-testid="transfer-from"]', to: '[data-testid="transfer-to"]', amount: '[data-testid="transfer-amount"]', go: '[data-testid="transfer-continue"]' };
  const states = [];
  for (const scenario of ["shielded-nine-notes", "shielded-many-notes"]) {
    await open(page, scenario);
    await openTransfer(page, "shieldedToCore");
    await fontsReady(page);
    states.push(await partBoxes(page.getByTestId("transfer-body"), parts));
    await page.getByTestId("transfer-max").click();
    await expect(page.getByTestId("transfer-continue")).toBeEnabled();
    states.push(await partBoxes(page.getByTestId("transfer-body"), parts));
    await page.keyboard.press("Escape");
  }
  await expect.poll(() => states.length).toBe(4);
  // With "X of Y" and without, empty and after Max: every part the same box.
  for (const s of states.slice(1)) expectSameParts(states[0], s);
});
