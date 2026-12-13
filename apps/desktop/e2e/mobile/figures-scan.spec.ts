import { expect, test, type Page } from "@playwright/test";
import { openActivity, openPhone, settle, tab } from "./phone";

// The figures rule on a phone (format/amount.ts `short`): a list or a row never prints more than
// four decimals, and never "0.00" for an amount that is not zero (A-07, B-21, C-12). Scanned over
// the fixture's worlds: Home's history and balances, Activity, a contact's activity.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

/** `row`: a transaction's figure, never zero; a balance may be. `exact`: a figure the rule prints
 * exactly (a payment's own amount and fee on its result): any decimals, still no hyphen-minus. */
type Figure = { where: string; text: string; row: boolean; exact?: boolean };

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
  for (const { where, text, row, exact } of list) {
    const d = digits(text);
    const decimals = d.includes(".") ? d.split(".")[1].replace(/\D.*$/, "").length : 0;
    if (!exact) expect(decimals, `${where}: "${text}"`).toBeLessThanOrEqual(4);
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

/** The figures under `root` matching `sel`, as shown. */
async function read(page: Page, sel: string, where: string, extra: Partial<Figure> = {}): Promise<Figure[]> {
  const texts = await page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent ?? ""));
  return texts.map((text) => ({ where, text, row: true, ...extra }));
}

test("Receive's requests and a request's sheet: short figures", async ({ page }) => {
  await page.addInitScript(() => void (navigator.share = async () => undefined));
  await openPhone(page, "fiat-testnet-dash-only", "light", "", os(test.info().project.name));
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-receive").tap();
  await page.getByTestId("receive-qr").waitFor();
  await page.getByTestId("request-fold").tap();
  await page.getByTestId("request-amount").tap();
  for (const k of "0.12345678") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await expect(page.getByTestId("request-create")).toBeEnabled();
  await page.getByTestId("request-create").tap();
  await page.getByTestId("request-qr").waitFor();
  await settle(page);
  const ask = await read(page, "[data-testid='request-ask'] .amount-number", "request sheet");
  await page.getByTestId("request-sheet").getByRole("button", { name: "Close" }).tap();
  await page.getByTestId("requests-rows").waitFor();
  await settle(page);
  check([...ask, ...(await read(page, "[data-testid='requests-rows'] .request-row-amount .amount-number", "requests"))]);
});

test("Send's result: its own amount and fee exactly, no hyphen-minus, never a zero", async ({ page }) => {
  await openPhone(page, "fiat-testnet-dashpay", "light", "", os(test.info().project.name));
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-send").tap();
  await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
  for (const k of "0.25") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await page.getByTestId("pay-fee-line").waitFor();
  await page.getByTestId("pay-continue").tap();
  await expect(page.getByTestId("pay-confirm-send")).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("pay-confirm-send").tap();
  await page.getByTestId("pay-result").waitFor();
  await settle(page);
  check(await read(page, "[data-testid='pay-result'] .result-amount .amount-number", "sent", { exact: true }));
});
