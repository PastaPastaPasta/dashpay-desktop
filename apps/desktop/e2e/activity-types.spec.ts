import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl, fontsReady, trackPageErrors } from "./helpers";

// A window's Activity always shows the six type chips (a phone offers them by what the wallet has:
// e2e/mobile/activity-types.spec.ts). The labels are English in every language, as the rest of
// Activity's filter bar is.

const config = JSON.parse(readFileSync(new URL("../../../rust/crates/dw-app/tauri.conf.json", import.meta.url), "utf8")) as {
  app: { windows: { label: string; minWidth: number; minHeight: number }[] };
};
const { minWidth, minHeight } = config.app.windows.find((w) => w.label === "main")!;

const CHIPS = ["all", "sent", "received", "shielded", "mixing", "rewards"];

async function activity(page: Page, scenario = "funded", extra = "") {
  await page.goto(fixtureUrl(scenario, "light", extra));
  await page.getByTestId("sidebar-activity").click();
  await page.getByTestId("tx-list").waitFor();
}

test("the six chips are always there, in order, even for a wallet with Core payments only", async ({ page }) => {
  await activity(page, "two-wallets");
  await expect(page.getByTestId("tx-categories").locator(".filter-chip")).toHaveText(["All", "Sent", "Received", "Shielded", "CoinJoin", "Rewards"]);
  expect(await page.getByTestId("tx-categories").locator(".filter-chip").evaluateAll((chips) => chips.map((c) => (c as HTMLElement).dataset.testid))).toEqual(CHIPS.map((id) => `tx-category-${id}`));
});

// A window has no text size setting of its own (the phone layout's follows the OS): the default is the largest.
for (const lang of ["en", "de", "ru", "fr"]) {
  test(`the chips fit one line at the smallest window, each whole on one line (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: minWidth, height: minHeight });
    await activity(page, "funded", `&lang=${lang}`);
    await fontsReady(page);
    const fit = await page.getByTestId("tx-categories").evaluate((row) => {
      const box = row.getBoundingClientRect();
      const chips = [...row.querySelectorAll<HTMLElement>(".filter-chip")];
      const lines = (el: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      };
      const drawn = chips.map((c) => ({ width: c.getBoundingClientRect().width, lines: lines(c), right: c.getBoundingClientRect().right, top: Math.round(c.getBoundingClientRect().top) }));
      const page = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      chips.forEach((c) => (c.style.flexShrink = "0"));
      const natural = chips.map((c) => c.getBoundingClientRect().width);
      chips.forEach((c) => (c.style.flexShrink = ""));
      return {
        rows: new Set(drawn.map((c) => c.top)).size,
        multiline: drawn.flatMap((c, i) => (c.lines > 1 ? [chips[i].textContent] : [])),
        squeezed: drawn.flatMap((c, i) => (c.width < natural[i] - 0.5 ? [`${chips[i].textContent}: ${c.width} < ${natural[i]}`] : [])),
        overrun: Math.max(...drawn.map((c) => c.right)) - box.right,
        scroll: row.scrollWidth - row.clientWidth,
        page,
        spare: row.parentElement!.getBoundingClientRect().right - parseFloat(getComputedStyle(row.parentElement!).paddingRight) - Math.max(...drawn.map((c) => c.right)),
      };
    });
    expect(fit.rows).toBe(1);
    expect(fit.multiline).toEqual([]);
    expect(fit.squeezed).toEqual([]);
    expect(fit.overrun).toBeLessThanOrEqual(0);
    expect(fit.scroll).toBe(0);
    expect(fit.page).toBe(0);
    console.log(`chips ${lang}: ${Math.round(fit.spare)} px spare at ${minWidth} px`);
  });
}

test("Shielded lists every Shielded record alone in List mode; Table mode lists Core rows only, so it is empty", async ({ page }) => {
  const errors = trackPageErrors(page);
  await activity(page);
  await page.getByTestId("tx-category-shielded").click();
  await expect(page.getByTestId("tx-category-shielded")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-txid]")).toHaveCount(3);
  await expect(page.locator('[data-txid^="shielded:"]')).toHaveCount(3);
  await expect(page.locator('[data-txid="shielded:sent:sh-2"]')).toContainText("Sent from Shielded");
  await expect(page.locator('[data-txid="shielded:received:sh-3"]')).toContainText("Received in Shielded");
  await expect(page.getByTestId("tx-export-csv")).toBeDisabled();
  await expect(page.getByTestId("tx-export-why")).toHaveText("Shielded activity is not exported. Choose another type to export.");

  await page.getByTestId("tx-min-amount").fill("1000");
  await expect(page.locator("[data-txid]")).toHaveCount(0);
  await expect(page.getByTestId("tx-empty")).toContainText("Nothing matches these filters");
  await page.getByTestId("tx-min-amount").fill("");
  await expect(page.locator('[data-txid^="shielded:"]')).toHaveCount(3);

  await page.getByTestId("tx-mode-table").click();
  await expect(page.getByTestId("tx-empty")).toContainText("Nothing matches these filters");
  await page.getByTestId("tx-category-all").click();
  await expect(page.getByTestId("tx-table")).toBeVisible();
  expect(errors).toEqual([]);
});
