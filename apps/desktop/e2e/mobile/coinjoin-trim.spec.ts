import { expect, test, type Page } from "./base";
import { armed } from "../helpers";
import { fromMore, openPhone, settle } from "./phone";

// A phone's CoinJoin page says no more than it must: no line on what mixing is, none under Stop.
// What those lines said is still said where it counts, and a later edit cannot drop it unseen:
// the fee before any mix starts (the line under the amount, and the explainer before a first
// start), and that stopping keeps mixed coins (Stop's question). The card keeps its height from
// off to running, so starting or stopping moves nothing under it.

const FEE_LINE = /^Mixes until [\d.]+ tDASH is mixed\. Moves up to [\d.]+ tDASH into CoinJoin, plus fees\.$/;
const GONE = ["harder to trace. Each round", "Stopping leaves coins"];

async function coinJoin(page: Page, scenario = "funded", extra = "") {
  await openPhone(page, scenario, "light", `&coinjoin=on${extra}`);
  await fromMore(page, "coinJoin");
  await page.getByTestId("coinjoin-status").waitFor();
  await settle(page);
}

async function noGoneLines(page: Page) {
  const text = await page.getByTestId("page-coinJoin").innerText();
  for (const line of GONE) expect(text).not.toContain(line);
}

test("a first start: the fee is said under the amount, then by the explainer Mix opens", async ({ page }) => {
  await coinJoin(page);
  await noGoneLines(page);
  await page.getByTestId("mix-amount-amount").fill("3");
  await expect(page.getByTestId("mix-amount-line")).toHaveText(FEE_LINE);
  await page.getByTestId("mix-amount-start").tap();
  const explainer = page.getByTestId("coinjoin-explainer");
  await expect(explainer).toContainText("Mixing can take hours and pays small network fees.");
  await armed(page.getByTestId("coinjoin-explainer-start"));
  await page.getByTestId("coinjoin-explainer-start").tap();
  await expect(page.getByTestId("coinjoin-status")).toHaveAttribute("data-state", /^(starting|mixing)$/);
  await noGoneLines(page);
});

test("a later start, the explainer already seen: the line under the amount still says the fee before Mix", async ({ page }) => {
  await coinJoin(page);
  await page.getByTestId("coinjoin-explainer-open").tap();
  await page.getByTestId("coinjoin-explainer").locator(".sheet-close").tap();
  await expect(page.getByTestId("coinjoin-explainer")).toHaveCount(0);
  await page.getByTestId("mix-amount-amount").fill("3");
  await expect(page.getByTestId("mix-amount-line")).toHaveText(FEE_LINE);
  await page.getByTestId("mix-amount-start").tap();
  // Seen once, the press starts mixing at once: the line above was the last word before it.
  await expect(page.getByTestId("coinjoin-status")).toHaveAttribute("data-state", /^(starting|mixing)$/);
  await expect(page.getByTestId("coinjoin-explainer")).toHaveCount(0);
});

test("Stop asks first, and its question says the coins mixed so far stay mixed", async ({ page }) => {
  await coinJoin(page);
  await page.getByTestId("coinjoin-explainer-open").tap();
  await page.getByTestId("coinjoin-explainer").locator(".sheet-close").tap();
  await page.getByTestId("mix-amount-amount").fill("3");
  await page.getByTestId("mix-amount-start").tap();
  await expect(page.getByTestId("coinjoin-status")).toHaveAttribute("data-state", /^(starting|mixing)$/);
  await page.getByTestId("coinjoin-action").tap();
  const confirm = page.getByTestId("coinjoin-stop-confirm");
  await confirm.waitFor();
  await expect(page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ has: confirm })).toContainText("Coins mixed so far stay mixed.");
});

// At the smallest phone with the largest text, and a common one: the status card's box and the
// form under it stay put from off to typed, running and stopped, and Mix and Stop share one place.
for (const [width, height, scale] of [
  [360, 640, "1.3"],
  [360, 740, "1"],
] as const)
  test(`the card keeps its height and Mix or Stop its place, off to running to stopped (${width}×${height}, text ×${scale})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await coinJoin(page, "funded", `&textScale=${scale}`);
    const at = async () => {
      await settle(page);
      const card = (await page.getByTestId("coinjoin-status").boundingBox())!;
      const form = (await page.getByTestId("coinjoin-mix-amount").boundingBox())!;
      const button = (await page.locator('[data-testid="mix-amount-start"], [data-testid="coinjoin-action"]').first().boundingBox())!;
      return { card: card.height, gap: Math.round((form.y - card.y) * 10) / 10, button: button.y };
    };
    const rest = await at();
    await page.getByTestId("coinjoin-explainer-open").tap();
    await page.getByTestId("coinjoin-explainer").locator(".sheet-close").tap();
    await page.getByTestId("mix-amount-amount").fill("3");
    await page.keyboard.press("Escape");
    await page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    expect((await at()).card, "typed").toBe(rest.card);
    await page.getByTestId("mix-amount-start").tap();
    await expect(page.getByTestId("coinjoin-status")).toHaveAttribute("data-state", /^(starting|mixing)$/);
    expect(await at(), "running").toEqual(rest);
    await page.getByTestId("coinjoin-action").tap();
    await page.getByTestId("coinjoin-stop-confirm").tap();
    await expect(page.getByTestId("coinjoin-status")).not.toHaveAttribute("data-state", /^(starting|mixing|stopping)$/);
    expect(await at(), "stopped").toEqual(rest);
    // Stopped with coins still in CoinJoin: the same card, and Mix where it was.
    await coinJoin(page, "coinjoin-resume", `&textScale=${scale}`);
    const held = await at();
    expect(held.card, "with coins in CoinJoin").toBe(rest.card);
    expect(held.button, "Mix with coins in CoinJoin").toBe(rest.button);
  });
