import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { authorize, fontsReady, THEMES, type Theme } from "../helpers";
import { expectSameParts, partBoxes } from "./moneyGeometry";
import { openPhone, settle } from "./phone";

// The phone's Transfer: Max from Shielded over more notes than one transition takes fills the whole
// balance less every transition's fee; To shows what arrives; the review shows the one fee; From says
// what Max can take of a balance too split for eight transitions.

/** The fixture's fee of a withdrawal spending `notes` notes (fixture/shielded.ts, protocol 13): proof
 * verification, each action's processing and storage, and the withdrawal document. */
const fee = (notes: number) => 100_000_000n + 31_425_600n * BigInt(Math.max(notes, 2)) + 112_340_000n;
const WHOLE = (750_000_000_000n - fee(6) - fee(3)) / 1000n;

async function shot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.DW_SHOTS;
  if (dir) {
    await fontsReady(page);
    await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` });
  }
}

async function fromShielded(page: Page, scenario: string, theme: Theme, info: TestInfo, extra = "") {
  await openPhone(page, scenario, theme, extra, info.project.name.startsWith("android") ? "android" : "ios");
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").tap();
  await page.getByTestId("transfer-picker-shielded").tap();
  await expect(page.getByTestId("transfer-from")).toHaveAttribute("data-pool", "shielded");
  await expect(page.getByTestId("transfer-to")).toHaveAttribute("data-pool", "core");
}

for (const theme of THEMES) {
  test(`Max from Shielded fills the whole balance less every transition's fee (${theme})`, async ({ page }, info) => {
    await fromShielded(page, "shielded-nine-notes", theme, info);
    await expect(page.getByTestId("transfer-from")).toContainText("7.50");
    await expect(page.getByTestId("transfer-from")).not.toContainText(" of ");
    await shot(page, info, `${theme}-form`);
    await page.getByTestId("transfer-max").tap();
    await expect(page.getByTestId("transfer-amount")).toHaveValue((Number(WHOLE) / 1e8).toFixed(8));
    await expect(page.getByTestId("transfer-to")).toContainText("+7.49");
    await expect(page.getByTestId("transfer-fee")).toBeVisible();
    await shot(page, info, `${theme}-max`);
    await page.getByTestId("transfer-continue").tap();
    await expect(page.getByTestId("shielded-quote")).toBeVisible();
    await shot(page, info, `${theme}-review`);
    if (theme === "light") {
      await authorize(page, page.getByTestId("shielded-go"));
      await expect(page.getByTestId("shielded-outcome-title")).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves?.every((m) => m.steps.every((s) => s.done)))).toBe(true);
      await shot(page, info, `${theme}-done`);
    }
  });

  test(`From says what Max can take of a balance too split for eight transitions (${theme})`, async ({ page }, info) => {
    await fromShielded(page, "shielded-many-notes", theme, info);
    await expect(page.getByTestId("transfer-from")).toContainText(/\d\.\d+ of 6\.60/);
    await shot(page, info, `${theme}-of`);
  });
}

/** The sheet's parts: the ends, the amount row, the fee line and Continue. */
const PARTS = {
  from: '[data-testid="transfer-from"]',
  fromFigure: '[data-testid="transfer-from"] .transfer-end-balance',
  to: '[data-testid="transfer-to"]',
  amount: ".ph-amount-row",
  go: '[data-testid="transfer-continue"]',
};
const sheet = (page: Page) => page.getByTestId("transfer-sheet");

for (const scale of ["1", "1.3"])
  test(`From with and without "X of Y", empty and after Max: no part of the sheet moves (text scale ${scale})`, async ({ page }, info) => {
    const states: Record<string, Awaited<ReturnType<typeof partBoxes>>> = {};
    for (const scenario of ["shielded-nine-notes", "shielded-many-notes"]) {
      await fromShielded(page, scenario, "light", info, `&textScale=${scale}`);
      await settle(page);
      states[`${scenario} empty`] = await partBoxes(sheet(page), PARTS);
      await page.getByTestId("transfer-max").tap();
      await expect(page.getByTestId("transfer-continue")).toBeEnabled();
      await settle(page);
      states[`${scenario} max`] = await partBoxes(sheet(page), PARTS);
    }
    await expect(page.getByTestId("transfer-from")).toContainText(" of ");
    // With "X of Y" and without, empty and after Max: every part the same box. The figure's own box is
    // as wide as its words, on the same line and height.
    const frame = (s: (typeof states)[string]) => ({ ...s, fromFigure: s.fromFigure && { ...s.fromFigure, x: 0, width: 0 } });
    const [first, ...rest] = Object.values(states);
    for (const s of rest) expectSameParts(frame(first), frame(s));
  });

/** The Transfer sheet's walk (transfer-geometry.spec.ts) from Shielded, with "X of Y" in From. */
const WALK = {
  sheet: '[data-testid="transfer-sheet"]',
  ends: ".transfer-ends",
  from: '[data-testid="transfer-from"]',
  to: '[data-testid="transfer-to"]',
  swap: ".transfer-swap",
  amount: ".ph-amount-row",
  fee: '[data-testid="transfer-fee"]',
  go: '[data-testid="transfer-continue"]',
};

for (const scale of ["1", "1.3"])
  test(`with "X of Y" in From, nothing moves from empty to Max and on, nor when swapped (text scale ${scale})`, async ({ page }, info) => {
    await fromShielded(page, "shielded-many-notes", "light", info, `&textScale=${scale}`);
    await page.getByTestId("amount-keypad").waitFor();
    await settle(page);
    await expect(page.getByTestId("transfer-from")).toContainText(" of ");
    const parts = () => partBoxes(page.locator("body"), WALK);
    const key = async (text: string) => {
      for (const k of text) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
      await settle(page);
    };
    const clear = async () => {
      await page.getByTestId("transfer-amount").fill("");
      await settle(page);
    };
    const empty = await parts();
    for (const step of [
      () => key("1"),
      async () => (await clear(), await page.getByTestId("transfer-max").tap(), await expect(page.getByTestId("transfer-max")).toHaveAttribute("aria-pressed", "true"), await settle(page)),
      async () => (await clear(), await key("0.12345678")),
      async () => (await clear(), await key("99")),
    ]) {
      await step();
      await expect(page.getByTestId("transfer-fee")).toHaveText(/\S/);
      await settle(page);
      expectSameParts(empty, await parts());
    }
    await clear();
    await page.locator(".transfer-swap").tap();
    await settle(page);
    expectSameParts(empty, await parts());
  });

test("Home's row for a move left to finish says where the rest goes, on one line", async ({ page }, info) => {
  await fromShielded(page, "shielded-nine-notes-stops", "light", info);
  await page.getByTestId("transfer-max").tap();
  await page.getByTestId("transfer-continue").tap();
  await expect(page.getByTestId("shielded-quote")).toBeVisible();
  await authorize(page, page.getByTestId("shielded-go"));
  const row = page.getByTestId("shielded-move-needsUser");
  await expect(row).toBeVisible();
  const address = await page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves![0].address);
  await expect(page.getByTestId("shielded-move-needsUser-to")).toHaveAttribute("title", address);
  await settle(page);
  const caption = await row.locator(".home-notice-caption").evaluate((el) => {
    const style = getComputedStyle(el);
    const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.4;
    return { height: el.getBoundingClientRect().height, line, over: el.scrollWidth - el.clientWidth };
  });
  expect(caption.height, "one line").toBeLessThanOrEqual(caption.line * 1.25);
  expect(caption.over, "nothing cut off").toBeLessThanOrEqual(0);
  await shot(page, info, "light-home-move-to");
});
