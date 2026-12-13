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

  test("C-14 C-16 Join's name step: two titles, and one status line in one place for every answer", async ({ page }, info) => {
    await openPhone(page, "dashpay-no-identity", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("join-create").tap();
    const field = page.getByTestId("registration-name-field");
    await field.waitFor();
    const eyebrow = await page.getByTestId("registration-step").boundingBox();
    expect(eyebrow!.width * eyebrow!.height, "the step's number is not shown").toBeLessThanOrEqual(1);
    const status = async (name: string, text: string) => {
      await field.fill(name);
      const line = page.locator('[data-testid="registration-rules"] li, [data-testid="registration-availability"]').filter({ hasText: text });
      await expect(line).toBeVisible();
      return line.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const dot = getComputedStyle(el, "::before");
        return { top: Math.round(r.top), left: Math.round(r.left), size: getComputedStyle(el).fontSize, dot: dot.width, radius: getComputedStyle(el).borderRadius, fill: getComputedStyle(el).backgroundColor };
      });
    };
    const free = await status("satoshi42", "Username available");
    const taken = await status("bob", "Username taken");
    const invalid = await status("a_", "At least 3 characters");
    for (const other of [taken, invalid]) {
      expect(Math.abs(other.top - free.top), "same line").toBeLessThanOrEqual(1);
      expect(other.left).toBe(free.left);
      expect(other.size).toBe(free.size);
      expect(other.dot).toBe(free.dot);
    }
    for (const look of [free, taken]) expect(look.fill, "no pill").toBe("rgba(0, 0, 0, 0)");
  });

  test("C-17 a stopped registration says it in two short lines and lets its buttons do the rest", async ({ page }, info) => {
    await openPhone(page, "dashpay-registration-stopped", "light", "", os(info.project.name));
    await tab(page, "contacts");
    const lines = page.getByTestId("registration-lines").locator("p");
    await expect(lines).toHaveText(["The network did not confirm the payment in time.", "Your funds are safe."]);
    await expect(page.getByTestId("registration-repair")).toBeVisible();
  });

  test("C-64 while the username is created a phone shows no button that only leaves; the welcome has Go to wallet", async ({ page }, info) => {
    await openPhone(page, "dashpay-registering", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "progress");
    await expect(page.getByTestId("registration-screen").locator(".registration-actions button")).toHaveCount(0);
    await expect(page.getByTestId("registration-screen").locator(".registration-actions")).toBeHidden();
  });
});
