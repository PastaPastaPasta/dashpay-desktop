import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "./helpers";
import { checkOneDot, checkShake, holdAt, holdTimers, pressInto, refuse, release, stopFrames } from "./pinShake";

// A window's PIN lock (a PIN wallet from a phone) draws the same pad: a wrong PIN's dots shake
// filled, then go, and a key pressed during the shake starts the next entry (e2e/mobile/pin-shake.spec.ts).

async function pinLock(page: Page, theme: "light" | "dark") {
  await page.goto(fixtureUrl("funded", theme, "&device=ios&unlock=pin-nobio&prompt=cancel"));
  await expect(page.getByTestId("page-home")).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => {
    await page.evaluate(() => window.__dwFixture?.shellCommand({ kind: "lock" }));
    return page.getByTestId("lock-screen").count();
  }, { timeout: 20_000 }).toBe(1);
  await page.evaluate(() => {
    window.__dwFixture!.shellEvent({ kind: "presence", state: "away" });
    window.__dwFixture!.shellEvent({ kind: "presence", state: "front" });
  });
  await expect(page.getByTestId("lock-pin-keys")).toBeVisible();
}

for (const theme of ["light", "dark"] as const)
  test(`a window's PIN lock, ${theme}: the dots shake filled and then go; a key in the shake gives one dot`, async ({ page }) => {
    await pinLock(page, theme);
    await refuse(page, "lock-pin", "lock-error");
    await expect(page.getByTestId("lock-error")).toHaveText("Wrong PIN");
    await page.waitForTimeout(700);
    checkShake(await stopFrames(page));
    await refuse(page, "lock-pin", "lock-error");
    const { at, into } = await pressInto(page, "lock-pin", "1", 50);
    await page.waitForTimeout(600);
    checkOneDot(await stopFrames(page), at, into);
  });

const SHOTS = process.env.DW_PIN_SHAKE_SHOTS;
for (const theme of ["light", "dark"] as const)
  test(`frame strip, window, ${theme}`, async ({ page }, info) => {
    test.skip(!SHOTS, "shots only when asked");
    await holdTimers(page);
    await pinLock(page, theme);
    await page.evaluate(() => void ((window as unknown as { __dwHold400: boolean }).__dwHold400 = true));
    await refuse(page, "lock-pin", "lock-error");
    await stopFrames(page);
    await expect(page.getByTestId("lock-pin-dots")).toHaveClass(/is-shaking/);
    const dir = join(SHOTS!, `window-${info.project.name}`);
    mkdirSync(dir, { recursive: true });
    const tag = `window-${theme}`;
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
