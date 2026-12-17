import { expect, test, type Page } from "./base";
import { authorize } from "../helpers";
import { LONG_NAME, longBob, longGrace, sheetOverruns } from "../sheetFits";
import { openPhone, settle, tab } from "./phone";

// A contact shown by a username of 63 characters, which has nowhere to break: every pay sheet that names it, its title
// and its words, wraps the name inside the sheet and draws it whole. Nothing runs past the sheet or scrolls sideways.

const os = (n: string) => (n.startsWith("android") ? "android" : "ios");
const key = (k: string) => `amount-key-${k === "." ? "point" : k}`;

async function openPay(page: Page, width: number, height: number, scale: string, project: string) {
  await page.setViewportSize({ width, height });
  await openPhone(page, "dashpay-registered", "light", scale === "1" ? "" : `&textScale=${scale}`, os(project));
  await longBob(page);
  await tab(page, "contacts");
  await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").filter({ hasText: LONG_NAME.slice(0, 12) }).first().tap();
  await page.getByTestId("contact-pay").tap();
}

async function typeAmount(page: Page, amount: string) {
  await page.getByTestId("pay-amount").tap().catch(() => undefined);
  for (const k of amount) await page.getByTestId(key(k)).tap();
}

/** Nothing past the sheet; the name drawn whole in it (`where` names a place it shows). */
async function fits(page: Page, where: string) {
  await settle(page);
  expect(await sheetOverruns(page), where).toEqual([]);
  expect(await page.locator(".sheet").last().innerText(), where).toContain(LONG_NAME);
}

for (const [width, height] of [[360, 640], [390, 844]] as const)
  for (const scale of ["1", "1.3"]) {
    test(`from the Dash wallet at ${width} × ${height}, text ${scale}: the review and the result keep the name inside`, async ({ page }, info) => {
      await openPay(page, width, height, scale, info.project.name);
      await typeAmount(page, "0.25");
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      const send = page.getByTestId("pay-confirm-send");
      await expect(send).toBeEnabled({ timeout: 15_000 });
      await fits(page, "review");
      await send.tap();
      await page.getByTestId("pay-result").waitFor();
      await fits(page, "result");
    });
    test(`accepting a contact request with the payment at ${width} × ${height}, text ${scale}: the question keeps the name inside`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await openPhone(page, "dashpay-registered", "light", scale === "1" ? "" : `&textScale=${scale}`, os(info.project.name));
      await longGrace(page);
      await page.getByTestId("shortcut-send").tap();
      await page.getByTestId("pay-address").tap();
      await page.getByTestId("pay-picker-row").filter({ hasText: LONG_NAME.slice(0, 12) }).first().tap();
      await typeAmount(page, "0.02");
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await page.getByTestId("pay-confirm-accept").waitFor({ timeout: 20_000 });
      await fits(page, "accept review");
    });
    for (const end of ["sent", "notSent", "pending"] as const)
      test(`from the Platform balance, ${end}, at ${width} × ${height}, text ${scale}: the confirm and the result keep the name inside`, async ({ page }, info) => {
        await openPay(page, width, height, scale, info.project.name);
        await page.getByTestId("pay-from-fold").tap();
        await page.getByTestId("pay-from-platform").tap();
        await typeAmount(page, "0.1");
        await page.getByTestId("pay-continue").tap();
        await page.getByTestId("pay-balance-go").waitFor();
        await fits(page, "confirm");
        await page.evaluate((e) => (window.__dwFixture!.world.pending.platform!.nextPayout = e), end);
        await authorize(page, page.getByTestId("pay-balance-go"));
        await page.getByTestId("pay-balance-outcome-title").waitFor();
        await fits(page, end);
      });
  }
