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
});
