import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";
import { expectSameParts, partBoxes, type Box } from "./moneyGeometry";

// The owner, on Transfer: "This ui needs improvements. Namely the uncentered 'to'" and "Avoid layout
// shifts between these two states" (empty, and after Max). The acceptance tests: From and To are rows of
// one height with their words centred and the swap on the line between them; and the sheet's parts keep
// their boxes (±0.5 px) from empty through a digit, Max, eight decimals, an amount over the balance, and
// a swapped route. Both phones and an SE, text size 1, 1.3 and 1.6, right to left, dark.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

const PARTS = {
  sheet: '[data-testid="transfer-sheet"]',
  ends: ".transfer-ends",
  from: '[data-testid="transfer-from"]',
  to: '[data-testid="transfer-to"]',
  swap: ".transfer-swap",
  amount: ".ph-amount-row",
  fee: '[data-testid="transfer-fee"]',
  go: '[data-testid="transfer-continue"]',
};

async function open(page: Page, extra = "", theme: "light" | "dark" = "light") {
  await openPhone(page, "funded", theme, extra, os(test.info().project.name));
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("amount-keypad").waitFor();
  await settle(page);
}

async function key(page: Page, text: string) {
  for (const k of text) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
  await settle(page);
}

async function clear(page: Page) {
  await page.getByTestId("transfer-amount").fill("");
  await settle(page);
}

const parts = (page: Page) => partBoxes(page.locator("body"), PARTS);
const mid = (b: Box) => b.y + b.height / 2;

/** "the uncentered 'to'": each end's label and its words share the row's centre; the rows are one
 * height; the swap's centre is on the line between them. */
async function expectEndsCentred(page: Page) {
  const m = await page.evaluate(() => {
    const box = (e: Element | null) => (e ? e.getBoundingClientRect() : null);
    const end = (id: string) => {
      const row = document.querySelector(`[data-testid="transfer-${id}"]`)!;
      const label = row.querySelector(".transfer-end-label");
      const words = [...row.querySelectorAll(":scope > .transfer-end-pool, :scope > .transfer-end-balance, :scope > .transfer-from-gap:not(.is-empty)")].map(box).filter((r) => r && r.height > 0) as DOMRect[];
      const r = box(row)!;
      return { row: { top: r.top, bottom: r.bottom }, label: box(label)!, top: Math.min(...words.map((w) => w.top)), bottom: Math.max(...words.map((w) => w.bottom)) };
    };
    const swap = box(document.querySelector(".transfer-swap"))!;
    const caption = box(document.querySelector('[data-testid="transfer-from-gap"]:not(.is-empty)'));
    // How far From's caption keeps from the swap across the row (negative: under it); null when they share no line.
    const clear = caption && caption.height > 0 && caption.bottom > swap.top && caption.top < swap.bottom ? Math.max(caption.left - swap.right, swap.left - caption.right) : null;
    return { from: end("from"), to: end("to"), swap: { top: swap.top, bottom: swap.bottom }, clear };
  });
  for (const id of ["from", "to"] as const) {
    const e = m[id];
    const rowMid = (e.row.top + e.row.bottom) / 2;
    expect(Math.abs((e.label.top + e.label.bottom) / 2 - rowMid), `${id}: label on the row's centre`).toBeLessThanOrEqual(1);
    expect(Math.abs((e.top + e.bottom) / 2 - rowMid), `${id}: words on the row's centre`).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(m.from.row.bottom - m.from.row.top - (m.to.row.bottom - m.to.row.top)), "From and To one height").toBeLessThanOrEqual(0.5);
  expect(Math.abs((m.swap.top + m.swap.bottom) / 2 - m.from.row.bottom), "the swap on the line between them").toBeLessThanOrEqual(0.5);
  if (m.clear !== null) expect(m.clear, "From's caption clear of the swap").toBeGreaterThanOrEqual(3.5);
}

async function walk(page: Page) {
  await expectEndsCentred(page);
  const empty = await parts(page);
  for (const step of [
    async () => key(page, "1"),
    async () => (await clear(page), await page.getByTestId("transfer-max").tap(), await expect(page.getByTestId("transfer-max")).toHaveAttribute("aria-pressed", "true"), await settle(page)),
    async () => (await clear(page), await key(page, "0.12345678")),
    async () => (await clear(page), await key(page, "99")),
  ]) {
    await step();
    // Measured with the fee (or why it cannot go) in its slot, not before its quote arrives.
    await expect(page.getByTestId("transfer-fee")).toHaveText(/\S/);
    await settle(page);
    expectSameParts(empty, await parts(page));
    await expectEndsCentred(page);
  }
  // A swapped route (From Shielded, no caption): the same boxes.
  await clear(page);
  await page.locator(".transfer-swap").tap();
  await settle(page);
  expectSameParts(empty, await parts(page));
  await expectEndsCentred(page);
}

for (const scale of ["1", "1.3", "1.6"])
  test(`From and To centred, nothing moves from empty to Max and on (text size ${scale})`, async ({ page }) => {
    await open(page, `&textScale=${scale}`);
    await walk(page);
  });

test("right to left, dark: the same", async ({ page }) => {
  await open(page, "&lang=ar", "dark");
  await walk(page);
});

test.describe("iPhone SE", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  for (const scale of ["1", "1.3"])
    test(`SE, text size ${scale}: centred, nothing moves, Continue above the keypad`, async ({ page }) => {
      test.skip(os(test.info().project.name) !== "ios");
      await open(page, `&textScale=${scale}&safeTop=20&safeBottom=0`);
      await walk(page);
      // The keypad slides up: both read once it has stopped, in the same frame.
      await settle(page);
      const { go, pad } = await page.evaluate(() => {
        const rect = (sel: string) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return { go: rect('[data-testid="transfer-continue"]'), pad: rect('[data-testid="amount-keypad"]') };
      });
      expect(go.y + go.height, "Continue whole above the keypad").toBeLessThanOrEqual(pad.y + 0.5);
    });
});

test("closing the keypad moves the sheet, not its parts", async ({ page }) => {
  await open(page);
  await key(page, "1");
  const up = await parts(page);
  await page.locator("#transfer-sheet-title").tap();
  await expect(page.getByTestId("amount-keypad")).toHaveCount(0);
  await settle(page);
  const down = await parts(page);
  const rel = (p: Record<string, Box | null>) => Object.fromEntries(Object.entries(p).map(([k, b]) => [k, b && { ...b, y: b.y - p.sheet!.y }]));
  const a = rel(up);
  const b = rel(down);
  delete a.sheet;
  delete b.sheet;
  expectSameParts(a, b);
  expect(mid(down.sheet!)).toBeGreaterThanOrEqual(mid(up.sheet!) - 0.5);
});

test("From's balance is never elided from 1M at text size 1.3 on a 360-wide phone (#2321)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "funded", "light", "&textScale=1.3", os(test.info().project.name));
  await page.evaluate(() => {
    const f = (window as unknown as { __dwFixture: { world: { wallets: { summary: { balances: { confirmed: number; total: number } }; coins: { amount: number }[] }[] }; emit: (e: unknown) => void } }).__dwFixture;
    const w = f.world.wallets[0];
    w.summary.balances.confirmed = 119_999_999_000_000;
    w.summary.balances.total = 119_999_999_000_000;
    if (w.coins[0]) w.coins[0].amount = 119_999_999_000_000;
  });
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("amount-keypad").waitFor();
  await settle(page);
  const balance = page.getByTestId("transfer-from").locator(".transfer-end-balance");
  await expect(balance).toHaveText(/1[\s\u2009,]200[\s\u2009,]010\.\d{2}\s+tDASH/);
  const metrics = await balance.evaluate((el) => ({
    clientWidth: el.clientWidth,
    scrollWidth: el.scrollWidth,
    textOverflow: getComputedStyle(el).textOverflow,
  }));
  expect(metrics.textOverflow).not.toBe("ellipsis");
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
});

test("opening Transfer does not jump in height when the keypad arrives (#2438)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "funded", "light", "&safeTop=24&safeBottom=16", os(test.info().project.name));
  // Start rAF sampling before tapping Transfer so we capture every frame of the slide + keypad.
  await page.evaluate(() => {
    const samples: { height: number; top: number; keypad: boolean }[] = [];
    let afterKeypad = 0;
    (window as unknown as { __transferSamples: typeof samples; __transferDone: Promise<typeof samples> }).__transferSamples = samples;
    (window as unknown as { __transferDone: Promise<typeof samples> }).__transferDone = new Promise((resolve) => {
      const tick = () => {
        const sheet = document.querySelector<HTMLElement>('[data-testid="transfer-sheet"]');
        const keypad = document.querySelector('[data-testid="amount-keypad"]') !== null;
        if (sheet) {
          const r = sheet.getBoundingClientRect();
          samples.push({ height: sheet.offsetHeight, top: Math.round(r.top), keypad });
        }
        if (keypad) afterKeypad++;
        if (afterKeypad >= 20 || samples.length >= 180) resolve(samples);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });
  await page.getByTestId("shortcut-transfer").tap();
  const samples = await page.evaluate(() => (window as unknown as { __transferDone: Promise<{ height: number; top: number; keypad: boolean }[]> }).__transferDone);
  const settled = samples.at(-1)!;
  expect(settled.keypad).toBe(true);
  // Every visible frame once the sheet starts sliding in (top < 740) already has the final height.
  const visible = samples.filter((s) => s.top < 740);
  expect(visible.length).toBeGreaterThan(0);
  for (const s of visible) {
    expect(Math.abs(s.height - settled.height)).toBeLessThanOrEqual(2);
  }
});

test("a keypad press or held Delete spanning sheet animation settlement keeps input and stops repeating", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "funded", "light", "&safeTop=24&safeBottom=16", os(test.info().project.name));
  // Slow the sheet slide past the keypad's 180ms entrance so the keypad sits at its final position
  // in the scrim while the sheet is still sliding in, letting pointerdown land before settlement
  // and pointerup after.
  await page.addStyleTag({ content: ".sheet { animation-duration: 600ms !important; }" });
  await page.getByTestId("shortcut-transfer").tap();
  const key5 = page.getByTestId("amount-key-5");
  await key5.waitFor();
  await page.waitForTimeout(220);
  expect(await page.evaluate(() => document.querySelector('[data-testid="transfer-sheet"] [data-testid="amount-keypad"]') === null)).toBe(true);
  const box5 = (await key5.boundingBox())!;
  // Start pressing digit 5 while the sheet is still sliding in, hold across settlement, then release.
  await page.mouse.move(box5.x + box5.width / 2, box5.y + box5.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(480);
  await page.mouse.up();
  await expect(page.getByTestId("transfer-amount")).toHaveValue("5");
  // Once the press ends after settlement, the keypad has moved inside the sheet for aria-modal.
  await expect.poll(() => page.evaluate(() => !!document.querySelector('[data-testid="transfer-sheet"] [data-testid="amount-keypad"]'))).toBe(true);

  // Repeat with a held Delete spanning settlement: close and reopen Transfer, enter digits while
  // the slide animation is still running, hold Delete across settlement, release, and confirm
  // deleting stops instead of looping.
  await page.getByTestId("transfer-sheet").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("transfer-sheet")).toHaveCount(0);
  await page.getByTestId("shortcut-transfer").tap();
  const del = page.getByTestId("amount-key-delete");
  await del.waitFor();
  await page.waitForTimeout(220);
  for (const d of ["1", "2", "3", "4", "5", "6"]) await page.getByTestId(`amount-key-${d}`).dispatchEvent("click");
  await expect(page.getByTestId("transfer-amount")).toHaveValue("123456");
  // Confirm the keypad is still in the scrim (sheet animation has not settled yet).
  expect(await page.evaluate(() => document.querySelector('[data-testid="transfer-sheet"] [data-testid="amount-keypad"]') === null)).toBe(true);
  const boxDel = (await del.boundingBox())!;
  await page.mouse.move(boxDel.x + boxDel.width / 2, boxDel.y + boxDel.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  const afterRelease = await page.getByTestId("transfer-amount").inputValue();
  expect(afterRelease.length).toBeLessThan(6);
  // Wait long enough for several 80ms repeat intervals; the value must stay unchanged after release.
  await page.waitForTimeout(300);
  expect(await page.getByTestId("transfer-amount").inputValue()).toBe(afterRelease);
  await expect.poll(() => page.evaluate(() => !!document.querySelector('[data-testid="transfer-sheet"] [data-testid="amount-keypad"]'))).toBe(true);
});
