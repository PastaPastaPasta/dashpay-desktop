import { expect, test, type Page } from "./base";
import { fromMore, leaveAndReturn, openPhone, settle } from "./phone";

// Quick receive on a phone's lock screen: Share passes on what the QR says, and only that, to the device's share
// sheet; the wallet stays locked behind it and after it; the sheet closes one way, by its ×.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

/** The device's share sheet: what it was given, and (`held`) one that stays up until `__releaseShare`. */
async function shareSheet(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: unknown[]; __holdShare?: boolean; __releaseShare?: () => void };
    w.__shared = [];
    navigator.share = async (data) => {
      w.__shared.push(data);
      if (w.__holdShare) await new Promise<void>((resolve) => (w.__releaseShare = resolve));
    };
  });
}

async function quickReceive(page: Page, project: string) {
  await shareSheet(page);
  await openPhone(page, "funded", "light", "", os(project));
  await fromMore(page, "lock");
  await page.getByTestId("lock-receive").tap();
  await page.getByTestId("quick-receive-qr").waitFor();
  await settle(page);
}

/** Whether the wallet is locked, and what of the lock screen shows. */
const lockState = (page: Page) =>
  page.evaluate(() => ({
    lock: !!document.querySelector('[data-testid="lock-screen"]'),
    pad: !!document.querySelector('[data-testid="lock-pin-key-1"]'),
    sheet: !!document.querySelector('[data-testid="quick-receive"]'),
    wallet: !!document.querySelector('[data-testid="tab-home"], [data-testid="hero"]'),
  }));

test("Share passes on the QR's link and nothing else, once; the wallet stays locked", async ({ page }, info) => {
  await quickReceive(page, info.project.name);
  const address = (await page.getByTestId("quick-receive-address").locator(".address-line").getAttribute("title"))!;
  expect(address).toMatch(/^[Xy][1-9A-HJ-NP-Za-km-z]{33}$/);
  await page.getByTestId("quick-receive-share").tap();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared)).toEqual([{ title: "Quick receive", text: `dash:${address}` }]);
  expect(await lockState(page)).toEqual({ lock: true, pad: true, sheet: true, wallet: false });
});

test("one way to close: the × closes it, with no Done beside it, and the lock stays", async ({ page }, info) => {
  await quickReceive(page, info.project.name);
  await expect(page.getByTestId("quick-receive-done")).toHaveCount(0);
  await page.getByTestId("quick-receive").getByRole("button", { name: "Close" }).tap();
  await expect(page.getByTestId("quick-receive")).toHaveCount(0);
  expect(await lockState(page)).toEqual({ lock: true, pad: true, sheet: false, wallet: false });
});

test("leaving and coming back while the share sheet is up is as leaving and coming back without it", async ({ page }, info) => {
  await quickReceive(page, info.project.name);
  await leaveAndReturn(page);
  await settle(page);
  const without = await lockState(page);
  expect(without.wallet).toBe(false);

  await quickReceive(page, info.project.name);
  await page.evaluate(() => ((window as unknown as { __holdShare: boolean }).__holdShare = true));
  await page.getByTestId("quick-receive-share").tap();
  await leaveAndReturn(page);
  await page.evaluate(() => (window as unknown as { __releaseShare?: () => void }).__releaseShare?.());
  await settle(page);
  expect(await lockState(page)).toEqual(without);
});
