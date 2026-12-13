import { expect, test } from "@playwright/test";
import { expectReachable, openPhone, tab } from "./phone";

const os = (name: string) => (name === "android-chromium" ? "android" : "ios");

test.describe("DashPay design audit", () => {
  test("C-07 the one picked in Add a contact shows as a sheet whose action is in reach, and closing it keeps the list", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("contacts-add").tap();
    await page.getByTestId("add-contact-search").locator("input").fill("ma");
    const hits = page.getByTestId("add-contact-hit");
    await hits.first().tap();
    const sheet = page.getByTestId("add-contact-candidate-sheet");
    await expect(sheet.locator(".sheet-title")).toHaveText("Mallory");
    await expectReachable(page, sheet.getByTestId("add-contact-send"));
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(hits).toHaveCount(5);
    await hits.nth(1).tap();
    await expect(sheet.locator(".sheet-title")).toHaveText("Marta");
  });

  test("C-13 a contact who can't be paid: the list stays quiet, the page says so in one line over a disabled Pay", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await page.evaluate(() => {
      for (const c of window.__dwFixture!.world.dashpay!.contacts) if (c.summary.username === "dave") c.paymentLock = null;
    });
    await tab(page, "contacts");
    const row = page.getByTestId("contact-row").filter({ hasText: "dave" });
    await expect(row.getByTestId("contact-chip-unavailable")).toBeHidden();
    await row.tap();
    const note = page.getByTestId("contact-pane-note");
    await expect(note).toHaveText("Can't pay @dave right now.");
    const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBe(1);
    await expect(page.getByTestId("contact-pay")).toBeDisabled();
  });
});
