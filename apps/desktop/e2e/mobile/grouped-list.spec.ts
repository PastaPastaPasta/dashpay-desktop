import { test } from "@playwright/test";
import { expectGroupedRows, groupedRows } from "./listGeometry";
import { fromMore, openPhone, settle, tab } from "./phone";

// One grouped-list row everywhere (audit C pattern 1, D's working grid): More's hub and lists and
// every Settings page measure the same.

const PAGES = ["settings-general", "settings-security", "settings-wallets", "settings-coinjoin", "settings-backups", "settings-advanced", "settings-about"];

test("More's hub and its Settings list: one row", async ({ page }) => {
  await openPhone(page, "fiat");
  await tab(page, "more");
  await page.getByTestId("page-more").waitFor();
  await settle(page);
  expectGroupedRows(await groupedRows(page.getByTestId("page-more")));
  await page.getByTestId("more-settings").tap();
  await settle(page);
  expectGroupedRows(await groupedRows(page.locator("body")));
});

for (const id of PAGES)
  test(`Settings ▸ ${id.slice(9)}: every row is the one grouped-list row`, async ({ page }) => {
    await openPhone(page, "fiat");
    await fromMore(page, id);
    await page.getByTestId("page-settings").waitFor();
    await settle(page);
    expectGroupedRows(await groupedRows(page.getByTestId("page-settings")));
  });

test("right to left: the same row, mirrored", async ({ page }) => {
  await openPhone(page, "fiat", "light", "&lang=ar");
  await fromMore(page, "settings-general");
  await page.getByTestId("page-settings").waitFor();
  await settle(page);
  expectGroupedRows(await groupedRows(page.getByTestId("page-settings")));
});
