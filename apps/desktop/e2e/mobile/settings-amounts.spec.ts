import { expect, test, type Page } from "./base";
import { fixtureUrl } from "../helpers";
import { fromMore, horizontalOverflow, openPhone, settle, tab } from "./phone";

// A phone's General keeps the look and the language. How amounts look, their unit and decimal places,
// is Settings ▸ Advanced's first card, "Amounts": the same settings a window's General holds, kept
// where they were, and found by their own names from More's search.

const amounts = (page: Page) => page.getByTestId("settings-amounts");

for (const [name, size, extra] of [
  ["360 × 640", { width: 360, height: 640 }, ""],
  ["360 × 640, text ×1.3", { width: 360, height: 640 }, "&textScale=1.3"],
  ["390 × 844", { width: 390, height: 844 }, ""],
] as const)
  for (const theme of ["light", "dark"] as const)
    test(`${name}, ${theme}: Advanced opens with Amounts, its Unit and Decimal places; General has neither`, async ({ page }) => {
      await page.setViewportSize(size);
      await openPhone(page, "funded", theme, extra);
      await fromMore(page, "settings-general");
      await expect(page.getByTestId("settings-display")).toBeVisible();
      for (const id of ["settings-unit-row", "settings-decimals-row"]) await expect(page.getByTestId(id)).toHaveCount(0);
      await page.getByTestId("compact-back").tap();
      await fromMore(page, "settings-advanced");
      const first = await page.getByTestId("page-settings").locator(".settings-card").first().getAttribute("data-testid");
      expect(first).toBe("settings-amounts");
      await expect(amounts(page).locator(".settings-card-title")).toHaveText("Amounts");
      for (const id of ["settings-unit-row", "settings-decimals-row"]) await expect(amounts(page).getByTestId(id)).toBeVisible();
      await settle(page);
      expect(await horizontalOverflow(page)).toEqual([]);
    });

test("a unit and decimal places chosen in a window's General are the phone's Amounts, and the phone's choice stays across a relaunch", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("sidebar-settings").click();
  await page.getByTestId("settings-unit-milliDash").click();
  await expect(page.getByTestId("settings-unit-milliDash")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("settings-decimals-4").click();
  await expect(page.getByTestId("settings-decimals-4")).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("html")).toHaveAttribute("data-layout", "compact");
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "home" }));
  await fromMore(page, "settings-advanced");
  await expect(page.getByTestId("settings-unit-row")).toContainText("mDASH");
  await expect(page.getByTestId("settings-decimals-row")).toContainText("4");
  await page.getByTestId("settings-unit-row").tap();
  await page.getByTestId("settings-unit-duffs").tap();
  await expect(page.getByTestId("settings-unit-row")).toContainText("duffs");
  await page.evaluate(() => {
    (window as unknown as { before?: true }).before = true;
    window.__dwFixture!.relaunch();
  });
  await page.waitForFunction(() => !(window as unknown as { before?: true }).before && !!document.querySelector('[data-testid="compact-topbar"]'));
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "home" }));
  await fromMore(page, "settings-advanced");
  await expect(page.getByTestId("settings-unit-row")).toContainText("duffs");
});

for (const lang of ["en", "es", "pt-BR", "de", "fr", "it", "ru", "tr", "zh-Hans", "ja", "ko", "ar"])
  test(`${lang}: More's search finds Unit and Decimal places and lands on Amounts`, async ({ page }) => {
    await openPhone(page, "funded", "light", `&lang=${lang}`);
    for (const [query, result] of [
      ["Unit", "more-find-unit"],
      ["Decimal places", "more-find-decimals"],
    ] as const) {
      await tab(page, "more");
      await page.getByTestId("more-search").fill(query);
      await page.getByTestId("more-results").getByTestId(result).tap();
      await expect(amounts(page)).toBeInViewport();
      await expect(amounts(page).getByTestId("settings-unit-row")).toBeInViewport();
      await page.getByTestId("compact-back").tap();
    }
  });
