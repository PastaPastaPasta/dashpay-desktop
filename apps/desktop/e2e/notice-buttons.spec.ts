// A window's notice lines with their own buttons (Home's transfers and moves): no button is drawn over
// the line's words, at the narrowest window and the usual one, left to right and right to left.

import { expect, test, type Page } from "@playwright/test";
import { authorize, buttonsOverText, fixtureUrl, openTransfer, SHELL_WIDTHS } from "./helpers";

async function home(page: Page, scenario: string, extra: string) {
  await page.goto(fixtureUrl(scenario, "light", extra));
  await page.getByTestId("hero").waitFor();
}

for (const lang of ["en", "ar"])
  for (const size of [SHELL_WIDTHS.narrow, SHELL_WIDTHS.default])
    test(`no button is drawn over a notice line's words, and each is centred on its line (${lang}, ${size.width} wide)`, async ({ page }) => {
      await page.setViewportSize(size);
      const extra = lang === "en" ? "" : `&lang=${lang}`;
      const rows: [string, () => Promise<void>][] = [
        ["pending-failed", () => home(page, "home-pending-failed", extra)],
        ["pending-checking", () => home(page, "shielded-checking", extra)],
        [
          "shielded-move-needsUser",
          async () => {
            await home(page, "shielded-nine-notes-stops", extra);
            await openTransfer(page, "shieldedToCore");
            await page.getByTestId("transfer-max").click();
            await page.getByTestId("transfer-continue").click();
            await authorize(page, page.getByTestId("shielded-go"));
          },
        ],
      ];
      for (const [testId, open] of rows) {
        await open();
        const row = page.getByTestId(testId);
        await expect(row).toBeVisible();
        const buttons = await buttonsOverText(row, ".transfer-attention-text", "button");
        expect(buttons.length, testId).toBeGreaterThan(0);
        for (const b of buttons) {
          expect.soft(b.over, `${testId}: ${b.button}`).toEqual([]);
          expect.soft(b.offCentre, `${testId}: ${b.button}`).toBeLessThanOrEqual(1);
        }
      }
    });
