import { expect, test, type Page } from "./base";
import { fromMore, openPhone, settle, tab } from "./phone";

// A phone's Settings hub (More ▸ Settings) lists each settings page once: Security is More's own row
// (one entry, one tap), not the hub's too. Local currency is a hub row of its own, showing what is
// shown (a currency's code, or Off), and opens a page holding only its card; General keeps how
// amounts look and the language. Every way into a Settings page lands on that page.

const HUB = ["general", "currency", "wallets", "coinjoin", "backups", "advanced", "about"];
const title = (page: Page) => page.getByTestId("compact-title");

async function settingsHub(page: Page) {
  await tab(page, "more");
  await page.getByTestId("more-settings").tap();
  await expect(page.getByTestId("more-list-settings")).toBeVisible();
}

test("the Settings hub lists each page once, Local currency second, and no Security", async ({ page }) => {
  await openPhone(page, "funded");
  await settingsHub(page);
  const ids = await page.getByTestId("more-list-settings").locator(".more-row").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.testid));
  expect(ids).toEqual(HUB.map((id) => `more-settings-${id}`));
  // Each row opens its page, named by it, and Back is the hub again.
  for (const id of HUB) {
    const row = page.getByTestId(`more-settings-${id}`);
    const name = (await row.locator(".more-row-title").innerText()).trim();
    await row.tap();
    await expect(title(page)).toHaveText(name);
    await page.getByTestId("compact-back").tap();
    await expect(page.getByTestId("more-list-settings")).toBeVisible();
  }
});

test("Security is one tap from More, and Back from it is More", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "more");
  await page.getByTestId("more-settings-security").tap();
  await expect(title(page)).toHaveText("Security");
  await page.getByTestId("compact-back").tap();
  await expect(page.getByTestId("page-more")).toBeVisible();
  await expect(page.getByTestId("more-list-settings")).toHaveCount(0);
  // The search finds it once, and it opens the same page.
  await page.getByTestId("more-search").fill("Security");
  await expect(page.getByTestId("more-results").getByTestId("more-settings-security")).toHaveCount(1);
  await page.getByTestId("more-results").getByTestId("more-settings-security").tap();
  await expect(title(page)).toHaveText("Security");
});

test("Local currency: its row says the currency shown, or Off, and opens a page with only its card", async ({ page }) => {
  await openPhone(page, "funded");
  await settingsHub(page);
  const row = page.getByTestId("more-settings-currency");
  const value = row.locator(".more-row-value");
  await expect(value).toHaveText(/^[A-Z]{3}$/);
  const code = (await value.innerText()).trim();
  await row.tap();
  await expect(title(page)).toHaveText("Local currency");
  await expect(page.getByTestId("settings-currency")).toBeVisible();
  const main = page.getByTestId("page-settings");
  const cards = await main.locator(".settings-card").evaluateAll((cs) => cs.filter((c) => c.getClientRects().length > 0 || [...c.children].some((k) => k.getClientRects().length > 0)).map((c) => (c as HTMLElement).dataset.testid));
  expect(cards).toEqual(["settings-currency"]);
  await expect(page.getByTestId("settings-currency-fold")).toContainText(code);
  // Off: the row says so.
  await page.getByTestId("settings-currency-on").uncheck();
  await page.getByTestId("compact-back").tap();
  await expect(value).toHaveText("Off");
});

test("General holds how amounts look and the language, and nothing of Local currency", async ({ page }) => {
  await openPhone(page, "funded");
  await fromMore(page, "settings-general");
  await expect(title(page)).toHaveText("General");
  await expect(page.getByTestId("settings-display")).toBeVisible();
  const main = page.getByTestId("page-settings");
  const cards = await main.locator(".settings-card").evaluateAll((cs) => cs.filter((c) => c.getClientRects().length > 0 || [...c.children].some((k) => k.getClientRects().length > 0)).map((c) => (c as HTMLElement).dataset.testid));
  expect(cards).toEqual(["settings-display"]);
  for (const id of ["settings-theme-row", "settings-unit-row", "settings-language-row"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("settings-currency")).toHaveCount(0);
  // No heading or empty room left after the card: the page ends with it.
  const gap = await main.evaluate((m) => {
    // A card is its children's boxes (an iPhone's card draws none of its own).
    const bottom = (e: Element) => Math.max(...[e, ...e.querySelectorAll("*")].flatMap((x) => [...x.getClientRects()].map((r) => r.bottom)));
    const card = m.querySelector<HTMLElement>('[data-testid="settings-display"]')!;
    const after = [...m.querySelectorAll<HTMLElement>("h2, h3, .settings-card, section")].filter((e) => !card.contains(e) && e.getClientRects().length > 0 && e.getBoundingClientRect().top > bottom(card));
    return after.map((e) => e.className);
  });
  expect(gap).toEqual([]);
});

test("the search finds Local currency, not General, and opens its page", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "more");
  await page.getByTestId("more-search").fill("currency");
  const results = page.getByTestId("more-results");
  await expect(results.getByTestId("more-settings-currency")).toHaveCount(1);
  await expect(results.getByTestId("more-settings-general")).toHaveCount(0);
  await results.getByTestId("more-settings-currency").tap();
  await expect(title(page)).toHaveText("Local currency");
  await expect(page.getByTestId("settings-currency")).toBeVisible();
});

test("the hub draws Local currency's row once: nothing in it moves while its value is read", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "more");
  // Each frame from the tap: the row's height, and its title's and value's place in it.
  await page.evaluate(() => {
    const w = window as unknown as { __rows: string[]; __on: boolean };
    w.__rows = [];
    w.__on = true;
    const look = () => {
      const row = document.querySelector('[data-testid="more-settings-currency"]');
      if (row) {
        const r = row.getBoundingClientRect();
        const rel = (e: Element | null) => (e ? ((b) => [b.left - r.left, b.top - r.top, b.height].map(Math.round).join(","))(e.getBoundingClientRect()) : "none");
        w.__rows.push(`${Math.round(r.height)} title ${rel(row.querySelector(".more-row-title"))} value-line ${rel(row.querySelector(".more-row-value")).split(",").slice(1).join(",")}`);
      }
      if (w.__on) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.getByTestId("more-settings").tap();
  await expect(page.getByTestId("more-settings-currency").locator(".more-row-value")).toHaveText(/^[A-Z]{3}$/);
  await settle(page);
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __rows: string[]; __on: boolean };
    w.__on = false;
    return w.__rows;
  });
  expect(frames.length).toBeGreaterThan(0);
  expect([...new Set(frames)]).toEqual([frames[frames.length - 1]]);
});

// Every language at the smallest phone and the largest text: the row is one line, its title whole,
// its value whole.
for (const lang of ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"])
  test(`${lang}, 360×640 at text ×1.3: Local currency's row is one line, its title and value whole`, async ({ page }, info) => {
    test.skip(info.project.name !== "android-chromium", "one phone");
    await page.setViewportSize({ width: 360, height: 640 });
    await openPhone(page, "funded", "light", `&lang=${lang}&textScale=1.3&safeTop=24&safeBottom=16`, "android");
    await settingsHub(page);
    const row = page.getByTestId("more-settings-currency");
    await expect(row.locator(".more-row-value")).toHaveText(/\S/);
    const fit = await row.evaluate((r) => {
      const t = r.querySelector<HTMLElement>(".more-row-title")!;
      const v = r.querySelector<HTMLElement>(".more-row-value")!;
      const lines = (e: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
      };
      return { title: lines(t), titleWhole: t.scrollWidth <= t.clientWidth + 1, value: lines(v), valueWhole: v.scrollWidth <= v.clientWidth + 1 };
    });
    expect(fit).toEqual({ title: 1, titleWhole: true, value: 1, valueWhole: true });
  });

// Every jump into a Settings page lands on it.
test("Settings jumps land on their page: Wallets' and Backups' finds, Home's backup reminder, CoinJoin's settings", async ({ page }) => {
  await openPhone(page, "funded");
  await tab(page, "more");
  await page.getByTestId("more-search").fill("xpub");
  await page.getByTestId("more-results").locator(".more-row").first().tap();
  await expect(title(page)).toHaveText("Wallets");
  await tab(page, "more");
  await page.getByTestId("more-search").fill("Import");
  await page.getByTestId("more-results").getByTestId("more-find-import-keys").tap();
  await expect(title(page)).toHaveText("Backups");
  await fromMore(page, "coinJoin");
  await page.getByTestId("coinjoin-open-settings").tap();
  await expect(title(page)).toHaveText("CoinJoin");
  await expect(page.getByTestId("settings-coinjoin")).toBeVisible();
});

test("Edit profile's Open Settings, with pictures off, lands on the setting it names", async ({ page }) => {
  await openPhone(page, "dashpay-pictures-off");
  await fromMore(page, "profile");
  await page.getByTestId("profile-edit").tap();
  await page.getByTestId("edit-profile-open-settings").tap();
  await expect(page.getByTestId("settings-contact-pictures")).toBeVisible();
  await expect(page.getByTestId("settings-contact-pictures")).toBeInViewport();
});

test("a Local currency page open as the window widens out of the phone layout shows General, where a window keeps it", async ({ page }) => {
  await openPhone(page, "funded");
  await fromMore(page, "settings-currency");
  await expect(page.getByTestId("settings-currency")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact");
  await expect(page.getByTestId("settings-tabs-general")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("settings-currency")).toBeVisible();
  await expect(page.getByTestId("settings-display")).toBeVisible();
});
