import { expect, test, type Page } from "@playwright/test";
import { fromMore, openPhone, settle } from "./phone";
import { expectSameParts, partBoxes } from "./moneyGeometry";
import { expectOneReviewLayout } from "./reviewGeometry";

// Top-up's review on a phone under the one review layout (B-27): its card's rows read label at the start and
// value at the end of one line, and its Total is marked only when it is what the authorisation binds (from
// Dash: the grant's maxDuffs; from Shielded: its maxCredits, rounded up). From Platform the grant covers all
// the fee's address keeps, so the Total is an estimate, unmarked. A Cancel that only closes is the header's ×
// (B-91); Back goes a step back and stays.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function openTopUp(page: Page) {
  await openPhone(page, "dashpay-registered", "light", "", os(test.info().project.name));
  await fromMore(page, "profile");
  await page.getByTestId("profile-balance-row").tap();
  await page.getByTestId("profile-top-up").tap();
  await expect(page.getByTestId("topup-body")).toHaveAttribute("data-step", "amount");
}

/** Every new grant's cap since `from`, in duffs: a credits cap rounded up. */
const capsSince = (page: Page, from: number) =>
  page.evaluate((n) => {
    const moving = window.__dwFixture!.world.grants.slice(n).map((g) => g.grant.purpose as { kind: string; maxDuffs?: number; maxCredits?: string }).filter((p) => ["spend", "platformOp", "shieldPayment"].includes(p.kind));
    return moving.map((p) => (p.maxDuffs ?? 0) + Math.ceil(Number(p.maxCredits ?? "0") / 1000));
  }, from);

const shownDuffs = (text: string) => Math.round(Number(text.replace(/[^\d.]/g, "")) * 1e8);

test("the amount step's Cancel is its ×", async ({ page }) => {
  await openTopUp(page);
  await expect(page.getByTestId("topup-cancel")).toBeHidden();
  await expect(page.getByTestId("topup-sheet").locator(".sheet-close")).toBeVisible();
});

for (const source of ["core", "shielded"] as const)
  test(`from ${source === "core" ? "Dash" : "Shielded"}: one review layout, the marked Total the grant's cap, Back kept`, async ({ page }) => {
    await openTopUp(page);
    if (source === "shielded") await page.getByTestId("topup-source-shielded").tap();
    await page.getByTestId("topup-next").tap();
    await expect(page.getByTestId("topup-pay")).toBeEnabled();
    await settle(page);
    await expect(page.getByTestId("topup-back")).toBeVisible();
    await expectOneReviewLayout(page.getByTestId("topup-body"));
    // Amount and fee add up to the Total as shown, to the duff.
    // From Dash the first row names the balance that pays; the figures follow.
    if (source === "core") await expect(page.getByTestId("topup-from")).toHaveText("FromDash");
    const rows = (await page.getByTestId("topup-quote").locator('.detail-row:not([data-testid="topup-from"]) .detail-value').allTextContents()).map(shownDuffs);
    expect(rows).toHaveLength(3);
    expect(rows[0] + rows[1], "amount + fee = Total").toBe(rows[2]);
    const figure = shownDuffs((await page.getByTestId("topup-body").locator(".review-summary-total .detail-value").textContent()) ?? "");
    const before = await page.evaluate(() => window.__dwFixture!.world.grants.length);
    await page.getByTestId("topup-pay").tap();
    await expect.poll(async () => (await capsSince(page, before)).length).toBeGreaterThan(0);
    expect(figure, "the Total is the cap the grant binds").toBe((await capsSince(page, before))[0]);
  });

test("from Platform: the Total is an estimate, unmarked", async ({ page }) => {
  await openTopUp(page);
  await page.getByTestId("topup-source-platform").tap();
  await page.getByTestId("topup-next").tap();
  await expect(page.getByTestId("topup-pay")).toBeEnabled();
  await settle(page);
  await expectOneReviewLayout(page.getByTestId("topup-body"), { binds: false });
  await expect(page.getByTestId("topup-body").locator(".review-summary-sum .detail-label")).toHaveText("Total, about");
});

// B-14 on Top-up's amount step: choosing a preset or Other, typing an amount too small for it and one that
// buys something move none of the step's parts (±0.5 px). Other's amount is on the app's keypad, which the
// sheet sits on as on the system keyboard: while it is up the sheet and Continue keep the places they took
// on it, and once a preset closes it, the ones they had before.
const PARTS = {
  sheet: '[data-testid="topup-sheet"]',
  source: '[data-testid="topup-pay-with"]',
  other: '[data-testid="topup-other"]',
  field: ".topup-other-slot",
  problem: '[data-testid="topup-amount-problem"]',
  next: '[data-testid="topup-next"]',
};

for (const scale of ["1", "1.3"])
  test(`the amount step stands still from a preset to Other and while typing (text size ${scale})`, async ({ page }) => {
    await openPhone(page, "dashpay-registered", "light", `&textScale=${scale}`, os(test.info().project.name));
    await fromMore(page, "profile");
    await page.getByTestId("profile-balance-row").tap();
    await page.getByTestId("profile-top-up").tap();
    await expect(page.getByTestId("topup-body")).toHaveAttribute("data-step", "amount");
    await settle(page);
    // Where each part lies in the sheet's content: revealing the focused field scrolls the body, which moves
    // nothing in it.
    const parts = async () => {
      const boxes = await partBoxes(page.locator("body"), PARTS);
      const at = await page.locator('[data-testid="topup-sheet"] .sheet-body').evaluate((el) => el.getBoundingClientRect().y - el.scrollTop);
      // The sheet and its pinned Continue stand on the screen; the rest in the content.
      return Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b && (k === "sheet" || k === "next" ? b : { ...b, y: b.y - at })]));
    };
    const first = await parts();
    const content = (p: Awaited<ReturnType<typeof parts>>) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "sheet" && k !== "next"));
    await page.getByTestId("topup-other").tap();
    await expect(page.getByTestId("topup-other-field")).toBeFocused();
    await settle(page);
    const up = await parts();
    expectSameParts(content(first), content(up));
    await page.getByTestId("topup-other-field").fill("0.001");
    await expect(page.getByTestId("topup-amount-problem")).toContainText("The smallest top-up");
    await settle(page);
    expectSameParts(up, await parts());
    await page.getByTestId("topup-other-field").fill("0.5");
    await expect(page.getByTestId("topup-next")).toBeEnabled();
    await settle(page);
    expectSameParts(up, await parts());
    await page.locator('[data-testid^="topup-preset-"]').first().tap();
    await settle(page);
    expectSameParts(first, await parts());
  });

// The inline top-up (a DashPay action short of credits) pays and arms: its Cancel stays beside "Confirm & pay"
// on a phone, in its own slot, as a question sheet keeps Cancel beside a confirm that arms.
test("the inline top-up keeps Cancel beside Confirm & pay", async ({ page }) => {
  await openPhone(page, "dashpay-low-credits", "light", "", os(test.info().project.name));
  await page.getByTestId("tab-contacts").tap();
  await page.getByTestId("contact-row").filter({ hasText: "heidi" }).first().tap();
  await page.getByTestId("contact-accept").tap();
  // Accepting asks for Face ID; short of credits, it opens the inline top-up.
  await page.getByTestId("grant-sheet-biometric").tap();
  await expect(page.getByTestId("topup-body")).toHaveAttribute("data-step", "confirm");
  const cancel = page.getByTestId("topup-back");
  await expect(cancel).toBeVisible();
  await expect(cancel).toHaveText("Cancel");
  // The sheet slides up: both read once it has stopped, in the same frame.
  await settle(page);
  const { pay, back } = await page.evaluate(() => {
    const rect = (id: string) => {
      const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    return { pay: rect("topup-pay"), back: rect("topup-back") };
  });
  // Two buttons, neither over the other.
  expect(back.y + back.height <= pay.y + 0.5 || pay.y + pay.height <= back.y + 0.5 || back.x + back.width <= pay.x + 0.5 || pay.x + pay.width <= back.x + 0.5).toBe(true);
});
