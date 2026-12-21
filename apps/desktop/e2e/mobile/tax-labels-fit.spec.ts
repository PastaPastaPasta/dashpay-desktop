import { expect, test, type Page } from "./base";
import { byLength, CLASSES, expectFits, fit, LANGS, longestRow, taxLabel, type Fit } from "../taxFit";
import { openActivity, openPhone, settle } from "./phone";

// The tax category labels in every language on a phone at 360 × 640, text ×1.3: the filter sheet's choices, the
// active chip with the longest category, and a transaction's picker with its longest "Automatic (…)" and its menu.
// Each is drawn in as many lines as English draws it and nothing of it is cut.

test.describe.configure({ timeout: 180_000 });

async function measure(page: Page, lang: string): Promise<Record<string, Fit>> {
  const got: Record<string, Fit> = {};
  await openActivity(page);
  await page.getByTestId("tx-filter-open").tap();
  await page.getByTestId("tx-filter-sheet").waitFor();
  await settle(page);
  const more = page.getByTestId("tx-filter-more");
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.tap();
  await settle(page);
  for (const id of ["all", ...CLASSES]) {
    const label = page.locator(`label.filter-sheet-option:has([data-testid="tx-filter-tax-${id}"]) > span`);
    await label.scrollIntoViewIfNeeded();
    got[`filter:${id}`] = await fit(label);
  }
  const longest = byLength(lang)[0];
  await page.getByTestId(`tx-filter-tax-${longest}`).check();
  await page.getByTestId("tx-filter-done").tap();
  await expect(page.getByTestId("tx-filter-sheet")).toHaveCount(0);
  const chip = page.getByTestId("tx-active-tax").locator(".active-filter-label");
  await expect(chip).toHaveText(taxLabel(lang, longest));
  got.chip = await fit(chip);
  await page.getByTestId("tx-active-tax").tap();
  await expect(page.getByTestId("tx-active-tax")).toHaveCount(0);

  const { txid, c } = await longestRow(page, lang, ".tx-row");
  await page.locator(`.tx-row[data-txid="${txid}"]`).first().tap();
  await page.getByTestId("tx-detail").waitFor();
  const trigger = page.getByTestId("tx-tax-select");
  await trigger.scrollIntoViewIfNeeded();
  await settle(page);
  const value = trigger.locator(".select-trigger-value");
  await expect(value).toContainText(taxLabel(lang, c));
  got.picker = await fit(value);
  await trigger.tap();
  const options = page.getByTestId("tx-tax-select-menu").locator('[role="option"]');
  await expect(options).toHaveCount(5);
  await settle(page);
  for (let i = 0; i < 5; i++) got[`menu:${i}`] = await fit(options.nth(i));
  await page.keyboard.press("Escape");
  return got;
}

for (const theme of ["light", "dark"] as const)
  for (const lang of LANGS)
    test(`tax category labels, ${lang}, ${theme}: one line where English is, nothing cut`, async ({ page }, info) => {
      test.skip(info.project.name !== "iphone-webkit", "measured on iPhone WebKit");
      await page.setViewportSize({ width: 360, height: 640 });
      await openPhone(page, "funded", theme, "&lang=en&textScale=1.3");
      const english = await measure(page, "en");
      await openPhone(page, "funded", theme, `&lang=${lang}&textScale=1.3`);
      expectFits(lang, await measure(page, lang), english);
    });
