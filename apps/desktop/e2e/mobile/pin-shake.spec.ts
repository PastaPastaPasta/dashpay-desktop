import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./base";
import { checkOneDot, checkShake, holdAt, holdTimers, pressInto, refuse, release, stopFrames } from "../pinShake";
import { fromMore, leaveAndReturn, openPhone } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

// A wrong PIN's dots shake filled, then go. The entry itself is empty from the refusal on
// (`data-count` 0, Delete off); only the drawing keeps its six dots for the shake. A key pressed
// during the shake starts the next entry at once with its own dot. Nothing moves; reduced motion,
// leaving the app, and anything that ends the shake early clear the dots at once.

test.describe.configure({ timeout: 90_000 });

/** The lock screen's pad (`unlock`: the fixture wallet's lock; Face ID, when there, is cancelled). */
async function lockToPad(page: Page, extra = "", theme: "light" | "dark" = "light") {
  await openPhone(page, "funded", theme, `&prompt=cancel${extra}`);
  await fromMore(page, "lock");
  await page.getByTestId("lock-screen").waitFor();
  await leaveAndReturn(page);
  await expect(page.getByTestId("lock-pin-keys")).toBeVisible();
  await page.getByTestId("fixture-system-prompt").waitFor({ state: "detached" }).catch(() => undefined);
}

async function shakeOnLock(page: Page) {
  await refuse(page, "lock-pin", "lock-error");
  await expect(page.getByTestId("lock-error")).not.toHaveText("");
  await page.waitForTimeout(700);
  checkShake(await stopFrames(page));
}

const SIZES = [
  ["390 × 844", { width: 390, height: 844 }, ""],
  ["360 × 640, text ×1.3", { width: 360, height: 640 }, "&textScale=1.3"],
] as const;

for (const [name, size, extra] of SIZES)
  for (const theme of ["light", "dark"] as const)
    test(`lock screen, ${name}, ${theme}: the dots shake filled and then go, the entry is empty, nothing moves`, async ({ page }) => {
      await page.setViewportSize(size);
      await lockToPad(page, extra, theme);
      await shakeOnLock(page);
      await expect(page.getByTestId("lock-error")).toHaveText("Wrong PIN");
      // Said once, by the line; the dots say nothing for the refusal and Delete has nothing to take.
      await expect(page.getByTestId("lock-error")).toHaveAttribute("role", "alert");
      await expect(page.getByTestId("lock-pin-said")).toHaveText("");
      await expect(page.getByTestId("lock-pin-delete")).toBeDisabled();
    });

for (const [kind, extra] of [["PIN and Face ID", ""], ["PIN only", "&unlock=pin-nobio"]] as const)
  test(`lock screen, ${kind}: a key pressed early or late in the shake starts the next entry with its one dot`, async ({ page }) => {
    await lockToPad(page, extra);
    for (const ms of [50, 380]) {
      await refuse(page, "lock-pin", "lock-error");
      const { at, into } = await pressInto(page, "lock-pin", "1", ms);
      await page.waitForTimeout(600);
      checkOneDot(await stopFrames(page), at, into);
      // It counts: the screen reader hears one entered, Delete takes it back.
      await expect(page.getByTestId("lock-pin-said")).toHaveText("1 of 6 entered");
      await page.getByTestId("lock-pin-delete").click();
      await expect(page.getByTestId("lock-pin-dots")).toHaveAttribute("data-count", "0");
    }
  });

test("lock screen, PIN only: the same shake", async ({ page }) => {
  await lockToPad(page, "&unlock=pin-nobio");
  await shakeOnLock(page);
});

test("a device-unlock wallet has no PIN pad to shake", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=device&prompt=cancel");
  await fromMore(page, "lock");
  await page.getByTestId("lock-device").waitFor();
  await expect(page.getByTestId("lock-pin-dots")).toHaveCount(0);
});

test("reduced motion: no shake, the dots clear with the refusal as before", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await lockToPad(page);
  await refuse(page, "lock-pin", "lock-error");
  await expect(page.getByTestId("lock-error")).toHaveText("Wrong PIN");
  await page.waitForTimeout(300);
  const frames = await stopFrames(page);
  const say = JSON.stringify(frames.map(({ filled, count, shaking, line }) => ({ filled, count, shaking, line })));
  expect(frames.some((f) => f.shaking), say).toBe(false);
  const refused = frames.findIndex((f) => f.line !== "");
  expect(refused, say).toBeGreaterThan(0);
  for (const f of frames.slice(refused)) expect(f.filled, say).toBe(0);
});

test("leaving the app during the shake drops the kept dots at once", async ({ page }) => {
  await lockToPad(page);
  await refuse(page, "lock-pin", "lock-error");
  const seen = await page.evaluate(async () => {
    const dots = () => document.querySelector<HTMLElement>('[data-testid="lock-pin-dots"]')!;
    for (let i = 0; i < 120 && !dots().getAnimations().length; i++) await new Promise((r) => requestAnimationFrame(r));
    const filled = () => dots().querySelectorAll(".pin-dot.is-filled").length;
    const during = filled();
    window.__dwFixture!.shellEvent({ kind: "presence", state: "away" });
    // The app hears it once every listener has (a microtask); read in the next task, with the shake still running.
    await new Promise((r) => setTimeout(r, 0));
    return { during, left: filled(), shaking: dots().getAnimations().some((a) => a.playState === "running") };
  });
  await stopFrames(page);
  expect(seen).toEqual({ during: 6, left: 0, shaking: true });
});

test("the wrong PIN that starts a wait shakes the same way; the wait line moves nothing", async ({ page }) => {
  await lockToPad(page, "&pinFailed=2");
  await refuse(page, "lock-pin", "lock-error");
  await expect(page.getByTestId("lock-error")).toHaveText(/^Try again in \d+:\d\d · \d+ tries left$/);
  await page.waitForTimeout(700);
  checkShake(await stopFrames(page));
  await expect(page.getByTestId("lock-error-wait-said")).toHaveText(/^Try again in /);
});

async function toReview(page: Page) {
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-send").tap();
  await page.getByTestId("pay-amount").waitFor();
  await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
  await page.getByTestId("pay-amount").fill("0.25");
  await page.getByTestId("pay-fee-line").waitFor();
  await page.getByTestId("pay-continue").tap();
  await expect(page.getByTestId("pay-confirm-pin-keys")).toBeVisible();
  await page.waitForTimeout(3500);
}

test("Send's PIN step: the same shake, and a key early in it starts the next entry", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio");
  await toReview(page);
  await refuse(page, "pay-confirm-pin", "pay-confirm-pin-status");
  await expect(page.getByTestId("pay-confirm-pin-status")).toHaveText("Wrong PIN");
  await page.waitForTimeout(700);
  checkShake(await stopFrames(page));
  await refuse(page, "pay-confirm-pin", "pay-confirm-pin-status");
  const { at, into } = await pressInto(page, "pay-confirm-pin", "1", 50);
  await page.waitForTimeout(600);
  checkOneDot(await stopFrames(page), at, into);
});

test("Change PIN: a wrong current PIN, and a confirmation that does not match, shake the same way", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio");
  await fromMore(page, "settings-security");
  await page.getByTestId("settings-change-pin").tap();
  await expect(page.getByTestId("settings-pin-sheet")).toContainText("Current PIN");
  await refuse(page, "settings-pin", "settings-pin-status");
  await expect(page.getByTestId("settings-pin-status")).toHaveText("Wrong PIN");
  await page.waitForTimeout(700);
  checkShake(await stopFrames(page));

  await enterPin(page, "settings-pin", PIN);
  await expect(page.getByTestId("settings-pin-sheet")).toContainText("New PIN");
  await enterPin(page, "settings-pin", "246810");
  await expect(page.getByTestId("settings-pin-sheet")).toContainText("Confirm PIN");
  // Two confirmations that do not match: the second goes back to a new PIN. Each shakes filled, and the
  // title is the one it ends on from the refusal's first frame (as before: both change in one commit).
  for (const title of ["Confirm PIN", "New PIN"]) {
    await refuse(page, "settings-pin", "settings-pin-status");
    await expect(page.getByTestId("settings-pin-status")).toHaveText("Doesn't match");
    await page.waitForTimeout(700);
    const frames = await stopFrames(page);
    checkShake(frames);
    for (const f of frames.filter((f) => f.t >= 0)) expect(f.title, `t=${f.t}`).toContain(title);
  }
});

// Frame strips for the pull request: DW_PIN_SHAKE_SHOTS=<dir> writes the screen at 0, 120 and 240 ms
// into the shake and after it, with the boxes to crop by. Fixture PIN only.
const SHOTS = process.env.DW_PIN_SHAKE_SHOTS;
for (const [name, size, extra] of SIZES)
  for (const theme of ["light", "dark"] as const)
    test(`frame strip, ${name}, ${theme}`, async ({ page }, info) => {
      test.skip(!SHOTS, "shots only when asked");
      await page.setViewportSize(size);
      await holdTimers(page);
      await lockToPad(page, extra, theme);
      await page.evaluate(() => void ((window as unknown as { __dwHold400: boolean }).__dwHold400 = true));
      await refuse(page, "lock-pin", "lock-error");
      await stopFrames(page);
      await expect(page.getByTestId("lock-pin-dots")).toHaveClass(/is-shaking/);
      const dir = join(SHOTS!, info.project.name);
      mkdirSync(dir, { recursive: true });
      const tag = `${size.width}x${size.height}-${theme}`;
      const boxes = await page.evaluate(() => {
        const r = (s: string) => document.querySelector(s)!.getBoundingClientRect().toJSON();
        return { dots: r('[data-testid="lock-pin-dots"]'), line: r('[data-testid="lock-error"]'), keys: r('[data-testid="lock-pin-keys"]') };
      });
      writeFileSync(join(dir, `${tag}.json`), JSON.stringify(boxes));
      for (const ms of [0, 120, 240]) {
        await holdAt(page, "lock-pin", ms);
        await page.screenshot({ path: join(dir, `${tag}-${ms}.png`) });
      }
      await release(page, "lock-pin");
      await page.waitForTimeout(500);
      await expect(page.getByTestId("lock-pin-dots").locator(".is-filled")).toHaveCount(0);
      await page.screenshot({ path: join(dir, `${tag}-after.png`) });
    });
