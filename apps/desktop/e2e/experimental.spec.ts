import { expect, test } from "@playwright/test";
import { fixtureUrl, FUNCTIONAL_THEMES } from "./helpers";

for (const theme of FUNCTIONAL_THEMES) {
  test(`Settings ▸ Advanced exposes experimental overrides on mainnet and persists changes (${theme})`, async ({ page }) => {
    await page.goto(fixtureUrl("funded", theme, "&network=mainnet"));
    await page.getByTestId("sidebar-settings").click();
    await page.getByTestId("settings-tabs-advanced").click();

    const card = page.getByTestId("settings-experimental");
    await expect(card).toBeVisible();

    const protx = page.getByTestId("settings-experimental-protxSending");
    const shared = page.getByTestId("settings-experimental-sharedMasternodeSends");
    const coinjoin = page.getByTestId("settings-experimental-coinjoinConversions");
    const platformSends = page.getByTestId("settings-experimental-platformAddressSends");
    const shieldedSpends = page.getByTestId("settings-experimental-shieldedSpends");
    const ctxReq = page.getByTestId("settings-experimental-ctxRequestPay");
    const reset = page.getByTestId("settings-experimental-reset");

    // Mainnet defaults: protx/shared/coinjoin/ctxRequestPay off, platformAddressSends/shieldedSpends on.
    await expect(protx).not.toBeChecked();
    await expect(shared).not.toBeChecked();
    await expect(coinjoin).not.toBeChecked();
    await expect(ctxReq).not.toBeChecked();
    await expect(platformSends).toBeChecked();
    await expect(shieldedSpends).toBeChecked();
    await expect(reset).toBeDisabled();
    await expect(page.getByTestId("settings-experimental-state-protxSending")).toHaveText("Default: off");
    await expect(page.getByTestId("settings-experimental-state-shieldedSpends")).toHaveText("Default: on");

    // Override a mainnet-off feature ON and a mainnet-on feature OFF.
    await protx.check();
    await expect(protx).toBeChecked();
    await expect(page.getByTestId("settings-experimental-state-protxSending")).toHaveText("Overridden");
    await expect(reset).toBeEnabled();

    await shieldedSpends.uncheck();
    await expect(shieldedSpends).not.toBeChecked();
    await expect(page.getByTestId("settings-experimental-state-shieldedSpends")).toHaveText("Overridden");

    // Restore defaults resets both back to mainnet defaults.
    await reset.click();
    await expect(protx).not.toBeChecked();
    await expect(shieldedSpends).toBeChecked();
    await expect(page.getByTestId("settings-experimental-state-protxSending")).toHaveText("Default: off");
    await expect(page.getByTestId("settings-experimental-state-shieldedSpends")).toHaveText("Default: on");
    await expect(reset).toBeDisabled();
  });
}

test("Settings ▸ Advanced exposes testnet defaults and lets features be overridden off", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light", "&network=testnet"));
  await page.getByTestId("sidebar-settings").click();
  await page.getByTestId("settings-tabs-advanced").click();

  const protx = page.getByTestId("settings-experimental-protxSending");
  const shared = page.getByTestId("settings-experimental-sharedMasternodeSends");
  const ctxReq = page.getByTestId("settings-experimental-ctxRequestPay");

  // On testnet these default to ON.
  await expect(protx).toBeChecked();
  await expect(shared).toBeChecked();
  await expect(ctxReq).toBeChecked();
  await expect(page.getByTestId("settings-experimental-state-sharedMasternodeSends")).toHaveText("Default: on");

  // Override shared masternodes OFF on testnet.
  await shared.uncheck();
  await expect(shared).not.toBeChecked();
  await expect(page.getByTestId("settings-experimental-state-sharedMasternodeSends")).toHaveText("Overridden");

  // Toggle back ON clears the override.
  await shared.check();
  await expect(page.getByTestId("settings-experimental-state-sharedMasternodeSends")).toHaveText("Default: on");
  await expect(page.getByTestId("settings-experimental-reset")).toBeDisabled();
});

test("Overriding shared masternode sends on mainnet enables shared setup in Masternodes", async ({ page }) => {
  await page.goto(fixtureUrl("sh-capability-active", "light", "&network=mainnet"));
  // On mainnet by default, shared setup is held off.
  await page.getByTestId("sidebar-masternodes").click();
  await page.getByTestId("mn-shared").click();
  await expect(page.getByTestId("sh-start-off")).toBeVisible();
  await expect(page.getByTestId("sh-start-one").getByRole("radio")).toBeDisabled();
  await page.getByTestId("sh-start").getByRole("button", { name: "Close" }).click();

  // Enable shared masternode transactions in Settings ▸ Advanced.
  await page.getByTestId("sidebar-settings").click();
  await page.getByTestId("settings-tabs-advanced").click();
  await page.getByTestId("settings-experimental-sharedMasternodeSends").check();

  // Return to Masternodes: shared setup is now unlocked on mainnet.
  await page.getByTestId("sidebar-masternodes").click();
  await page.getByTestId("mn-shared").click();
  await expect(page.getByTestId("sh-start-off")).toHaveCount(0);
  await expect(page.getByTestId("sh-start-one").getByRole("radio")).toBeEnabled();
});
