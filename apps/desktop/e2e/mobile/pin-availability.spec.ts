import { expect, test, type Page } from "@playwright/test";
import { MAIN_PHRASE } from "../../src/fixture/vault";
import { fromMore, horizontalOverflow, openPhone } from "./phone";

// A phone that can't keep an app PIN (no secure hardware, as the Android emulator: `pin=noHardware`)
// is never shown the PIN pad: first run goes straight to the passphrase and says why in one line,
// with or without a screen lock. And every PIN step's Advanced does the same thing: a sheet.

const UNSUPPORTED = "This phone can't protect the wallet with its lock. Choose a passphrase.";

for (const lock of ["none", "biometric"] as const)
  test(`no secure hardware, ${lock === "none" ? "no" : "a"} screen lock: first run asks for a passphrase at once, with no PIN pad`, async ({ page }) => {
    await openPhone(page, "no-wallet", "light", `&pin=noHardware&phoneLock=${lock}`);
    await page.getByTestId("onboarding-create").tap();
    await page.getByTestId("onboarding-choosePassphrase").waitFor();
    await expect(page.getByTestId("onboarding-passphrase-new")).toBeVisible();
    await expect(page.getByTestId("onboarding-device-no-lock")).toHaveText(UNSUPPORTED);
    await expect(page.getByTestId("onboarding-pin")).toHaveCount(0);
    await expect(page.getByTestId("onboarding-use-pin")).toHaveCount(0);
    await expect(page.getByTestId("onboarding-device-lock")).toHaveCount(0);
  });

test("no secure hardware at 360 wide and text at 130%: the step's line and form fit, and nothing moves once it shows", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "no-wallet", "light", "&pin=noHardware&phoneLock=none&textScale=1.3", "android");
  await page.getByTestId("onboarding-create").tap();
  const line = page.getByTestId("onboarding-device-no-lock");
  await line.waitFor();
  const at = async () => [await line.boundingBox(), await page.getByTestId("onboarding-passphrase-new").boundingBox()];
  const first = await at();
  await page.waitForTimeout(1_000);
  expect(await at()).toEqual(first);
  expect(await horizontalOverflow(page)).toEqual([]);
});

/** Opens the step's Advanced, checks it is the sheet and nothing else, and closes it again. */
async function advancedIsTheSheet(page: Page, prefix: "onboarding" | "forgot", newPassphrase: string) {
  for (let i = 0; i < 5; i++) {
    await page.getByTestId(`${prefix}-pin-advanced`).tap();
    await expect(page.getByTestId(`${prefix}-pin-advanced-sheet`)).toBeVisible();
    await expect(page.getByTestId(`${prefix}-use-passphrase`)).toBeVisible();
    await expect(page.getByTestId(newPassphrase)).toHaveCount(0);
    await page.getByTestId(`${prefix}-pin-advanced-sheet`).getByRole("button", { name: "Close" }).tap();
    await expect(page.getByTestId(`${prefix}-pin-advanced-sheet`)).toHaveCount(0);
  }
  await page.getByTestId(`${prefix}-pin-advanced`).tap();
  await page.getByTestId(`${prefix}-use-passphrase`).tap();
  await expect(page.getByTestId(newPassphrase)).toBeVisible();
}

test("Set a PIN's Advanced opens its sheet every time, and its one choice is the passphrase", async ({ page }) => {
  await openPhone(page, "no-wallet");
  await page.getByTestId("onboarding-create").tap();
  await page.getByTestId("onboarding-pin-keys").waitFor();
  await advancedIsTheSheet(page, "onboarding", "onboarding-passphrase-new");
});

test("the new PIN after a reset with the recovery phrase has the same Advanced: a sheet", async ({ page }) => {
  await openPhone(page, "funded", "light", "&prompt=cancel&unlock=pin-nobio");
  await fromMore(page, "lock");
  await expect(page.getByTestId("lock-pin-keys")).toBeVisible();
  await page.getByTestId("lock-forgot").tap();
  await page.getByTestId("forgot-passphrase").waitFor();
  await page.locator('[data-testid="forgot-wallet"], [data-testid="forgot-accept"], [data-testid="forgot-phrase-input"]').first().waitFor();
  if (await page.getByTestId("forgot-wallet").count()) await page.getByTestId("forgot-wallet").first().tap();
  if (await page.getByTestId("forgot-accept").count()) await page.getByTestId("forgot-accept").tap();
  await page.getByTestId("forgot-phrase-input").fill(MAIN_PHRASE);
  await page.getByTestId("forgot-continue").tap();
  await expect(page.getByTestId("forgot-pin-keys")).toBeVisible();
  await advancedIsTheSheet(page, "forgot", "forgot-new-new");
});
