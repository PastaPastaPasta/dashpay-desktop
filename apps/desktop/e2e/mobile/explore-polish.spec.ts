import { expect, test, type Page } from "@playwright/test";
import { stubMapTiles } from "../helpers";
import { fromMore, openPhone } from "./phone";

// Stores: every divider in a list ends at the row's trailing edge, a gift card's star or not; a place whose
// provider data says its suite twice ("Ste 2036 Ste 2036") reads it once.

async function stores(page: Page, theme: "light" | "dark" = "light") {
  await stubMapTiles(page);
  await openPhone(page, "funded", theme, "&network=mainnet");
  await fromMore(page, "explore");
  await page.getByTestId("explore-set-place").tap();
  await page.getByTestId("explore-place-input").fill("New");
  await page.getByTestId("explore-place-results").getByRole("button", { name: "New York, New York" }).tap();
  await expect(page.getByTestId("explore-merchant-row").first()).toBeVisible();
}

test("every divider in the Stores list is inset alike and runs to the trailing edge", async ({ page }) => {
  await stores(page);
  for (const scope of ["Nearby", "Online", "All"]) {
    await page.locator(".explore-scope").getByText(scope, { exact: true }).tap();
    await page.waitForTimeout(300);
    const edges = await page.evaluate(() =>
      [...document.querySelectorAll(".explore-list > li + li")].map((li) => {
        const list = li.parentElement!.getBoundingClientRect();
        const s = getComputedStyle(li, "::before");
        const box = li.getBoundingClientRect();
        return { start: Math.round(box.left + parseFloat(s.insetInlineStart || s.left) - list.left), end: Math.round(list.right - (box.right - parseFloat(s.insetInlineEnd || s.right))), star: li.classList.contains("has-star"), h: s.height };
      }),
    );
    expect(edges.length, scope).toBeGreaterThan(1);
    expect(edges.some((e) => e.star), scope).toBe(true);
    expect(new Set(edges.map((e) => `${e.start}/${e.end}/${e.h}`)).size, scope).toBe(1);
    expect(edges[0].end, scope).toBe(0);
  }
});

test("a place whose provider says its suite twice reads it once", async ({ page }) => {
  await stores(page);
  await page.locator(".explore-scope").getByText("All", { exact: true }).tap();
  await page.locator('[data-testid="explore-merchant-row"]', { hasText: "Hudson Market" }).tap();
  const places = page.getByTestId("gift-purchase-pane").getByTestId("explore-locations");
  await expect(places).toContainText("1600 Market St Ste 2036");
  await expect(places).not.toContainText("Ste 2036 Ste 2036");
});

test("a store's saving reads the same in the list and on its page: the providers' live figure, in one phrase", async ({ page }) => {
  // Hudson Market's directory figure (9.5%) is stale; CTX sells its cards at up to 5% off, which is what can be bought.
  await stores(page);
  await page.locator(".explore-scope").getByText("Online", { exact: true }).tap();
  const row = page.getByTestId("explore-merchant-row").filter({ hasText: "Hudson Market" });
  await expect(row).toContainText("Up to 5% off");
  await expect(row).not.toContainText("9.5");
  await row.tap();
  const page2 = page.getByTestId("gift-purchase-pane").or(page.getByTestId("explore-detail"));
  await expect(page2.first()).toBeVisible();
  const said = page.getByTestId("gift-detail-discount").or(page.getByTestId("explore-detail").locator(".explore-badge.is-discount"));
  await expect(said.first()).toHaveText("Up to 5% off");
  await expect(page.getByText(/\bSave\b \d/)).toHaveCount(0);
});
