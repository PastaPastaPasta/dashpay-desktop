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

/** Empties an amount field on the app's keypad as a person does: Delete held, which repeats until nothing is left. */
async function clearAmount(page: Page, testId: string) {
  const field = page.getByTestId(testId);
  if ((await field.inputValue()) === "") return;
  const del = page.getByTestId("amount-key-delete");
  await del.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
  await expect(field).toHaveValue("", { timeout: 15_000 });
  await del.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true });
}

const row = (page: Page) => page.getByTestId("transfer-sheet").locator(".ph-amount-row").first();

for (const scale of ["1", "1.3"])
  test(`the amount keeps to its track and its frame from empty to the longest amount, whole on a 360-wide phone (text scale ${scale})`, async ({ page }) => {
    // Six amounts typed and emptied on the keypad, some forty taps: a loaded phone takes them past the default budget.
    test.slow();
    await page.setViewportSize({ width: 360, height: 760 });
    await openTransfer(page, `&textScale=${scale}`);
    const empty = await amountRowBoxes(row(page));
    expectAmountInTrack(empty);
    // Up to 6 characters the large size (or the second, measured, when six wide digits do not fit the track),
    // up to 10 the second, beyond it the third; 8 digits each side of the point is the longest amount.
    for (const [amount, sizes] of [["123", ["l"]], ["123456", ["l", "s"]], ["0.00000001", ["s"]], ["0.12345678", ["s"]], ["1234567.12345678", ["xs"]], ["12345678.12345678", ["xs"]]] as const) {
      await clearAmount(page, "transfer-amount");
      await key(page, amount);
      await settle(page);
      const b = await amountRowBoxes(row(page));
      expect(sizes, `${amount}: ${b.size}`).toContain(b.size);
      expectAmountInTrack(b);
      expectAmountWhole(b);
      expectSameAmountFrame(empty, b);
    }
    await clearAmount(page, "transfer-amount");
    await key(page, "1");
    await settle(page);
    const one = await amountRowBoxes(row(page));
    expect(one.size).toBe("l");
    expectAmountInTrack(one);
    expectSameAmountFrame(empty, one);
  });

for (const lang of ["en", "ar"])
test(`an amount past the track shows its end while typed and its start once the field lets go, in one frame (${lang})`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openTransfer(page, `&textScale=1.3&lang=${lang}`);
  // A number reads left to right in Arabic too: the field's ends are the number's.
  expect(await page.getByTestId("transfer-amount").evaluate((el) => getComputedStyle(el).direction)).toBe("ltr");
  const empty = await amountRowBoxes(row(page));
  await key(page, "123456789012345678901234");
  await settle(page);
  const typing = await amountRowBoxes(row(page));
  expect(typing.size).toBe("xs");
  expect(typing.field.scrollWidth, "too long to fit").toBeGreaterThan(typing.field.clientWidth);
  // Focused: the digit just typed is in view.
  expect(typing.field.scrollLeft, "the end in view").toBeGreaterThanOrEqual(typing.field.scrollWidth - typing.field.clientWidth - 1);
  // The row's left-to-right geometry (the unit after the digits, Max after the track); Arabic mirrors the row.
  if (lang === "en") {
    expectAmountInTrack(typing);
    expectSameAmountFrame(empty, typing);
  }
  // Not focused: the leading digits.
  await page.getByTestId("transfer-amount").evaluate((el) => (el as HTMLInputElement).blur());
  await settle(page);
  const left = await amountRowBoxes(row(page));
  expect(left.field.scrollLeft, "the start in view").toBe(0);
  if (lang === "en") {
    expectAmountInTrack(left);
    expectSameAmountFrame(empty, left);
  }
});

test("Delete held repeats as the OS keyboard's does: the amount empties, and stops when let go", async ({ page }) => {
  await openTransfer(page);
  const field = page.getByTestId("transfer-amount");
  await key(page, "12345678.1234");
  await expect(field).toHaveValue("12345678.1234");
  const del = page.getByTestId("amount-key-delete");
  await del.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
  await expect(field).toHaveValue("");
  await del.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true });
  // Let go: nothing more is deleted; the next digit is typed after nothing.
  await key(page, "7");
  await page.waitForTimeout(600);
  await expect(field).toHaveValue("7");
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
  // The shared row's rule: six characters take the large size, or the second when six wide digits do not
  // fit the track (as Transfer's, above).
  for (const [amount, sizes] of [["123456", ["l", "s"]], ["0.12345678", ["s"]], ["12345678.12345678", ["xs"]]] as const) {
    await clearAmount(page, "pay-amount");
    await key(page, amount);
    await settle(page);
    const m = await measure();
    expect(sizes, `${amount}: ${m.size}`).toContain(m.size);
    expect(Math.abs(m.top - empty.top), `${amount}: the box stays put`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(m.height - empty.height), `${amount}: the box keeps its height`).toBeLessThanOrEqual(0.5);
    if (m.size !== "l") expect(m.scrollWidth, `${amount}: whole`).toBeLessThanOrEqual(m.clientWidth + 1);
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
