import { expect, test } from "./base";
import { openPhone, settle } from "./phone";

// B-19, B-03: a PIN wallet's review keeps one height from opening, while its policy is still read (the pad's room
// is held), to the PIN and to sending, at every phone size and text size. Every frame where nothing animates is
// recorded; there is one height among them.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
const SIZES = [
  [360, 640],
  [360, 740],
  [375, 667],
  [390, 844],
  [412, 915],
] as const;
/** The review's sheet. Its frames count from its opening's start as the browser tells it (a busy one can draw no frame of
 * the opening at all), once the amount's number pad has gone: the sheet's first frame still leaves room for the pad. */
const SHEET = '.sheet:is([data-testid="pay-confirm"], :has([data-testid="pay-confirm"]))';

for (const [width, height] of SIZES)
  for (const scale of ["1", "1.3"])
    test(`on a ${width} × ${height} phone at text size ${scale}, the review keeps one height while its policy is read, at the PIN and sending`, async ({ page }, info) => {
      test.slow();
      await page.setViewportSize({ width, height });
      await openPhone(page, "fiat", "light", `&unlock=pin-nobio&hold=draft_broadcast&textScale=${scale}`, os(info.project.name));
      await page.getByTestId("tab-money").tap();
      await page.getByTestId("money-send").tap();
      await page.getByTestId("pay-address").fill("XNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
      await page.getByTestId("compact-title").tap();
      await settle(page);
      await page.getByTestId("pay-amount").tap().catch(() => undefined);
      for (const k of "0.25") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
      await page.getByTestId("pay-fee-line").waitFor();
      await settle(page);
      await page.evaluate((sheet) => {
        const w = window as unknown as { __heights: number[]; __release: () => void };
        w.__release = window.__dwFixture!.hold("payment_authentication" as never);
        w.__heights = [];
        const moving = () => document.getAnimations().some((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity);
        let opened = false;
        document.addEventListener("animationstart", (e) => void (opened ||= (e.target as Element).matches(sheet)));
        const typing = () => document.querySelector('[data-testid="amount-keypad"]') !== null;
        const tick = () => {
          const s = document.querySelector<HTMLElement>('[data-testid="pay-confirm"]');
          if (s && opened && !typing() && !moving()) w.__heights.push(Math.round(s.getBoundingClientRect().height * 2) / 2);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, SHEET);
      await page.getByTestId("pay-continue").tap();
      // The policy still being read: the pad's room is held.
      await expect(page.getByTestId("pay-confirm-pad-ahead")).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await page.waitForTimeout(600);
      await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
      await expect(page.getByTestId("pay-confirm-pin-key-1")).toBeEnabled({ timeout: 15_000 });
      await settle(page);
      for (const d of "123456") await page.getByTestId(`pay-confirm-pin-key-${d}`).tap();
      await expect(page.getByTestId("pay-confirm-pin")).toContainText("Sending");
      await settle(page);
      const heights = await page.evaluate(() => (window as unknown as { __heights: number[] }).__heights);
      expect(heights.length).toBeGreaterThan(10);
      expect([...new Set(heights)], "the review sheet's heights").toHaveLength(1);
    });

for (const [width, height] of SIZES)
  for (const scale of ["1", "1.3"])
    test(`on a ${width} × ${height} phone at text size ${scale}, a PIN wallet with its biometric keeps one review height to the prompt; a cancelled prompt's pad grows it once`, async ({ page }, info) => {
      test.slow();
      await page.setViewportSize({ width, height });
      await openPhone(page, "fiat", "light", `&prompt=hold&textScale=${scale}`, os(info.project.name));
      await page.getByTestId("tab-money").tap();
      await page.getByTestId("money-send").tap();
      await page.getByTestId("pay-address").fill("XNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
      await page.getByTestId("compact-title").tap();
      await settle(page);
      await page.getByTestId("pay-amount").tap().catch(() => undefined);
      for (const k of "0.25") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
      await page.getByTestId("pay-fee-line").waitFor();
      await settle(page);
      await page.evaluate((sheet) => {
        const w = window as unknown as { __heights: { height: number; pad: boolean; reading: boolean; pressable: boolean }[]; __release: () => void };
        w.__release = window.__dwFixture!.hold("payment_authentication" as never);
        w.__heights = [];
        const moving = () => document.getAnimations().some((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity);
        let opened = false;
        document.addEventListener("animationstart", (e) => void (opened ||= (e.target as Element).matches(sheet)));
        const typing = () => document.querySelector('[data-testid="amount-keypad"]') !== null;
        const tick = () => {
          const s = document.querySelector<HTMLElement>('[data-testid="pay-confirm"]');
          const send = document.querySelector<HTMLButtonElement>('[data-testid="pay-confirm-send"]');
          if (s && opened && !typing() && !moving())
            w.__heights.push({
              height: Math.round(s.getBoundingClientRect().height * 2) / 2,
              pad: !!document.querySelector('[data-testid="pay-confirm-pin-key-1"]'),
              reading: !!send?.disabled && !!send.querySelector(".dash-button-spinner"),
              pressable: !!send && !send.disabled && !send.querySelector(".dash-button-spinner"),
            });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, SHEET);
      await page.getByTestId("pay-continue").tap();
      // The policy still being read: Send in its place, not yet pressable.
      const send = page.getByTestId("pay-confirm-send");
      await expect(send).toBeDisabled({ timeout: 15_000 });
      // A slow read shows progress: Send's own spinner, in its box.
      await expect(send.locator(".dash-button-spinner")).toBeVisible();
      await settle(page);
      await page.waitForTimeout(600);
      await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
      await expect(send).toBeEnabled({ timeout: 15_000 });
      await expect(send.locator(".dash-button-spinner"), "the spinner gone once Send can be pressed").toHaveCount(0);
      await settle(page);
      // Tapped once it was seen ready, which a busy browser may take a while to draw.
      const drawn = () => page.evaluate(() => (window as unknown as { __heights: { pad: boolean; pressable: boolean }[] }).__heights);
      await expect.poll(async () => (await drawn()).some((h) => h.pressable), "frames with Send pressable, no spinner").toBe(true);
      await expect.poll(async () => (await drawn()).filter((h) => !h.pad).length, "frames before the prompt").toBeGreaterThan(10);
      await send.tap();
      await page.getByTestId("fixture-system-prompt").waitFor();
      await settle(page);
      await page.evaluate(() => window.__dwFixture!.answerPrompt("cancel"));
      await expect(page.getByTestId("pay-confirm-pin-key-1")).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await expect.poll(() => page.evaluate(() => (window as unknown as { __heights: { pad: boolean }[] }).__heights.filter((h) => h.pad).length), { timeout: 5_000 }).toBeGreaterThan(5);
      const heights = await page.evaluate(() => (window as unknown as { __heights: { height: number; pad: boolean; reading: boolean; pressable: boolean }[] }).__heights);
      expect(heights.some((h) => h.reading), "frames with Send's spinner while the policy is read").toBe(true);
      const before = [...new Set(heights.filter((h) => !h.pad).map((h) => h.height))];
      const after = [...new Set(heights.filter((h) => h.pad).map((h) => h.height))];
      expect(before, "one height from opening to the prompt").toHaveLength(1);
      expect(after, "the pad's height, once").toHaveLength(1);
      expect(after[0], "the pad grows the sheet, never shrinks it").toBeGreaterThanOrEqual(before[0]);
    });
