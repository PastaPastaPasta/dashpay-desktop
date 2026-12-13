import { expect, test } from "@playwright/test";
import { fromMore, openPhone } from "./phone";

// The design audit's Settings entries that are behaviour or words, not geometry (geometry:
// grouped-list.spec.ts).

test("C-43: Wipe wallet's Continue is off until the sentence is typed, and a phone names no folder", async ({ page }) => {
  await openPhone(page);
  await fromMore(page, "settings-security");
  await page.getByTestId("settings-wipe").tap();
  const sheet = page.getByTestId("settings-wipe-sheet");
  const go = page.getByTestId("settings-wipe-continue");
  await expect(go).toBeDisabled();
  await expect(page.getByTestId("settings-wipe-phrase")).toBeVisible();
  await expect(page.getByTestId("settings-wipe-keeps")).toHaveText("Backups and exports on this device are kept.");
  await expect(sheet).not.toContainText("/");
  // The warning still says what goes and that the phrase is the only way back.
  await expect(sheet.locator(".settings-wipe-warning")).toContainText("recovery phrase is the only way back");
  const field = page.getByTestId("settings-wipe-sentence");
  await field.fill("I accept");
  await expect(go).toBeDisabled();
  await field.fill(await page.getByTestId("settings-wipe-phrase").innerText());
  await expect(go).toBeEnabled();
  await go.tap();
  await expect(page.getByTestId("settings-wipe-continue")).toHaveCount(0);
});
