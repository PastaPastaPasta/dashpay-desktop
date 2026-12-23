import { seedSwaps } from "../hiddenSwaps";
import { expect, test, type Page } from "./base";
import { fromMore, horizontalOverflow, openPhone, settle } from "./phone";

// Remove wallet and Wipe name a swap that isn't finished, on the narrowest phone at the largest text too.
async function open(page: Page, row: "settings-wallets" | "settings-security", swaps?: readonly string[]) {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "funded", "light", "&network=mainnet&textScale=1.5");
  await seedSwaps(page, swaps);
  await fromMore(page, row);
}

test("Remove wallet names an unfinished swap", async ({ page }) => {
  await open(page, "settings-wallets", ["buy-swapping"]);
  await page.locator(".settings-wallet").first().getByText("Remove wallet").tap();
  const note = page.getByTestId("settings-remove-sheet").getByTestId("unfinished-swaps");
  await expect(note).toContainText("A swap may not be finished");
  await expect(note.getByTestId("unfinished-swaps-copy")).toBeVisible();
  await settle(page);
  expect(await horizontalOverflow(page)).toEqual([]);
});

test("Wipe wallet names the unfinished swaps", async ({ page }) => {
  await open(page, "settings-security");
  await page.getByTestId("settings-wipe").tap();
  const note = page.getByTestId("settings-wipe-sheet").getByTestId("unfinished-swaps");
  await expect(note).toContainText("8 swaps may not be finished");
  await settle(page);
  expect(await horizontalOverflow(page)).toEqual([]);
});
