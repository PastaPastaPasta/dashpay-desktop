import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { HOME } from "../../src/fixture/masternodes";
import { fromMore, openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";
import { expectOnePad } from "./geometry";
import { boxOf, expectWhole } from "./reach";
import { capOf, changeAtPress, grantAsks, lineDuffs, recordGrants } from "./grant-line";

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

async function createReview(page: Page) {
  await openPhone(page, "governance", "light", "&unlock=pin-nobio");
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await page.getByTestId("governance-create").tap();
  await page.getByTestId("create-name").fill("desktop-translations");
  await page.getByTestId("create-url").fill("https://www.dashcentral.org/p/desktop-translations");
  await page.getByTestId("create-continue").tap();
  await page.getByTestId("create-amount").fill("10");
  await page.getByTestId("create-continue").tap();
  await expect(page.getByTestId("create-review-total")).toBeVisible();
}

async function registerReview(page: Page) {
  await openPhone(page, "reg", "light", "&unlock=pin-nobio");
  await fromMore(page, "masternodes");
  await page.getByTestId("mn-set-up").tap();
  await page.getByTestId("reg-step-type").waitFor();
  await page.getByTestId("reg-continue").tap();
  await page.getByTestId("reg-step-collateral").waitFor();
  await page.getByTestId("reg-continue").tap();
  await page.getByTestId("reg-operator-key").fill("ab".repeat(48));
  await page.getByTestId("reg-service").fill("1.2.3.20:19999");
  await page.getByTestId("reg-continue").tap();
  await page.getByTestId("reg-owner").waitFor();
  await page.getByTestId("reg-continue").tap();
  await expect(page.getByTestId("reg-review-total")).toBeVisible();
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

  test("the vote cast is the choice the step opened on: No, Back, then Yes votes Yes, once", async ({ page }) => {
    await voteSheet(page, "");
    const before = await page.evaluate(() => JSON.stringify(window.__dwFixture!.world.governance.votes));
    await page.getByTestId("vote-outcome-no").tap();
    await page.getByTestId("vote-send").tap();
    await pinStep(page, "vote");
    await page.getByTestId("vote-pin-back").tap();
    await page.getByTestId("vote-outcome-yes").tap();
    await expect(page.getByTestId("vote-outcome-yes")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("vote-send").tap();
    await pinStep(page, "vote");
    await enterPin(page, "vote-pin", PIN);
    await expect(page.getByTestId("vote-result-title")).toBeVisible({ timeout: 15_000 });
    // What the fixture recorded: every vote this press cast.
    const cast = await page.evaluate((before) => {
      const was = JSON.parse(before) as Record<string, Record<string, { outcome: string; time: number }>>;
      const now = window.__dwFixture!.world.governance.votes as Record<string, Record<string, { outcome: string; time: number }>>;
      return Object.entries(now).flatMap(([hash, byNode]) => Object.entries(byNode).filter(([mn, v]) => JSON.stringify(was[hash]?.[mn]) !== JSON.stringify(v)).map(([, v]) => v.outcome));
    }, before);
    expect(cast.length).toBeGreaterThan(0);
    expect(cast.every((o) => o === "yes"), `cast ${cast.join(",")}`).toBe(true);
    const counts = await page.evaluate(() => ({ authorize: window.__dwFixture!.calls.filter((c) => c === "authorize").length, vote: window.__dwFixture!.calls.filter((c) => c === "governance_vote").length }));
    expect(counts).toEqual({ authorize: 1, vote: 1 });
  });

  test("Create a proposal: its PIN step's line is the review's total, as the review words it", async ({ page }) => {
    await createReview(page);
    const total = page.getByTestId("create-review-total");
    await expect(total).toBeVisible();
    const shown = `${(await total.locator(".detail-label").innerText()).trim()} ${(await total.locator(".detail-value").textContent())!.replace(/\s+/g, " ").trim()}`;
    expect(shown).toMatch(/^You pay 1\.00000227 tDASH$/);
    await page.getByTestId("create-pay").tap();
    await pinStep(page, "create");
    await expect(page.getByTestId("create-pin-line")).toHaveText(shown);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "authorize").length)).toBe(0);
    // Read as the grant was asked for: the hidden review's total moving on afterwards, and the
    // step drawing again (a refusal), leave the line as it was.
    const name = await page.getByTestId("create-pin-step").getAttribute("aria-label");
    await total.locator(".detail-value").evaluate((v) => void (v.textContent = "9.99 tDASH"));
    await enterPin(page, "create-pin", "000000");
    await expect(page.getByTestId("create-pin-status")).toHaveText(/Wrong PIN/);
    await expect(page.getByTestId("create-pin-line")).toHaveText(shown);
    await expect(page.getByTestId("create-pin-step")).toHaveAttribute("aria-label", name!);
  });

  test("Create a proposal: the line is the total as pressed, whatever the review shows between the press and the step", async ({ page }) => {
    await createReview(page);
    const total = page.getByTestId("create-review-total");
    const shown = `${(await total.locator(".detail-label").innerText()).trim()} ${(await total.locator(".detail-value").textContent())!.replace(/\s+/g, " ").trim()}`;
    await changeAtPress(page.getByTestId("create-pay"), "9.99");
    await page.getByTestId("create-pay").tap();
    await pinStep(page, "create");
    await expect(total.locator(".detail-value")).toContainText("9.99");
    await expect(page.getByTestId("create-pin-line")).toHaveText(shown);
  });

  // Create a proposal's "You pay" and Register's "Leaves this wallet" are the previewed debit; their
  // grants add MG D29's margin (the engine picks the coins again when it sends): the figure is not
  // yet the cap. Known, and waiting on a decision on those rows.
  for (const sheet of ["create", "reg"] as const)
    test(`${sheet === "create" ? "Create a proposal" : "Register"}: the line's figure is the grant's cap`, async ({ page }, info) => {
      test.fail(true, "the row shows the previewed debit; the grant's cap adds D29's margin: decision pending on that row");
      if (sheet === "create") await createReview(page);
      else await registerReview(page);
      await recordGrants(page);
      await page.getByTestId(sheet === "create" ? "create-pay" : "reg-register").tap();
      await pinStep(page, sheet);
      const line = await page.getByTestId(`${sheet}-pin-line`).innerText();
      await enterPin(page, `${sheet}-pin`, PIN);
      await expect.poll(async () => (await grantAsks(page)).length).toBeGreaterThan(0);
      const [ask] = await grantAsks(page);
      const cap = (ask.args.purposes ?? [ask.args.purpose!]).reduce((sum, p) => sum + capOf(p), 0);
      info.annotations.push({ type: "cap", description: `${line} | cap ${cap} duffs` });
      expect(Math.floor(cap), `"${line}" against the grant's cap`).toBe(lineDuffs(line));
    });

  test("Register: its PIN step's line is the review's total; the sheet does not close while the PIN is checked", async ({ page }) => {
    await registerReview(page);
    const total = page.getByTestId("reg-review-total");
    await expect(total).toBeVisible();
    const shown = `${(await total.locator(".detail-label").innerText()).trim()} ${(await total.locator(".detail-value").textContent())!.replace(/\s+/g, " ").trim()}`;
    expect(shown).toMatch(/^Leaves this wallet \d/);
    await page.getByTestId("reg-register").tap();
    await pinStep(page, "reg");
    await expect(page.getByTestId("reg-pin-line")).toHaveText(shown);
    // The PIN's answer is held while it is checked: neither the close nor Escape nor Back leaves.
    const sheet = page.getByTestId("reg-sheet");
    const release = await page.evaluateHandle(() => window.__dwFixture!.hold("authorize"));
    await enterPin(page, "reg-pin", PIN);
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "authorize").length)).toBe(1);
    const close = sheet.locator(".sheet-close");
    if (await close.isVisible()) await close.tap({ force: true });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reg-pin-back")).toBeDisabled();
    await settle(page);
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId("reg-pin-step")).toBeVisible();
    await release.evaluate((f) => f());
    await expect(page.getByTestId("reg-done-body")).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "mn_register").length)).toBe(1);
  });

  test("a shared masternode's Sign: its sheet does not close while the PIN is checked, and the PIN's grant signs", async ({ page }) => {
    await openPhone(page, "sh-participant-combined", "light", "&unlock=pin-nobio");
    await fromMore(page, "masternodes");
    await page.getByTestId("mn-page-more").tap();
    await page.getByTestId("mn-page-more-shared").tap();
    await page.getByTestId("sh-in-progress").getByRole("button").first().tap();
    await expect(page.getByTestId("sh-session")).toBeVisible();
    await page.getByTestId("sh-sign").tap();
    const sheet = page.getByTestId("sh-sign-confirm");
    await expect(sheet).toBeVisible();
    await page.getByTestId("sh-sign-go").tap();
    await pinStep(page, "sh-sign-credential");
    // The PIN's answer is held: it is being checked.
    const release = await page.evaluateHandle(() => window.__dwFixture!.hold("authorize"));
    await enterPin(page, "sh-sign-credential-pin", PIN);
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "authorize").length)).toBe(1);
    const close = sheet.locator(".sheet-close");
    if (await close.isVisible()) await close.tap({ force: true });
    await page.keyboard.press("Escape");
    await settle(page);
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId("sh-sign-credential-pin-step")).toBeVisible();
    await release.evaluate((f) => f());
    await expect(sheet).toBeHidden({ timeout: 15_000 });
    await expect(page.getByTestId("sh-row-sendSigned")).toBeVisible();
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "mn_shared_sign").length)).toBe(1);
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
