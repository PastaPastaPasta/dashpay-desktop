import { expect, test, type Page } from "@playwright/test";
import { MAIN_PHRASE } from "../../src/fixture/vault";
import { seriousAxeViolations, settleAnimations } from "../axe";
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

test("no secure hardware: restore asks for a passphrase at once, with no PIN pad", async ({ page }) => {
  await openPhone(page, "no-wallet", "light", "&pin=noHardware&phoneLock=none");
  await page.getByTestId("onboarding-restore").tap();
  await page.getByTestId("restore-input").fill(MAIN_PHRASE);
  await page.getByTestId("restore-finish").tap();
  await expect(page.getByTestId("onboarding-passphrase-new")).toBeVisible();
  await expect(page.getByTestId("onboarding-device-no-lock")).toHaveText(UNSUPPORTED);
  await expect(page.getByTestId("onboarding-pin")).toHaveCount(0);
  await expect(page.getByTestId("onboarding-device-lock")).toHaveCount(0);
});

test("no secure hardware: the reset with the recovery phrase sets a passphrase, with no PIN pad and no phone lock", async ({ page }) => {
  await resetWithThePhrase(page, "&pin=noHardware");
  await expect(page.getByTestId("forgot-new-new")).toBeVisible();
  await expect(page.getByTestId("forgot-pin-keys")).toHaveCount(0);
  await expect(page.getByTestId("forgot-pin-advanced")).toHaveCount(0);
  await expect(page.getByTestId("forgot-device-lock")).toHaveCount(0);
});

test("no secure hardware: Security offers a passphrase wallet no move to a PIN, and a PIN wallet keeps Change PIN", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase&pin=noHardware");
  await fromMore(page, "settings-security");
  await expect(page.getByTestId("settings-change-passphrase")).toBeVisible();
  await expect(page.getByTestId("settings-protection-advanced")).toHaveCount(0);
  await expect(page.getByTestId("settings-use-pin")).toHaveCount(0);

  await openPhone(page, "funded", "light", "&unlock=pin-nobio&pin=noHardware");
  await fromMore(page, "settings-security");
  await expect(page.getByTestId("settings-change-pin")).toBeVisible();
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

/** What a screen reader can reach, as `role "name"` lines. Chromium: the browser's own accessibility
 * tree, whose `inert` and `aria-hidden` content is ignored (Playwright's aria snapshot keeps it).
 * WebKit: the same rule read from the page. */
async function reachable(page: Page): Promise<string[]> {
  if (test.info().project.name.includes("chromium")) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string } }[] };
    await cdp.detach();
    return nodes.filter((n) => !n.ignored && n.role && n.name?.value).map((n) => `${n.role!.value} "${n.name!.value}"`);
  }
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, h1, h2, h3, [role="dialog"], [role="group"]')]
      .filter((el) => !el.closest('[inert], [aria-hidden="true"]') && el.getClientRects().length > 0)
      .map((el) => {
        const role = el.getAttribute("role") ?? (el.tagName === "BUTTON" ? "button" : "heading");
        const name = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
        return `${role} "${name}"`;
      }),
  );
}

/** With the step's Advanced open, a screen reader reaches the sheet (its title, Close and its one
 * choice) and nothing of the step under it: the sheet is not drawn inside the step, and the app
 * under it is inert. Closed, the step is all there again. */
async function onlyTheSheetIsExposed(page: Page, prefix: "onboarding" | "forgot") {
  await page.getByTestId(`${prefix}-pin-advanced`).tap();
  const sheet = page.getByTestId(`${prefix}-pin-advanced-sheet`);
  await expect(sheet).toBeVisible();
  await settleAnimations(page);
  const open = await reachable(page);
  for (const shown of ['dialog "Advanced options"', 'heading "Advanced options"', 'button "Close"', 'button "Use a passphrase instead"']) expect(open, shown).toContain(shown);
  for (const hidden of ['group "PIN pad"', 'button "1"', 'button "0"', 'button "Delete"', 'button "Advanced options"', 'button "Back"']) expect(open, hidden).not.toContain(hidden);
  expect(open.filter((line) => line === 'button "Close"'), "only the sheet's Close").toHaveLength(1);
  expect(await sheet.evaluate((el) => el.closest(".pin-step") === null && el.closest("#root") === null)).toBe(true);
  expect(await seriousAxeViolations(page)).toEqual([]);
  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toHaveCount(0);
  const closed = await reachable(page);
  for (const back of ['group "PIN pad"', 'button "1"', 'button "Advanced options"']) expect(closed, back).toContain(back);
}

/** A PIN wallet's lock screen ▸ Forgot PIN ▸ the recovery phrase ▸ Continue. */
async function resetWithThePhrase(page: Page, extra = "") {
  await openPhone(page, "funded", "light", `&prompt=cancel&unlock=pin-nobio${extra}`);
  await fromMore(page, "lock");
  await expect(page.getByTestId("lock-pin-keys")).toBeVisible();
  await page.getByTestId("lock-forgot").tap();
  await page.getByTestId("forgot-passphrase").waitFor();
  await page.locator('[data-testid="forgot-wallet"], [data-testid="forgot-accept"], [data-testid="forgot-phrase-input"]').first().waitFor();
  if (await page.getByTestId("forgot-wallet").count()) await page.getByTestId("forgot-wallet").first().tap();
  if (await page.getByTestId("forgot-accept").count()) await page.getByTestId("forgot-accept").tap();
  await page.getByTestId("forgot-phrase-input").fill(MAIN_PHRASE);
  await page.getByTestId("forgot-continue").tap();
}

async function toResetNewPin(page: Page) {
  await resetWithThePhrase(page);
  await expect(page.getByTestId("forgot-pin-keys")).toBeVisible();
}

async function toSetPin(page: Page) {
  await openPhone(page, "no-wallet");
  await page.getByTestId("onboarding-create").tap();
  await page.getByTestId("onboarding-pin-keys").waitFor();
}

test("Set a PIN's Advanced opens its sheet every time, and its one choice is the passphrase", async ({ page }) => {
  await toSetPin(page);
  await advancedIsTheSheet(page, "onboarding", "onboarding-passphrase-new");
});

test("the new PIN after a reset with the recovery phrase has the same Advanced: a sheet", async ({ page }) => {
  await toResetNewPin(page);
  await advancedIsTheSheet(page, "forgot", "forgot-new-new");
});

test("Set a PIN's Advanced sheet is what a screen reader reaches, and the pad under it is not", async ({ page }) => {
  await toSetPin(page);
  await onlyTheSheetIsExposed(page, "onboarding");
});

test("the reset's new PIN: its Advanced sheet is what a screen reader reaches, and the pad under it is not", async ({ page }) => {
  await toResetNewPin(page);
  await onlyTheSheetIsExposed(page, "forgot");
});
