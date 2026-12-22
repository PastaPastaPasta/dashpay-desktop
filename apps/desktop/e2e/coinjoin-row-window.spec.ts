import { expect, test } from "@playwright/test";
import { fixtureUrl } from "./helpers";

// A window keeps CoinJoin as Settings' own tab: Settings ▸ General's Privacy card has no CoinJoin row,
// which is a phone's way in (screens/settings/Privacy.tsx).
test("a window's Privacy card holds no CoinJoin row", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 720 });
  await page.goto(fixtureUrl("funded-no-coinjoin", "light"));
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "settings" }));
  const card = page.getByTestId("settings-privacy");
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  await expect(card.getByTestId("settings-coinjoin-open")).toHaveCount(0);
  await expect(page.getByTestId("settings-coinjoin-open")).toHaveCount(0);
});
