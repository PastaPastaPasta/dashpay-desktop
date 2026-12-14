import { expect, test, type Page } from "@playwright/test";
import { fromMore, openActivity, openPhone, settle, tab } from "./phone";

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

test("My profile's credit balance: short on its row, the whole amount in its sheet (C-18)", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "", os(test.info().project.name));
  await page.evaluate(() => {
    window.__dwFixture!.world.dashpay.identities[0].balance = "184512345678";
  });
  await fromMore(page, "profile");
  const row = page.getByTestId("profile-balance-row");
  await expect(row).toContainText(/1\.8[45]/);
  check([{ where: "profile row", text: (await row.locator("bdi").first().textContent()) ?? "", row: false }]);
  await row.tap();
  await expect(page.getByTestId("profile-balance-row-sheet").getByTestId("profile-credits-figure")).toContainText("1.84512345 tDASH");
});

// A review the user confirms states the figure that is submitted: its rows are exact, never the short form a
// list uses (funds review 77c4f2d28: the proposal review read "12.35" for 12.34567891 per payment).
test("a proposal's review states its payments exactly", async ({ page }) => {
  await openPhone(page, "governance", "light", "", os(test.info().project.name));
  await fromMore(page, "masternodes");
  await page.getByTestId("masternodes-tabs-governance").tap();
  await page.getByTestId("governance-create").tap();
  await page.getByTestId("create-name").fill("desktop-translations");
  await page.getByTestId("create-url").fill("https://www.dashcentral.org/p/desktop-translations");
  await page.getByTestId("create-continue").tap();
  await expect(page.getByTestId("create-step-2")).toBeVisible();
  await page.getByTestId("create-count").tap();
  await page.getByTestId("create-count-3").tap();
  await page.getByTestId("create-amount").fill("12.34567891");
  await page.getByTestId("create-continue").tap();
  const payments = page.getByTestId("create-review-payments");
  await expect(payments).toBeVisible();
  // Each payment and their sum, every duff: 12.34567891 × 3 = 37.03703673.
  await expect(payments).toContainText("12.34567891");
  await expect(payments).toContainText("37.03703673");
});
