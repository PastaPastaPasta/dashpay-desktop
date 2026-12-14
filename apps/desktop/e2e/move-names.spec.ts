import { expect, test } from "@playwright/test";
import { fixtureUrl, THEMES, trackPageErrors } from "./helpers";

// The wallet's own moves are named Shield, Unshield, Top Up and Withdraw in History, its search and the
// details sheet, one a restore names from Shielded's scan included. An asset unlock the engine names no
// move for is "Received" (someone else's payment from Platform arrives as one too). "Internal transfer"
// is shown for none of them.

// Each move's name, its icon (the same in the row and its details sheet) and its sign.
const NAMES: [string, string, string, RegExp][] = [
  ["11", "Shield", "internalTransfer", /^[-−]/],
  ["12", "Unshield", "internalTransfer", /^\d/],
  ["13", "Top Up", "sent", /^[-−]/],
  ["14", "Top Up", "sent", /^[-−]/],
  ["15", "Withdraw", "internalTransfer", /^\d/],
  ["16", "Received", "received", /^\+/],
  ["17", "Unshield", "internalTransfer", /^\d/],
  ["18", "Sent to yourself", "internalTransfer", /^[-−]/],
  // No record names it, but it is the payout of the Platform move Activity shows beside it.
  ["19", "Withdraw", "internalTransfer", /^\d/],
];

for (const theme of THEMES)
  test(`History and every details sheet name each move, never Internal transfer (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("move-names", theme));
    await page.getByTestId("toolbar").waitFor();
    await page.getByTestId("sidebar-activity").click();
    await page.getByTestId("tx-list").waitFor();
    for (const [n, name, icon, sign] of NAMES) {
      const row = page.locator(`button.tx-row[data-txid="${n.repeat(32)}"]`);
      await expect(row.locator(".tx-row-title")).toHaveText(name);
      await expect(row).toHaveAttribute("data-icon", icon);
      await expect(row.locator(".tx-row-amount")).toHaveText(sign);
    }
    await expect(page.getByTestId("tx-list")).not.toContainText(/internal transfer/i);
    for (const [n, name, icon, sign] of NAMES) {
      await page.locator(`button.tx-row[data-txid="${n.repeat(32)}"]`).click();
      await expect(page.getByTestId("tx-detail-title")).toHaveText(name);
      await expect(page.getByTestId("tx-detail-summary")).toHaveAttribute("data-icon", icon);
      await expect(page.getByTestId("tx-detail-amount")).toHaveText(sign);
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
