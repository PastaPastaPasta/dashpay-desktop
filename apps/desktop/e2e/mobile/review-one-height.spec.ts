import { expect, test } from "@playwright/test";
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
      await page.evaluate(() => {
        const w = window as unknown as { __heights: number[]; __release: () => void };
        w.__release = window.__dwFixture!.hold("payment_authentication" as never);
        w.__heights = [];
        const moving = () => document.getAnimations().some((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity);
        let openingAnimationHasRegistered = false;
        const tick = () => {
          const s = document.querySelector<HTMLElement>('[data-testid="pay-confirm"]');
          if (s && moving()) openingAnimationHasRegistered = true;
          if (s && openingAnimationHasRegistered && !moving()) w.__heights.push(Math.round(s.getBoundingClientRect().height * 2) / 2);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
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
