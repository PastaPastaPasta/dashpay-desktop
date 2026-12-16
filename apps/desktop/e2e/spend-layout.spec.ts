import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "./helpers";

// Spend & buy across a change of layout (a tablet turned past the phone layout's width), and an ATM's
// whole address.

const WIDE = { width: 1280, height: 820 };
const NARROW = { width: 600, height: 900 };

async function open(page: Page) {
  await page.setViewportSize(WIDE);
  await page.goto(fixtureUrl("funded", "light", "&network=mainnet"));
  await expect(page.getByTestId("sidebar-explore")).toBeVisible();
}

const compact = async (page: Page) => (await page.locator("html").getAttribute("data-layout")) === "compact";

test("a gift card purchase open in Stores stays open as the layout changes to a phone's and back", async ({ page }) => {
  await open(page);
  await page.getByTestId("sidebar-explore").click();
  await page.getByTestId("explore-scope-all").click();
  await page.locator('[data-testid="explore-merchant-row"][data-gift-key="hudson market"]').click();
  const buy = page.getByTestId("explore-detail-pane").getByTestId("explore-buy-gift-card");
  const pane = page.getByTestId("gift-purchase-pane");
  await expect(pane.or(buy)).toBeVisible();
  if (!(await pane.isVisible())) await buy.click();
  await expect(pane).toBeVisible();
  await expect(pane).toHaveAttribute("aria-label", "Hudson Market");
  for (const size of [NARROW, WIDE, NARROW]) {
    await page.setViewportSize(size);
    await expect.poll(() => compact(page)).toBe(size === NARROW);
    await expect(pane, `${size.width} wide: the purchase is still open`).toBeVisible();
    await expect(pane).toHaveAttribute("aria-label", "Hudson Market");
  }
});

test("an ATM's detail shows every line of its address, a kiosk on the second", async ({ page }) => {
  await open(page);
  await page.getByTestId("sidebar-explore").click();
  await page.getByTestId("explore-tabs").getByRole("tab", { name: "ATMs" }).click();
  await page.getByTestId("explore-atm-row").filter({ hasText: "Journal Square Market" }).click();
  const place = page.getByTestId("explore-atm-detail").getByTestId("explore-atm-place");
  await expect(place).toContainText("2 Journal Sq");
  await expect(place).toContainText("Kiosk 4");
  await expect(place).toContainText("Jersey City");
});

test("a gift card's QR, open for the cashier, is drawn again when the layout changes to a phone's", async ({ page }) => {
  // A whole purchase before the cashier view opens.
  test.slow();
  await open(page);
  await page.getByTestId("sidebar-settings").click();
  await page.getByRole("checkbox", { name: "Bitrefill", exact: true }).check();
  await page.getByTestId("sidebar-explore").click();
  if (await page.getByTestId("explore-my-cards-back").isVisible()) await page.getByTestId("explore-my-cards-back").click();
  await page.getByTestId("explore-scope-all").click();
  await page.getByTestId("explore-filters").click();
  await page.getByTestId("gift-country-select").click();
  await page.getByTestId("gift-country-select-DE").click();
  await page.getByTestId("explore-filter-apply").click();
  await page.locator('[data-testid="explore-merchant-row"][data-gift-key="amazon de"]').click();
  const buy = page.getByTestId("explore-detail-pane").getByTestId("explore-buy-gift-card");
  const pane = page.getByTestId("gift-purchase-pane");
  await expect(pane.or(buy)).toBeVisible();
  if (!(await pane.isVisible())) await buy.click();
  await page.getByTestId("gift-amount-2500").click();
  await page.getByTestId("bitrefill-guest-email-input").fill("guest@example.invalid");
  await page.getByTestId("gift-quote-submit").click();
  await page.getByRole("button", { name: "Continue to Pay" }).click();
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  const passphrase = page.getByTestId("pay-confirm-passphrase");
  if (await passphrase.isVisible()) await passphrase.fill("demo");
  await page.getByTestId("pay-confirm-send").click();
  await expect(page.getByTestId("gift-redeem-code")).toHaveAttribute("data-format", "qr");
  await page.getByTestId("gift-redeem-code").click();
  // The cashier sheet's own QR, not the smaller one on the card under it.
  const qr = page.getByTestId("gift-cashier-sheet").getByTestId("gift-barcode-qr");
  await expect(qr).toBeVisible();
  await page.setViewportSize(NARROW);
  await expect.poll(() => compact(page)).toBe(true);
  // On a phone the cashier's QR is measured to its box: drawn as wide as the box allows (up to 360 px), short of it
  // only by the whole device pixels each module is drawn in; not left an empty box.
  await expect(qr).toBeVisible();
  const drawn = () =>
    qr.evaluate((svg) => {
      const box = svg.closest<HTMLElement>(".gift-barcode-box");
      const cap = Math.min(box?.clientWidth ?? 0, 360);
      const modules = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
      const width = svg.getBoundingClientRect().width;
      return { inBox: box !== null, fits: width <= cap + 0.5, short: cap - width < modules / devicePixelRatio };
    });
  await expect.poll(drawn).toEqual({ inBox: true, fits: true, short: true });
});

for (const [from, to] of [[1, 0], [0, 1]] as const)
  test(`a merchant's detail stays open when a newer directory drops its one place, or brings it back (${from} → ${to})`, async ({ page }) => {
    await open(page);
    // A directory from an earlier run is on disk; this run's check is still out.
    await page.evaluate((from) => {
      const f = window.__dwFixture!;
      f.world.exploreDownloadedAt = Date.UTC(2026, 10, 1);
      if (from === 0) f.world.explorePlaceless = ["f-dentist"];
      (window as unknown as { __check: () => void }).__check = f.hold("explore_sync");
    }, from);
    await page.getByTestId("sidebar-explore").click();
    await page.getByTestId("explore-scope-all").click();
    await page.getByTestId("explore-merchant-row").filter({ hasText: "Midtown Dental Studio" }).first().click();
    const detail = page.getByTestId("explore-detail-pane").getByTestId("explore-detail");
    await expect(detail).toContainText("Midtown Dental Studio");
    const places = detail.locator(".explore-location-row");
    await expect(places).toHaveCount(from);
    await page.evaluate((to) => {
      window.__dwFixture!.world.explorePlaceless = to === 0 ? ["f-dentist"] : [];
      (window as unknown as { __check: () => void }).__check();
    }, to);
    await expect(places).toHaveCount(to);
    await expect(detail).toContainText("Midtown Dental Studio");
  });
