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

const shell = (page: Page, route: "settings" | "home") => page.evaluate((route) => window.__dwFixture!.shellCommand({ kind: "navigate", route }), route);

/** Settings ▸ General: the unit amounts are written in; then Home again. */
async function chooseUnit(page: Page, unit: string) {
  await shell(page, "settings");
  await page.getByTestId("settings-tabs-general").click();
  await page.getByTestId(`settings-unit-${unit}`).click();
  await shell(page, "home");
  await page.getByTestId("hero").waitFor();
}

for (const [unit, name] of [["milliDash", "mtDASH"], ["microDash", "μtDASH"], ["duffs", "tduffs"]] as const)
  test(`in ${unit} a transfer's and a move's line write the unit out beside the figure, with no Dash mark`, async ({ page }) => {
    await page.setViewportSize(SHELL_WIDTHS.narrow);
    await home(page, "shielded-nine-notes-stops", "");
    await openTransfer(page, "shieldedToCore");
    await page.getByTestId("transfer-max").click();
    await page.getByTestId("transfer-continue").click();
    await authorize(page, page.getByTestId("shielded-go"));
    await chooseUnit(page, unit);
    const move = page.getByTestId("shielded-move-needsUser").locator(".transfer-attention-text .amount").first();
    await expect(move).toHaveText(new RegExp(` ${name}$`));
    await expect(move.locator(".glyph")).toHaveCount(0);
    await home(page, "home-pending-failed", "");
    await chooseUnit(page, unit);
    const failed = page.getByTestId("pending-failed").locator(".amount").first();
    await expect(failed).toHaveText(new RegExp(` ${name}$`));
    await expect(failed.locator(".glyph")).toHaveCount(0);
    // Boxes that overlap down the page share a line, however many pieces a browser reports on it.
    expect(await failed.evaluate((el) => [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top).reduce<DOMRect[]>((lines, r) => (lines.length && r.top < lines[lines.length - 1].bottom - 1 ? lines : [...lines, r]), []).length)).toBe(1);
  });

for (const [scenario, line] of [
  ["restored-waiting-core", "restored-banner-paused"],
  ["shielded-closed-failed", "shielded-closed-title"],
] as const)
  test(`a notice's Details button is described by its line (${scenario})`, async ({ page }) => {
    await home(page, scenario, "");
    const text = (await page.getByTestId(line).textContent())!.trim();
    await expect(page.getByTestId(line.replace(/-(paused|title)$/, "-open"))).toHaveAccessibleDescription(text);
  });
