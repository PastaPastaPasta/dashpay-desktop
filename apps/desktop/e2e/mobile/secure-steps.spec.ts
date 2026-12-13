import { expect, test, type Page } from "@playwright/test";
import { MAIN_PHRASE } from "../../src/fixture/vault";
import { backUpNow, openPhone } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

// Only onboarding's steps that show or take a secret keep the screen out of screenshots, recordings
// and the app switcher (Android FLAG_SECURE, iOS's cover): the recovery phrase, its check, the
// restore field. Welcome, the notice, the network choice and the PIN (dots only) do not.

const secure = (page: Page) => page.evaluate(() => window.__dwFixture!.world.shellSync?.secretShown === true);
const expectSecure = (page: Page, on: boolean) => expect.poll(() => secure(page)).toBe(on);

test("create: off on the notice, Welcome and the PIN; on for the phrase and its check; off again after", async ({ page }) => {
  await openPhone(page, "pre-release-notice");
  await page.getByTestId("pre-release-notice").waitFor();
  await expectSecure(page, false);
  await openPhone(page, "no-wallet");
  await page.getByTestId("onboarding-create").waitFor();
  await expectSecure(page, false);
  await page.getByTestId("onboarding-create").tap();
  await page.getByTestId("onboarding-pin-keys").waitFor();
  await expectSecure(page, false);
  await enterPin(page, "onboarding-pin", PIN);
  await enterPin(page, "onboarding-pin", PIN);
  const yes = page.getByTestId("onboarding-biometric-yes");
  if (await yes.isVisible().catch(() => false)) await yes.tap();
  await backUpNow(page);
  await expectSecure(page, false);
  await page.getByTestId("onboarding-showPhrase").tap();
  await page.getByTestId("onboarding-phrase-words").waitFor();
  await expectSecure(page, true);
  await page.getByTestId("onboarding-written-down").check();
  await page.getByTestId("onboarding-phrase-continue").tap();
  await page.getByTestId("verify-slot").first().waitFor();
  await expectSecure(page, true);
  await page.getByTestId("onboarding-back").tap();
  await page.getByTestId("onboarding-phrase-words").waitFor();
  await expectSecure(page, true);
});

test("restore: on for the phrase field, off for the PIN that follows", async ({ page }) => {
  await openPhone(page, "no-wallet");
  await page.getByTestId("onboarding-restore").tap();
  await page.getByTestId("restore-input").waitFor();
  await expectSecure(page, true);
  await page.getByTestId("restore-input").fill(MAIN_PHRASE);
  await page.getByTestId("restore-finish").tap();
  await page.getByTestId("onboarding-pin-keys").waitFor();
  await expectSecure(page, false);
  // Back to the phrase: protected again before it shows.
  await page.getByTestId("onboarding-back").tap();
  await page.getByTestId("restore-input").waitFor();
  await expect.poll(() => secure(page)).toBe(true);
});
