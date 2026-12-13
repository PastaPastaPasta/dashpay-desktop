import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { authorize, fontsReady, THEMES, type Theme } from "../helpers";
import { openPhone } from "./phone";

// The phone's Transfer: Max from Shielded over more notes than one transition takes fills the whole
// balance less every transition's fee; To shows what arrives; the review shows the one fee; From says
// what Max can take of a balance too split for eight transitions.

/** The fixture's fee of a withdrawal spending `notes` notes (fixture/shielded.ts, protocol 13): proof
 * verification, each action's processing and storage, and the withdrawal document. */
const fee = (notes: number) => 100_000_000n + 31_425_600n * BigInt(Math.max(notes, 2)) + 112_340_000n;
const WHOLE = (750_000_000_000n - fee(6) - fee(3)) / 1000n;

async function shot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.DW_SHOTS;
  if (dir) {
    await fontsReady(page);
    await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` });
  }
}

async function fromShielded(page: Page, scenario: string, theme: Theme, info: TestInfo) {
  await openPhone(page, scenario, theme, "", info.project.name.startsWith("android") ? "android" : "ios");
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").tap();
  await page.getByTestId("transfer-picker-shielded").tap();
  await expect(page.getByTestId("transfer-from")).toHaveAttribute("data-pool", "shielded");
  await expect(page.getByTestId("transfer-to")).toHaveAttribute("data-pool", "core");
}

for (const theme of THEMES) {
  test(`Max from Shielded fills the whole balance less every transition's fee (${theme})`, async ({ page }, info) => {
    await fromShielded(page, "shielded-nine-notes", theme, info);
    await expect(page.getByTestId("transfer-from")).toContainText("7.50");
    await expect(page.getByTestId("transfer-from")).not.toContainText(" of ");
    await shot(page, info, `${theme}-form`);
    await page.getByTestId("transfer-max").tap();
    await expect(page.getByTestId("transfer-amount")).toHaveValue((Number(WHOLE) / 1e8).toFixed(8));
    await expect(page.getByTestId("transfer-to")).toContainText("+7.49");
    await expect(page.getByTestId("transfer-fee")).toBeVisible();
    await shot(page, info, `${theme}-max`);
    await page.getByTestId("transfer-continue").tap();
    await expect(page.getByTestId("shielded-quote")).toBeVisible();
    await shot(page, info, `${theme}-review`);
    if (theme === "light") {
      await authorize(page, page.getByTestId("shielded-go"));
      await expect(page.getByTestId("shielded-outcome-title")).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.pending.shielded!.moves?.every((m) => m.steps.every((s) => s.done)))).toBe(true);
      await shot(page, info, `${theme}-done`);
    }
  });

  test(`From says what Max can take of a balance too split for eight transitions (${theme})`, async ({ page }, info) => {
    await fromShielded(page, "shielded-many-notes", theme, info);
    await expect(page.getByTestId("transfer-from")).toContainText(/\d\.\d+ of 6\.60/);
    await shot(page, info, `${theme}-of`);
  });
}
