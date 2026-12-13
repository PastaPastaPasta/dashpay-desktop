import { expect, test } from "@playwright/test";
import { fixtureUrl, THEMES, trackPageErrors } from "./helpers";

// The wallet's own moves are named Shield, Unshield, Top Up and Withdraw in History, its search and the
// details sheet, one a restore names from Shielded's scan included. An asset unlock the engine names no
// move for is "Received" (someone else's payment from Platform arrives as one too). "Internal transfer"
// is shown for none of them.

const NAMES: [string, string][] = [
  ["11", "Shield"],
  ["12", "Unshield"],
  ["13", "Top Up"],
  ["14", "Top Up"],
  ["15", "Withdraw"],
  ["16", "Received"],
  ["17", "Unshield"],
  ["18", "Sent to yourself"],
];

for (const theme of THEMES)
  test(`History and every details sheet name each move, never Internal transfer (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("move-names", theme));
    await page.getByTestId("toolbar").waitFor();
    await page.getByTestId("sidebar-activity").click();
    await page.getByTestId("tx-list").waitFor();
    for (const [n, name] of NAMES) await expect(page.locator(`button.tx-row[data-txid="${n.repeat(32)}"] .tx-row-title`)).toHaveText(name);
    await expect(page.getByTestId("tx-list")).not.toContainText(/internal transfer/i);
    for (const [n, name] of NAMES) {
      await page.locator(`button.tx-row[data-txid="${n.repeat(32)}"]`).click();
      await expect(page.getByTestId("tx-detail-title")).toHaveText(name);
      await expect(page.getByRole("dialog")).not.toContainText(/internal transfer/i);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tx-detail-title")).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

test("History's search finds a move by its name", async ({ page }) => {
  await page.goto(fixtureUrl("move-names", "light"));
  await page.getByTestId("toolbar").waitFor();
  await page.getByTestId("sidebar-activity").click();
  await page.getByTestId("tx-list").waitFor();
  const search = page.getByTestId("tx-search").locator("input");
  const shown = page.locator("button.tx-row .tx-row-title");
  await search.fill("withdraw");
  await expect(shown).toHaveText(["Withdraw"]);
  await search.fill("unshield");
  await expect(shown).toHaveText(["Unshield"]);
  await search.fill("top up");
  await expect(shown).toHaveText(["Top Up", "Top Up"]);
});
