import { expect, test, type Page } from "@playwright/test";
import { openPhone } from "./phone";

// Paste on a phone asks for no keyboard: an address pasted into Send's recipient resolves and the amount's own
// keypad follows, the address field never focused (Android kept its keyboard up over the keypad when it was).
// Only the focus order can be checked here; the keyboard itself is the device's.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";

async function clipboard(page: Page, text: string) {
  await page.addInitScript((t) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => t, writeText: async () => {} } });
    const w = window as unknown as { __focus: string[] };
    w.__focus = [];
    document.addEventListener("focusin", (e) => w.__focus.push((e.target as HTMLElement).dataset?.testid ?? (e.target as HTMLElement).tagName), true);
  }, text);
}

const focusLog = (page: Page) => page.evaluate(() => (window as unknown as { __focus: string[] }).__focus);

for (const os of ["android", "ios"] as const)
  test(`Send: an address pasted resolves with the address field never focused (${os})`, async ({ page }, info) => {
    test.skip(info.project.name !== (os === "android" ? "android-chromium" : "iphone-chromium"));
    await clipboard(page, ADDRESS);
    await openPhone(page, "funded", "light", "", os);
    await page.getByTestId("tab-money").tap();
    await page.getByTestId("money-send").tap();
    await page.getByTestId("pay-paste").waitFor();
    const before = (await focusLog(page)).length;
    await page.getByTestId("pay-paste").tap();
    await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
    await page.waitForTimeout(300);
    expect((await focusLog(page)).slice(before)).not.toContain("pay-address");
  });

test("Connect an app: a link pasted leaves the field unfocused on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "android-chromium");
  await clipboard(page, "dashpay://connect?x=1");
  await openPhone(page, "dashpay-registered", "light", "", "android");
  const { fromMore } = await import("./phone");
  await fromMore(page, "profile");
  await page.getByTestId("profile-connect-app").tap();
  const before = (await focusLog(page)).length;
  await page.getByTestId("connect-app-paste").tap();
  await expect(page.getByTestId("connect-app-input")).toHaveValue(/dashpay:\/\/connect/);
  await page.waitForTimeout(300);
  expect((await focusLog(page)).slice(before)).not.toContain("connect-app-input");
});
