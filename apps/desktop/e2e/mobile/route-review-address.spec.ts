import { expect, test, type Page } from "@playwright/test";
import { openPhone } from "./phone";

// Each takes 20 to 30 s on a loaded runner: the slow budget, not the 30 s default.
test.slow();

// A payment routed from the Shielded balance: its review names who is paid on one line at a phone's text
// size, as Send's review does, shrinking the address a little to fit rather than leaving its last character
// on a line of its own.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

/** How many lines the address in the row `testId` takes. */
const lines = (page: Page, testId: string) =>
  page.getByTestId(testId).locator(".address-line").evaluate((el) => {
    const line = parseFloat(getComputedStyle(el).lineHeight);
    return Math.round(el.getBoundingClientRect().height / line);
  });

for (const [width, height] of [[390, 844], [360, 740]] as const)
  test(`on a ${width} × ${height} phone, the Shielded route's review writes who is paid on one line`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openPhone(page, "fiat-testnet-dashpay", "light", "", os(info.project.name));
    await page.getByTestId("tab-money").tap();
    await page.getByTestId("money-send").tap();
    await page.getByTestId("pay-from-fold").tap();
    await page.getByTestId("pay-from-fold-sheet").waitFor();
    await page.getByText("Shielded balance", { exact: true }).first().tap();
    await page.getByTestId("pay-address").fill(ADDRESS);
    await page.getByTestId("pay-amount").tap();
    for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
    await expect(page.getByTestId("pay-continue")).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId("pay-continue").tap();
    await expect(page.getByTestId("pay-route-sheet")).toBeVisible();
    await expect(page.getByTestId("pay-route-confirm-to")).toContainText(ADDRESS.slice(-6));
    expect(await lines(page, "pay-route-confirm-to")).toBe(1);
  });
