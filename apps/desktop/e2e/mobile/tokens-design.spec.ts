import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { IDENTITY } from "../../src/fixture/dashpay";
import { TOKEN } from "../../src/fixture/tokens";
import { THEMES, trackPageErrors, type Theme } from "../helpers";
import { fromMore, horizontalOverflow, openPhone, settle } from "./phone";

// Profile ▸ Tokens on a phone, on the shared phone specs: the list a grouped card with Add token its
// last row; a token's sheet its balances, a Details row and its transfers on one left edge, the ids
// behind Details, each on one line with copy; a failed read one line and one Try again; Send on the
// amount row and its keypad; Cancel the header's × alone. `DW_SHOTS_DIR` writes each state.

const shots = process.env.DW_SHOTS_DIR;

async function shot(page: Page, info: TestInfo, theme: Theme, state: string) {
  if (!shots) return;
  await settle(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-${theme}-${state}.png` });
}

async function openTokens(page: Page, scenario: string, theme: Theme) {
  const errors = trackPageErrors(page);
  await openPhone(page, scenario, theme);
  await fromMore(page, "profile");
  await page.getByTestId("profile-tokens-row").tap();
  return errors;
}

const SHIELDED_TO = "tdash1" + "q9".repeat(36);

/** The clipboard Paste reads holds `text`. */
async function clipboardHolds(page: Page, text: string) {
  await page.addInitScript((value) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => value, writeText: async () => {} } });
  }, text);
}

const row = (page: Page, token: string) => page.locator(`[data-testid=tokens-row][data-token="${token}"]`);
/** Where an element's text starts: its box's left edge past its padding. */
const left = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));

for (const theme of THEMES) {
  test(`tokens ${theme}: the list is one grouped card, Add token its last row, no chip`, async ({ page }, info) => {
    const errors = await openTokens(page, "dashpay-tokens", theme);
    const group = page.getByTestId("tokens-group");
    await expect(group.getByTestId("tokens-row")).toHaveCount(3);
    await expect(group.getByTestId("tokens-add")).toBeVisible();
    await expect(row(page, TOKEN.loyalty)).not.toContainText("Added");
    await expect(page.locator(".identity-badge")).toHaveCount(0);
    await settle(page);
    const card = (await group.boundingBox())!;
    const add = (await page.getByTestId("tokens-add").boundingBox())!;
    expect(Math.abs(add.y + add.height - (card.y + card.height))).toBeLessThanOrEqual(1);
    expect(Math.abs(add.width - card.width)).toBeLessThanOrEqual(1);
    expect(await horizontalOverflow(page)).toEqual([]);
    await shot(page, info, theme, "tokens-list");

    await row(page, TOKEN.gem).tap();
    const sheet = page.getByTestId("token-sheet");
    await expect(sheet.getByTestId("token-shielded-balance")).toContainText("765.25");
    await expect(sheet.getByTestId("token-id")).toHaveCount(0);
    await expect(sheet.getByTestId("token-contract")).toHaveCount(0);
    await expect(sheet.getByTestId("token-decimals")).toHaveCount(0);
    await expect(sheet.getByTestId("token-close")).toBeHidden();
    await expect(sheet.getByTestId("tokens-transfer")).toHaveCount(3);
    await settle(page);
    const edge = await left(page, "[data-testid=token-sheet] .tokens-facts .ph-item-title");
    expect(Math.abs((await left(page, "[data-testid=token-sheet] .tokens-history-title")) - edge)).toBeLessThanOrEqual(1);
    expect(Math.abs((await left(page, "[data-testid=token-sheet] .tokens-transfer .profile-row-title")) - edge)).toBeLessThanOrEqual(1);
    expect(Math.abs((await left(page, "[data-testid=token-details] .details-sheet-row-label")) - edge)).toBeLessThanOrEqual(1);
    const who = sheet.getByTestId("tokens-transfer").first().locator(".address-line");
    const line = await who.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await who.boundingBox())!.height).toBeLessThan(line * 1.5);
    await shot(page, info, theme, "token-sheet");

    await sheet.getByTestId("token-details").tap();
    const details = page.getByTestId("token-details-sheet");
    await expect(details).toBeVisible();
    await settle(page);
    for (const id of ["token-identity-id", "token-id", "token-contract"]) {
      const value = details.getByTestId(id).locator(".address-line");
      await expect(value).toBeVisible();
      const height = (await value.boundingBox())!.height;
      expect(height, id).toBeLessThan(line * 1.5);
      await expect(details.getByTestId(id).getByRole("button", { name: /copy/i })).toBeVisible();
    }
    await expect(details.getByTestId("token-decimals")).toHaveText(/8/);
    await expect(details.getByTestId("token-listed")).toContainText("Default token");
    expect(await horizontalOverflow(page)).toEqual([]);
    await shot(page, info, theme, "token-details");
    expect(errors).toEqual([]);
  });

  test(`tokens ${theme}: a failed read is one line and one Try again the sheet's width`, async ({ page }, info) => {
    const errors = await openTokens(page, "dashpay-tokens-error", theme);
    const error = page.getByTestId("tokens-error");
    await expect(error.getByRole("alert")).toHaveText("Couldn't load tokens.");
    await expect(page.getByTestId("profile-tokens").getByRole("button")).toHaveCount(1);
    await expect(page.getByTestId("tokens-add")).toHaveCount(0);
    await settle(page);
    const retry = (await page.getByTestId("tokens-retry").boundingBox())!;
    expect(Math.abs(retry.width - (await error.boundingBox())!.width)).toBeLessThanOrEqual(1);
    await shot(page, info, theme, "tokens-error");
    expect(errors).toEqual([]);
  });

  test(`tokens ${theme}: a failed refresh keeps the list it already shows`, async ({ page }) => {
    await page.clock.install();
    const errors = await openTokens(page, "dashpay-tokens", theme);
    await expect(page.getByTestId("tokens-row")).toHaveCount(3);
    await page.evaluate(() => (window.__dwFixture!.world.tokens!.failBalances = true));
    await page.clock.runFor(31_000);
    await expect(page.getByTestId("profile-tokens")).toHaveAttribute("data-state", "error");
    await expect(page.getByTestId("tokens-row")).toHaveCount(3);
    await expect(page.getByTestId("tokens-add")).toBeVisible();
    await expect(page.getByTestId("tokens-error")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`tokens ${theme}: send takes the recipient with Paste and the amount on the keypad; add has no hint`, async ({ page }, info) => {
    await clipboardHolds(page, SHIELDED_TO);
    const errors = await openTokens(page, "dashpay-tokens", theme);
    await row(page, TOKEN.gem).tap();
    await page.getByTestId("token-send").tap();
    const sheet = page.getByTestId("token-send-sheet");
    await expect(sheet.getByTestId("token-send-source")).toContainText("Shielded");
    await expect(sheet.locator("input[type=radio]")).toHaveCount(0);
    await expect(sheet.locator(".field-hint")).toHaveCount(0);
    await expect(sheet.getByTestId("token-send-paste")).toBeVisible();
    await expect(sheet.locator(".ph-amount-row").getByTestId("token-send-amount")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeHidden();
    await shot(page, info, theme, "token-send");

    // A recipient being typed keeps its field: a valid start of an ID is not the whole ID.
    const recipient = page.getByTestId("token-send-recipient");
    await recipient.fill(SHIELDED_TO);
    await expect(recipient).toBeFocused();
    await expect(page.getByTestId("amount-keypad")).toHaveCount(0);
    await recipient.fill("");
    await sheet.getByTestId("token-send-paste").tap();
    await expect(recipient).toHaveValue(SHIELDED_TO);
    await expect(page.getByTestId("amount-keypad")).toBeVisible();
    for (const key of ["1", "0", "0"]) await page.getByTestId(`amount-key-${key}`).tap();
    await expect(page.getByTestId("token-send-amount")).toHaveValue("100");
    await expect(page.getByTestId("token-send-problem")).toHaveText("");
    await expect(page.getByTestId("token-send-review")).toBeEnabled();
    await shot(page, info, theme, "token-send-keypad");

    await page.getByTestId("token-send-source").tap();
    await page.getByTestId("token-send-source-sheet").getByRole("radio", { name: "Identity" }).tap();
    await expect(page.getByTestId("token-send-recipient")).toHaveAttribute("placeholder", "Identity ID");
    await page.getByTestId("token-send-recipient").fill(IDENTITY.bob);
    await page.getByTestId("token-send-review").tap();
    await expect(page.getByTestId("token-send-review-step")).toBeVisible();
    await page.getByTestId("token-send-sheet-header").locator(".sheet-close").tap();
    await page.getByTestId("token-sheet-header").locator(".sheet-close").tap();

    await page.getByTestId("tokens-add").tap();
    const add = page.getByTestId("token-add-sheet");
    await expect(add.locator(".field-hint")).toHaveCount(0);
    await expect(add.getByTestId("token-add-input")).toHaveAttribute("placeholder", "Token ID");
    await expect(add.getByTestId("token-add-cancel")).toBeHidden();
    await expect(add.getByTestId("token-add-paste")).toBeVisible();
    await shot(page, info, theme, "token-add");
    expect(errors).toEqual([]);
  });
}
