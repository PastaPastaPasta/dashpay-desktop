import { expect, test, type Page } from "@playwright/test";
import { fromMore, giftSignInOnPhone, openActivity, openGiftOnPhone, openPhone, settle, tab } from "./phone";

// The figures rule on a phone (format/amount.ts `short`): a list or a row never prints more than
// four decimals, and never "0.00" for an amount that is not zero (A-07, B-21, C-12). Scanned over
// the fixture's worlds: Home's history and balances, Activity, a contact's activity.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

/** `row`: a transaction's figure, never zero; a balance may be. */
type Figure = { where: string; text: string; row: boolean };

async function figures(page: Page, where: string): Promise<Figure[]> {
  const read = (sel: string) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent ?? ""));
  const rows = await read(".tx-row-amount");
  const balances = await read("[data-testid='hero-breakdown'] .amount-number");
  return [...rows.map((text) => ({ where, text, row: true })), ...balances.map((text) => ({ where, text, row: false }))];
}

/** The digits of a figure: isolates, word joiners, signs, separators and the bound dropped. */
const digits = (text: string) => text.replace(/[⁦-⁩⁠  \s+−<-]/g, "");

function check(list: Figure[]) {
  expect(list.length, "figures measured").toBeGreaterThan(0);
  for (const { where, text, row } of list) {
    const d = digits(text);
    const decimals = d.includes(".") ? d.split(".")[1].replace(/\D.*$/, "").length : 0;
    expect(decimals, `${where}: "${text}"`).toBeLessThanOrEqual(4);
    expect(text, `${where}: a hyphen-minus`).not.toMatch(/^[⁦]?-/);
    if (row) expect(d, `${where}: "${text}" reads zero`).not.toMatch(/^0\.0+$/);
  }
}

for (const scenario of ["funded", "coinjoin-held", "shielded-bounded", "dashpay-registered", "catching-up-payment"])
  test(`${scenario}: Home and Activity figures are short`, async ({ page }) => {
    await openPhone(page, scenario, "light", "", os(test.info().project.name));
    await page.getByTestId("hero").waitFor();
    await settle(page);
    const home = await figures(page, `${scenario} Home`);
    await openActivity(page);
    await settle(page);
    check([...home, ...(await figures(page, `${scenario} Activity`))]);
  });

test("a contact's activity figures are short (C-12)", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "", os(test.info().project.name));
  await tab(page, "contacts");
  await page.getByTestId("contact-row").filter({ hasText: "Bob" }).first().tap();
  await page.locator("#contact-detail-name").waitFor();
  await settle(page);
  check(await figures(page, "contact"));
});

/** Every figure inside the lines `selectors` match (several may share a line): at most four decimals
 * for Dash, two for a currency, and a minus that is U+2212, never a hyphen. */
async function lineFigures(page: Page, where: string, selectors: string[]) {
  const texts = await page.locator(selectors.join(", ")).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent ?? ""));
  expect(texts.length, `${where}: lines measured`).toBeGreaterThan(0);
  for (const text of texts) {
    for (const m of text.matchAll(/(\$|€|£)?\d[\d,]*\.(\d+)/g)) expect(m[2].length, `${where}: "${text}"`).toBeLessThanOrEqual(m[1] ? 2 : 4);
    expect(text, `${where}: a hyphen-minus before a figure`).not.toMatch(/(^|\s)-\s?[$€£\d]/);
  }
}

test("CoinJoin's figures are short: what it holds, what Mix may take, the progress", async ({ page }) => {
  await openPhone(page, "tools-coinjoin", "light", "&coinjoin=on", os(test.info().project.name));
  await tab(page, "more");
  await page.getByTestId("more-coinJoin").tap();
  await page.getByTestId("coinjoin-status").waitFor();
  await settle(page);
  await lineFigures(page, "CoinJoin", ['[data-testid="coinjoin-in-amount"]', '[data-testid="mix-amount-line"]', ".coinjoin-status .coinjoin-progress-row", ".coinjoin-status .coinjoin-mixed"]);
});

test("Swap's sell caption is short: what can go and what is pending", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet", os(test.info().project.name));
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-swap").tap();
  await page.getByTestId("dex-start-sell").tap();
  await page.getByTestId("dex-sell-external-available").waitFor();
  await settle(page);
  await lineFigures(page, "Swap", ['[data-testid="dex-sell-external-available"]']);
});

test("a gift card purchase's saving reads with a real minus, its figures to the cent", async ({ page }) => {
  await openPhone(page, "funded", "light", "&network=mainnet", os(test.info().project.name));
  await fromMore(page, "settings-advanced");
  await page.getByTestId("settings-gift-cards-piggycards").check();
  await page.getByTestId("compact-back").tap();
  await fromMore(page, "explore-spend");
  await giftSignInOnPhone(page);
  await openGiftOnPhone(page, "hudson market");
  await page.getByTestId("gift-amount-2500").tap();
  await page.getByTestId("gift-summary").waitFor();
  await lineFigures(page, "gift purchase", ['[data-testid="gift-summary"] dd']);
  await expect(page.getByTestId("gift-summary")).toContainText("−$");
});
