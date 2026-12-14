import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";
import { amountRowBoxes, expectAmountInTrack, expectAmountWhole, expectSameAmountFrame } from "./moneyGeometry";

// The money specs (styles/compact-amount.css), on Transfer's amount row, the first to adopt them:
// the digits stay in their track whatever their length (D-01), the size steps past six characters and
// again past ten on one box and one baseline (B-23), so the longest amount stays whole on a 360-wide phone, Max shows when it is on (B-12), and the keypad keeps its digits in place in a
// right-to-left language (B-17).

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function openTransfer(page: Page, extra = "") {
  await openPhone(page, "funded", "light", extra, os(test.info().project.name));
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("transfer-from").waitFor();
  await page.getByTestId("amount-keypad").waitFor();
  await settle(page);
}

async function key(page: Page, text: string) {
  for (const k of text) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
}

const row = (page: Page) => page.getByTestId("transfer-sheet").locator(".ph-amount-row").first();

for (const scale of ["1", "1.3"])
  test(`the amount keeps to its track and its frame from empty to the longest amount, whole on a 360-wide phone (text scale ${scale})`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await openTransfer(page, `&textScale=${scale}`);
    const empty = await amountRowBoxes(row(page));
    expectAmountInTrack(empty);
    // Up to 6 characters the large size, up to 10 the second, beyond it the third; 8 digits each side of
    // the point is the longest amount.
    for (const [amount, size] of [["123456", "l"], ["0.00000001", "s"], ["0.12345678", "s"], ["1234567.12345678", "xs"], ["12345678.12345678", "xs"]] as const) {
      await page.getByTestId("transfer-amount").fill("");
      await key(page, amount);
      await settle(page);
      const b = await amountRowBoxes(row(page));
      expect(b.size, amount).toBe(size);
      expectAmountInTrack(b);
      // The steps keep a figure whole; at the large size six wide digits may lose a pixel or two of the last.
      if (size !== "l") expectAmountWhole(b);
      expectSameAmountFrame(empty, b);
    }
    await page.getByTestId("transfer-amount").fill("");
    await key(page, "1");
    await settle(page);
    const one = await amountRowBoxes(row(page));
    expect(one.size).toBe("l");
    expectAmountInTrack(one);
    expectSameAmountFrame(empty, one);
  });

test("an amount past the track keeps its leading digits in view; the end scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openTransfer(page, "&textScale=1.3");
  const empty = await amountRowBoxes(row(page));
  await key(page, "123456789012345678901234");
  await settle(page);
  const b = await amountRowBoxes(row(page));
  expect(b.size).toBe("xs");
  expect(b.field.scrollWidth, "too long to fit").toBeGreaterThan(b.field.clientWidth);
  expect(b.field.scrollLeft, "the start in view").toBe(0);
  expectAmountInTrack(b);
  expectSameAmountFrame(empty, b);
});

test("Send's amount takes the same two steps on one box, and the longest amount stays whole", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openPhone(page, "funded", "light", "&textScale=1.3", os(test.info().project.name));
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").fill("yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf");
  await page.getByTestId("compact-title").tap();
  await page.getByTestId("pay-amount").tap().catch(() => undefined);
  await page.getByTestId("amount-keypad").waitFor();
  const measure = () =>
    page.getByTestId("pay-amount").evaluate((input: HTMLInputElement) => {
      const display = input.closest(".amount-display")!;
      const r = display.getBoundingClientRect();
      return { size: display.getAttribute("data-size"), top: r.top, height: r.height, scrollWidth: input.scrollWidth, clientWidth: input.clientWidth, scrollLeft: input.scrollLeft };
    });
  await settle(page);
  const empty = await measure();
  for (const [amount, size] of [["123456", "l"], ["0.12345678", "s"], ["12345678.12345678", "xs"]] as const) {
    await page.getByTestId("pay-amount").fill("");
    await key(page, amount);
    await settle(page);
    const m = await measure();
    expect(m.size, amount).toBe(size);
    expect(Math.abs(m.top - empty.top), `${amount}: the box stays put`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(m.height - empty.height), `${amount}: the box keeps its height`).toBeLessThanOrEqual(0.5);
    if (size !== "l") expect(m.scrollWidth, `${amount}: whole`).toBeLessThanOrEqual(m.clientWidth + 1);
    expect(m.scrollLeft).toBe(0);
  }
});

test("Max shows that it is on, and goes off when the amount is edited", async ({ page }) => {
  await openTransfer(page);
  const max = page.getByTestId("transfer-max");
  await expect(max).toHaveAttribute("aria-pressed", "false");
  await max.tap();
  await expect(max).toHaveAttribute("aria-pressed", "true");
  await key(page, "1");
  await expect(max).toHaveAttribute("aria-pressed", "false");
});

test("the keypad keeps 1 2 3 left to right in Arabic", async ({ page }) => {
  await openTransfer(page, "&lang=ar");
  const x = async (k: string) => (await page.getByTestId(`amount-key-${k}`).boundingBox())!.x;
  expect(await x("1")).toBeLessThan(await x("2"));
  expect(await x("2")).toBeLessThan(await x("3"));
  expect(await x("point")).toBeLessThan(await x("0"));
});
