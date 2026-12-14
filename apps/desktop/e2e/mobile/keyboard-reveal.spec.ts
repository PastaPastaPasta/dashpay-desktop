import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { fromMore, keyboardHeight, openPhone, raiseKeyboard, settle } from "./phone";

// The system keyboard's reveal, measured in the first frame after the window shrinks, so the result does
// not depend on how fast the machine draws: iPhone SE's height and Android's 360 × 740.
const SIZES = {
  "iphone-webkit": { os: "ios", width: 375, height: 667, insets: "&safeTop=20&safeBottom=0" },
  "iphone-chromium": { os: "ios", width: 375, height: 667, insets: "&safeTop=20&safeBottom=0" },
  "android-chromium": { os: "android", width: 360, height: 740, insets: "&safeTop=24&safeBottom=16" },
} as const;

function size(info: TestInfo) {
  return SIZES[info.project.name as keyof typeof SIZES];
}

/** Settings ▸ Security ▸ the recovery phrase's passphrase sheet, its field focused, no keyboard yet. */
async function focusPassphrase(page: Page, info: TestInfo) {
  const s = size(info);
  await page.setViewportSize({ width: s.width, height: s.height });
  await openPhone(page, "funded", "light", `${s.insets}&unlock=passphrase`, s.os);
  await settle(page);
  await fromMore(page, "settings-security");
  await page.getByTestId("page-settings").waitFor();
  await page.getByTestId("settings-security-recovery-phrase").tap();
  const field = page.getByTestId("recovery-passphrase-field");
  await field.waitFor();
  await settle(page);
  await field.tap();
  await settle(page);
  return s;
}

const bodyOf = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector('[data-testid="recovery-passphrase-field"]')!.closest(".sheet-body")!;
    return { top: body.scrollTop, overflows: body.scrollHeight > body.clientHeight };
  });

test("the focused field is above the sheet's pinned Submit in the first frame the keyboard is up", async ({ page }, info) => {
  const s = await focusPassphrase(page, info);
  // Read where the field and Submit are on the first frame after the resize, after the app's own reveal
  // (its resize listener came first, so its frame callback runs first).
  await page.evaluate(() => {
    addEventListener(
      "resize",
      () =>
        requestAnimationFrame(() => {
          const rect = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
          (window as { __firstFrame?: object }).__firstFrame = { field: rect("recovery-passphrase-field").bottom, submit: rect("recovery-passphrase-submit").top, end: innerHeight };
        }),
      { once: true },
    );
  });
  await raiseKeyboard(page, s.os, keyboardHeight(s.os, s.height), { width: s.width, height: s.height });
  const first = await page.evaluate(() => (window as { __firstFrame?: { field: number; submit: number; end: number } }).__firstFrame);
  expect(first, "no frame after the resize").toBeTruthy();
  expect(first!.submit).toBeLessThanOrEqual(first!.end);
  expect(first!.field, `field ends at ${first!.field}, Submit starts at ${first!.submit}`).toBeLessThanOrEqual(first!.submit);
});

test("a sheet that overflows only after its field took focus goes back to its top when the keyboard goes", async ({ page }, info) => {
  const s = await focusPassphrase(page, info);
  expect((await bodyOf(page)).overflows).toBe(false);
  // The sheet grows after focus, as a sheet still filling in does: past the screen, with the field low enough
  // for the keyboard to cover it.
  const step = '[data-layout="compact"] .sheet-step:has([data-testid="recovery-passphrase-field"])';
  await page.addStyleTag({ content: `${step} { padding-bottom: 700px; } ${step} .secret-form { margin-top: 200px; }` });
  await settle(page);
  expect(await bodyOf(page)).toEqual({ top: 0, overflows: true });
  const before = await page.getByTestId("recovery-passphrase-field").boundingBox();
  const full = { width: s.width, height: s.height };
  await raiseKeyboard(page, s.os, keyboardHeight(s.os, s.height), full);
  await settle(page);
  expect((await bodyOf(page)).top).toBeGreaterThan(0);
  await raiseKeyboard(page, s.os, 0, full);
  await settle(page);
  await expect.poll(async () => (await bodyOf(page)).top).toBe(0);
  expect(await page.getByTestId("recovery-passphrase-field").boundingBox()).toEqual(before);
});
