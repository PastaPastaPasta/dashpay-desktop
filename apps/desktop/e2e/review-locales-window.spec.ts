import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "./helpers";
import { grows, measure, type Measured } from "./reviewMeasure";
import { PAYEE } from "./wallet";

// The payment review and its results in a window, in every shipped locale against English on the same screen and
// window size: no row label takes more lines, no row or sheet grows, and the buttons stand no lower.

const LANGS = ["es", "pt-BR", "de", "fr", "it", "ru", "tr", "zh-Hans", "ja", "ko", "ar"];
const SIZES = [
  [920, 600],
  [1280, 820],
] as const;

async function review(page: Page, lang: string, width: number, height: number, broadcast: string) {
  await page.setViewportSize({ width, height });
  await page.goto(fixtureUrl("funded", "light", lang === "en" ? "" : `&lang=${lang}`));
  await page.getByTestId("toolbar").waitFor();
  await page.evaluate(`window.__dwFixture.world.send.broadcast=${JSON.stringify(broadcast)}`);
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(PAYEE);
  await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
  await page.getByTestId("pay-amount").fill("0.5");
  await page.getByTestId("pay-fee-line").waitFor();
  await page.getByTestId("pay-continue").click();
  await expect(page.getByTestId("pay-confirm-passphrase")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const measured: Measured = { review: await measure(page, "pay-confirm") };
  await page.getByTestId("pay-confirm-passphrase").fill("demo");
  await page.getByTestId("pay-confirm-send").click();
  await page.getByTestId("pay-result").waitFor();
  if (broadcast === "rejected") {
    await page.getByTestId("pay-result-error-toggle").click();
    await page.getByTestId("pay-result-error-code").waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  measured.result = await measure(page, "pay-result");
  return measured;
}

for (const [width, height] of SIZES)
  for (const broadcast of ["ok", "unknown", "rejected"])
    test(`the review and a ${broadcast === "ok" ? "sent" : broadcast} result in a ${width} × ${height} window: no locale grows a row, the sheet or its buttons past English`, async ({ page }) => {
      test.setTimeout(10 * 60_000);
      const en = await review(page, "en", width, height, broadcast);
      const found: string[] = [];
      for (const lang of LANGS) {
        const got = await review(page, lang, width, height, broadcast);
        for (const part of Object.keys(en)) found.push(...grows(`${lang} ${part}`, en[part], got[part]));
      }
      expect(found).toEqual([]);
    });
