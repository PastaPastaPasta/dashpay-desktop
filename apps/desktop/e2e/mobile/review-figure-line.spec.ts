import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// A review's figures keep their figure and unit on one line at every phone size and text size: the type
// steps down while one runs past its cell (useFitFigures), and nothing is cut.
const SIZES = [
  [360, 740, 1.3],
  [320, 568, 1.3],
  [390, 844, 1.3],
  [390, 844, 1],
] as const;

const os = (project: string) => (project.startsWith("android") ? "android" : "ios");
const keys = async (page: Page, s: string) => {
  for (const k of s) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
};

/** Every figure in the open review: its text, its lines, and whether it runs past its cell. */
const figures = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(':is(.confirm, .review-summary, .review-rows) .detail-value > :is(.amount, bdi[dir="ltr"])')]
      .filter((f) => f.getClientRects().length > 0)
      .map((f) => {
        const range = document.createRange();
        range.selectNodeContents(f);
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.bottom)));
        const cell = f.parentElement!.getBoundingClientRect();
        const own = f.getBoundingClientRect();
        return { text: f.innerText, lines: lines.size, inside: own.left >= cell.left - 0.5 && own.right <= cell.right + 0.5, fit: f.dataset.fit ?? null };
      }),
  );

async function expectOneLine(page: Page, review: string) {
  await settle(page);
  const all = await figures(page);
  expect(all.length, `${review}: figures`).toBeGreaterThan(1);
  for (const f of all) {
    expect(f.inside, `${review}: "${f.text}" stays inside its cell`).toBe(true);
    expect(f.lines, `${review}: "${f.text}" on one line (fit ${f.fit})`).toBe(1);
  }
}

for (const [width, height, scale] of SIZES) {
  test(`on a ${width} × ${height} phone at text size ${scale}: Send's review keeps each figure and its unit on one line`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openPhone(page, "funded", "light", `&textScale=${scale}`, os(info.project.name));
    await page.getByTestId("tab-money").tap();
    await page.getByTestId("money-send").tap();
    await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
    await page.getByTestId("compact-title").tap();
    await settle(page);
    await page.getByTestId("pay-amount").tap().catch(() => undefined);
    await keys(page, "0.25");
    await page.getByTestId("pay-fee-line").waitFor();
    await page.getByTestId("pay-continue").tap();
    await expect(page.getByTestId("pay-confirm-fee")).toBeVisible({ timeout: 15_000 });
    await expectOneLine(page, "Send");
  });

  test(`on a ${width} × ${height} phone at text size ${scale}: Unshield's review keeps each figure and its unit on one line`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openPhone(page, "funded", "light", `&textScale=${scale}`, os(info.project.name));
    await page.getByTestId("shortcut-transfer").tap();
    await page.getByTestId("transfer-from").waitFor();
    await page.getByTestId("transfer-from").tap();
    await page.getByTestId("transfer-picker-shielded").tap();
    await page.getByTestId("transfer-to").tap();
    await page.getByTestId("transfer-picker-core").tap();
    await keys(page, "0.5");
    await page.getByTestId("transfer-continue").tap();
    await expect(page.getByTestId("shielded-go")).toBeEnabled();
    await expectOneLine(page, "Unshield");
  });
}
