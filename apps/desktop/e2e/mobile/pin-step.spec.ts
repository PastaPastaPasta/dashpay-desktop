import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { HOME } from "../../src/fixture/masternodes";
import { fromMore, openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";
import { expectOnePad } from "./geometry";
import { boxOf, expectWhole } from "./reach";

// Audit C-01: a PIN-only sheet (a vote, a masternode operation) asks its choice first; its primary
// opens the PIN step, whose pad takes the sheet's place, whole on screen and under nothing, on the
// three phone sizes at both text scales. The last digit sends; Back drops what was typed.

const SIZES = [
  { name: "iPhone 390×844", project: "iphone-webkit", viewport: { width: 390, height: 844 }, safe: "&safeTop=47&safeBottom=34" },
  { name: "iPhone SE 375×667", project: "iphone-webkit", viewport: { width: 375, height: 667 }, safe: "&safeTop=20&safeBottom=0" },
  { name: "Android 360×740", project: "android-chromium", viewport: { width: 360, height: 740 }, safe: "&safeTop=24&safeBottom=16" },
];
const SCALES = [1, 1.3];

async function voteSheet(page: Page, extra: string) {
  await openPhone(page, "governance", "light", `&unlock=pin-nobio${extra}`);
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await page.getByTestId("proposal-row-dash-incubator-nov").tap();
  await page.getByTestId("proposal-vote").tap();
  await page.getByTestId("vote-sheet").waitFor();
}

async function pinStep(page: Page, pad: string) {
  await page.getByTestId(`${pad}-pin-step`).waitFor();
  await settle(page);
  // The step arms before it takes a key (a double tap on the primary types nothing).
  await expect(page.getByTestId(`${pad}-pin-key-1`)).toBeEnabled();
}

for (const size of SIZES)
  for (const scale of SCALES)
    test.describe(`${size.name}, text ×${scale}`, () => {
      test.beforeEach(async ({ page }, info) => {
        test.skip(info.project.name !== size.project, `${size.project} only`);
        await page.setViewportSize(size.viewport);
        await page.clock.setFixedTime(FIXTURE_NOW);
      });
      const extra = `${size.safe}${scale === 1 ? "" : `&textScale=${scale}`}`;

      test("a vote: choice first, then the PIN step whole on screen; the last digit votes", async ({ page }) => {
        await voteSheet(page, extra);
        await expect(page.getByTestId("vote-pin-keys")).toHaveCount(0);
        await page.getByTestId("vote-outcome-yes").tap();
        await expectWhole(page.getByTestId("vote-send"));
        await page.getByTestId("vote-send").tap();
        await pinStep(page, "vote");
        // The form and its footer gave way: the pad is the sheet.
        await expect(page.getByTestId("vote-outcome")).toBeHidden();
        await expect(page.getByTestId("vote-send")).toBeHidden();
        await expectWhole(page.getByTestId("vote-pin"));
        await expectWhole(page.getByTestId("vote-pin-back"));
        await expectOnePad(page, "vote-pin");
        expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "authorize").length)).toBe(0);
        await enterPin(page, "vote-pin", PIN);
        await expect(page.getByTestId("vote-result-title")).toBeVisible({ timeout: 15_000 });
        expect(await page.evaluate(() => window.__dwFixture!.calls.includes("governance_vote"))).toBe(true);
      });

      test("a username vote's PIN step is whole on screen", async ({ page }) => {
        await openPhone(page, "names-vote-mixed", "light", `&unlock=pin-nobio${extra}`);
        await fromMore(page, "masternodes");
        await page.getByTestId("masternodes-tabs-names").tap();
        await page.getByTestId("name-row-a11ce").tap();
        await page.getByTestId("name-vote").tap();
        await page.getByTestId("name-vote-sheet").waitFor();
        await page.getByTestId("name-choice-abstain").tap();
        await page.getByTestId("name-vote-send").tap();
        await pinStep(page, "name-vote");
        await expectWhole(page.getByTestId("name-vote-pin"));
        await expectWhole(page.getByTestId("name-vote-pin-back"));
      });

      test("a masternode's key change: its PIN step is whole on screen", async ({ page }) => {
        await openPhone(page, "mn-list", "light", `&unlock=pin-nobio${extra}`);
        await fromMore(page, "masternodes");
        await page.getByTestId(`mn-row-${HOME}`).tap();
        await page.getByTestId("mn-change-keys").tap();
        await page.getByTestId("mn-change-keys-sheet").waitFor();
        await page.getByTestId("mn-change-operator-keychain").tap();
        await page.getByTestId("mn-change-send").scrollIntoViewIfNeeded();
        await page.getByTestId("mn-change-send").tap();
        await pinStep(page, "mn-change");
        await expectWhole(page.getByTestId("mn-change-pin"));
        await expectWhole(page.getByTestId("mn-change-pin-back"));
      });
    });

test.describe("the PIN step", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(FIXTURE_NOW);
  });

  test("Back returns to the choice and drops what was typed; closing the sheet from the step asks nothing", async ({ page }) => {
    await voteSheet(page, "");
    await page.getByTestId("vote-outcome-no").tap();
    await page.getByTestId("vote-send").tap();
    await pinStep(page, "vote");
    await enterPin(page, "vote-pin", "123");
    await expect(page.getByTestId("vote-pin-dots")).toHaveAttribute("data-count", "3");
    await page.getByTestId("vote-pin-back").tap();
    await expect(page.getByTestId("vote-pin-step")).toHaveCount(0);
    await expect(page.getByTestId("vote-outcome-no")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("vote-send")).toBeEnabled();
    await page.getByTestId("vote-send").tap();
    await pinStep(page, "vote");
    await expect(page.getByTestId("vote-pin-dots")).toHaveAttribute("data-count", "0");
    // The sheet's close works from the step: nothing is being checked.
    await page.getByTestId("vote-sheet").locator(".sheet-close").tap();
    await expect(page.getByTestId("vote-sheet")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "authorize" || c === "governance_vote").length)).toBe(0);
  });

  test("a masternode operation's sheet closes from its PIN step and sends nothing; Back leaves no refusal behind", async ({ page }) => {
    await openPhone(page, "mn-list", "light", "&unlock=pin-nobio");
    await fromMore(page, "masternodes");
    await page.getByTestId(`mn-row-${HOME}`).tap();
    await page.getByTestId("mn-change-keys").tap();
    const sheet = page.getByTestId("mn-change-keys-sheet");
    await sheet.waitFor();
    await page.getByTestId("mn-change-operator-keychain").tap();
    await page.getByTestId("mn-change-send").scrollIntoViewIfNeeded();
    await page.getByTestId("mn-change-send").tap();
    await pinStep(page, "mn-change");
    await enterPin(page, "mn-change-pin", "000000");
    await expect(page.getByTestId("mn-change-pin-status")).toHaveText(/^Wrong PIN/);
    await page.getByTestId("mn-change-pin-back").tap();
    await expect(page.getByTestId("mn-change-pin-step")).toHaveCount(0);
    await expect(page.getByTestId("mn-change-error")).toBeEmpty();
    await page.getByTestId("mn-change-send").tap();
    await pinStep(page, "mn-change");
    await sheet.locator(".sheet-close").tap();
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c.startsWith("mn_update")).length)).toBe(0);
  });

  test("a wrong PIN says so in the step's reserved line; nothing moves", async ({ page }) => {
    await voteSheet(page, "");
    await page.getByTestId("vote-outcome-yes").tap();
    await page.getByTestId("vote-send").tap();
    await pinStep(page, "vote");
    const keys = await boxOf(page.getByTestId("vote-pin-keys"));
    const sheet = await boxOf(page.getByTestId("vote-sheet"));
    await enterPin(page, "vote-pin", "000000");
    await expect(page.getByTestId("vote-pin-status")).toHaveText(/^Wrong PIN · \d+ tries left$/);
    expect(await boxOf(page.getByTestId("vote-pin-keys"))).toEqual(keys);
    expect(await boxOf(page.getByTestId("vote-sheet"))).toEqual(sheet);
    await enterPin(page, "vote-pin", PIN);
    await expect(page.getByTestId("vote-result-title")).toBeVisible({ timeout: 15_000 });
  });
});
