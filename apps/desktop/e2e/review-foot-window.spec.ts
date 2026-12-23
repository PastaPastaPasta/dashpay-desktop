import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "./helpers";
import { PAYEE } from "./wallet";

// The payment review in the smallest window: whatever its length, the passphrase, Cancel and Send are whole in view with
// Total above them, from the first frame on and in one place, whether the payment policy is read before the sheet has
// settled or long after. Left to the browser, the field's focus scrolled WebKit's review to one of two places, one of
// them with both buttons below the window's edge.

const IDS = ["pay-confirm-total", "pay-confirm-passphrase", "pay-confirm-cancel", "pay-confirm-send"];
type Frame = { top: number; places: Record<string, [number, number] | null>; hidden: string[] };

/** From now on, every frame that shows the review: how far it is scrolled, where Total, the field and the buttons are,
 * and which of them are not whole on screen with nothing over them. */
const record = (page: Page) =>
  page.evaluate((ids) => {
    const w = window as unknown as { __review: Frame[] };
    w.__review = [];
    const read = () => {
      const body = document.querySelector('[data-testid="pay-confirm"] .sheet-body');
      if (body) {
        const view = body.getBoundingClientRect();
        const places: Frame["places"] = {};
        const hidden: string[] = [];
        for (const id of ids) {
          const el = document.querySelector(`[data-testid="${id}"]`);
          const r = el?.getBoundingClientRect();
          places[id] = r && r.height > 0 ? [Math.round(r.top), Math.round(r.bottom)] : null;
          if (!el || !r || r.height === 0) continue;
          const over = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (r.top < view.top - 0.5 || r.bottom > Math.min(view.bottom, innerHeight) + 0.5 || !over || !el.contains(over)) hidden.push(id);
        }
        w.__review.push({ top: Math.round(body.scrollTop), places, hidden });
      }
      requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  }, IDS);
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __review: Frame[] }).__review);

/** The foot closes the sheet, so nothing shows under it, and where the review ends it stands as far under the facts as the
 * form's parts from each other. */
const foot = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".confirm-foot")!;
    const body = el.closest(".sheet-body")!.getBoundingClientRect();
    const facts = document.querySelector('[data-testid="pay-confirm"] .detail-list')!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const first = el.querySelector("label, p, .loading-state, .dash-button")!.getBoundingClientRect();
    return { under: Math.round(body.bottom - box.bottom), sides: [Math.round(box.left - body.left), Math.round(body.right - box.right)], gap: Math.round(first.top - facts.bottom), formGap: parseFloat(getComputedStyle(el.parentElement!).rowGap) };
  });

/** A merchant's payment request, the longest review, opened from its link. */
async function request(page: Page) {
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill(`dash:${PAYEE}?amount=9&r=https://shop.example/pr/1042`);
  await page.getByTestId("open-uri-open").click();
  await page.getByTestId("pay-request").waitFor();
  return page.getByTestId("pay-request-review");
}

/** Three people paid at once. */
async function many(page: Page) {
  await page.getByTestId("sidebar-pay").click();
  await page.getByTestId("pay-address").fill(PAYEE);
  await page.getByTestId("pay-amount").fill("0.5");
  for (const [i, to] of ["yMsgnH1xKGa85n4bq2imrZbG2KgrmGttAV", "yeRZBWYfeNE4yVUHV4ZLs83Ppn9aMRH57A"].entries()) {
    await page.getByTestId("pay-add-recipient").click();
    await page.getByTestId(`pay-more-${i + 2}-address`).fill(to);
    await page.getByTestId(`pay-more-${i + 2}-amount`).fill("1");
  }
  await page.getByTestId("pay-fee-line").waitFor();
  return page.getByTestId("pay-continue");
}

for (const [name, open] of [["a merchant's request", request], ["three people paid", many]] as const)
  for (const rule of ["at once", "after the sheet has settled"] as const)
    test(`${name}, the policy read ${rule}: the passphrase and the buttons stand in view, and never move`, async ({ page }) => {
      await page.setViewportSize({ width: 920, height: 600 });
      await page.goto(fixtureUrl("funded", "light"));
      await page.getByTestId("toolbar").waitFor();
      const review = await open(page);
      if (rule !== "at once") await page.evaluate(() => void ((window as unknown as { __release: () => void }).__release = window.__dwFixture!.hold("payment_authentication" as never)));
      await record(page);
      await review.click();
      if (rule !== "at once") {
        await page.getByTestId("pay-confirm-policy").waitFor();
        await page.waitForTimeout(700);
        await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
      }
      await expect(page.getByTestId("pay-confirm-passphrase")).toBeFocused();
      const n = (await frames(page)).length;
      await expect.poll(async () => (await frames(page)).length, "frames after the field came").toBeGreaterThan(n + 20);
      // WebKit scrolls to a focused field some time later.
      await page.waitForTimeout(1500);
      const seen = await frames(page);
      const size = await page.locator('[data-testid="pay-confirm"] .sheet-body').evaluate((b) => b.scrollHeight - b.clientHeight);
      expect(size, "the review is longer than its window").toBeGreaterThan(20);
      expect([...new Set(seen.flatMap((f) => f.hidden))], "in some frame not whole on screen").toEqual([]);
      const withField = seen.filter((f) => f.places["pay-confirm-passphrase"]);
      expect(new Set(withField.map((f) => JSON.stringify(f.places))).size, `one place: ${JSON.stringify([...new Set(withField.map((f) => f.top))])}`).toBe(1);
      expect(withField[0].top, "at its end").toBe(Math.round(size));
      const at = await foot(page);
      expect(at, "the foot closes the sheet, the form's gap under the facts").toEqual({ under: 0, sides: [0, 0], gap: at.formGap, formGap: at.formGap });
    });

test("the facts scroll behind the buttons, and a scroll of the user's stays", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 600 });
  await page.goto(fixtureUrl("funded", "light"));
  await page.getByTestId("toolbar").waitFor();
  await (await request(page)).click();
  await expect(page.getByTestId("pay-confirm-passphrase")).toBeFocused();
  const body = page.locator('[data-testid="pay-confirm"] .sheet-body');
  const send = await page.getByTestId("pay-confirm-send").boundingBox();
  await body.hover();
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBe(0);
  // The request's expiry counts down: the review is drawn again every second.
  await page.waitForTimeout(2200);
  expect(await body.evaluate((b) => b.scrollTop), "where the user left it").toBe(0);
  await expect(page.getByTestId("pay-confirm-amount")).toBeInViewport({ ratio: 1 });
  expect(await page.getByTestId("pay-confirm-send").boundingBox(), "Send keeps its place").toEqual(send);
  const over = await page.getByTestId("pay-confirm-send").evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
  expect(over, "nothing over Send").toBe(true);
  expect(await foot(page), "nothing shows under the foot").toMatchObject({ under: 0, sides: [0, 0] });
});
