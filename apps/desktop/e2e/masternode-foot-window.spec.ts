import { expect, test, type Page } from "@playwright/test";
import { HOME } from "../src/fixture/masternodes";
import { FIXTURE_NOW } from "../src/fixture/wallet";
import { SHIPPED_LOCALES } from "../src/i18n/locales";
import { fixtureUrl } from "./helpers";
import { masternodes, SHEETS, type MasternodeSheet } from "./masternodeSheets";

// The app's smallest window: a masternode sheet that asks the passphrase opens at its top, where its choice
// is made, with the passphrase and the buttons in view. Going to the passphrase shows the end of what is
// above it, so a warning there is read before the sheet is confirmed.

const ALL: MasternodeSheet[] = [
  ...SHEETS,
  {
    name: "all withdrawals",
    scenario: "mn-evonodes-keys",
    pad: "mn-withdraw-all-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("mn-summary-withdraw-all").click();
      await page.getByTestId("mn-withdraw-all-total").waitFor();
      await page.getByTestId("mn-withdraw-all").getByRole("button", { name: "Review" }).click();
      return page.getByTestId("mn-withdraw-all-send");
    },
  },
];
const named = (name: string) => ALL.find((s) => s.name === name)!;

// On these one of the parts used to stand below the edge.
const LONG = ["a username vote", "a key change", "Create a proposal", "a rewards withdrawal", "a shared masternode's Dissolve", "a shared masternode's key change", "a shared session's maintenance approval", "all withdrawals"];

async function open(page: Page, sheet: MasternodeSheet, extra = "") {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.setViewportSize({ width: 920, height: 600 });
  await page.goto(fixtureUrl(sheet.scenario, "light", extra));
  await page.getByTestId("toolbar").waitFor();
  const target = await sheet.go(page);
  await expect(target).toBeVisible({ timeout: 20_000 });
  // What took the focus last is brought into view a frame later.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const body = page.locator(".sheet").filter({ has: target }).locator(":scope > .sheet-body");
  return { target, body, field: body.locator('input[type="password"]') };
}

/** Where the passphrase and each button of the sheet's end stand, and which are not whole in view or lie under something. */
const foot = (body: ReturnType<Page["locator"]>) =>
  body.evaluate((b) => {
    const view = b.getBoundingClientRect();
    const parts = [...b.querySelectorAll<HTMLElement>('input[type="password"], .mg-sheet-footer .dash-button')];
    const box = (e: HTMLElement) => e.getBoundingClientRect();
    return {
      places: parts.map((e) => Math.round(box(e).top)),
      missed: parts
        .filter((e) => {
          const r = box(e);
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.height === 0 || r.top < view.top - 0.5 || r.bottom > view.bottom + 0.5 || !e.contains(hit);
        })
        .map((e) => e.dataset.testid ?? e.textContent),
      left: Math.round(b.scrollHeight - b.clientHeight - b.scrollTop),
      cut: parts.filter((e) => e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
    };
  });

for (const sheet of ALL)
  test(`${sheet.name}: the passphrase and the buttons stand in view from the top, and stay as the passphrase is typed`, async ({ page }) => {
    const { body, field } = await open(page, sheet);
    await expect(field).toBeVisible();
    await body.evaluate((b) => void (b.scrollTop = 0));
    const top = await foot(body);
    if (LONG.includes(sheet.name)) expect(top.left, "longer than its window").toBeGreaterThan(10);
    expect(top.places.length, "the passphrase and a button").toBeGreaterThan(1);
    expect(top.missed, "at its top").toEqual([]);
    // The registration's wizard keeps its own footer.
    if (sheet.name.startsWith("Register")) return;
    await field.click();
    await field.fill("d");
    await expect.poll(async () => (await foot(body)).left, "what stands above the passphrase is in view").toBeLessThanOrEqual(1);
    const typed = await foot(body);
    expect(typed.missed, "at its end").toEqual([]);
    expect(typed.places, "nothing moved under the pointer").toEqual(top.places);
  });

test("a choice changed after the passphrase was typed brings its warning into view", async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.setViewportSize({ width: 920, height: 600 });
  await page.goto(fixtureUrl("mn-list", "light"));
  await page.getByTestId("toolbar").waitFor();
  await masternodes(page);
  await page.getByTestId(`mn-row-${HOME}`).click();
  await page.getByTestId("mn-change-keys").click();
  const body = page.locator('[data-testid="mn-change-keys-sheet"] > .sheet-body');
  await body.locator('input[type="password"]').fill("d");
  await body.hover();
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBe(0);
  await page.getByTestId("mn-change-operator-keychain").click();
  await expect(page.getByTestId("mn-change-pose")).toBeInViewport({ ratio: 1 });
  expect((await foot(body)).missed).toEqual([]);
});

test("a choice made before the passphrase keeps its place as the review grows", async ({ page }) => {
  const { body } = await open(page, named("a key change"));
  await body.evaluate((b) => void (b.scrollTop = 0));
  const choice = page.getByTestId("mn-change-operator");
  const before = await choice.boundingBox();
  await page.getByTestId("mn-change-operator-given").click();
  await expect(page.getByTestId("mn-change-operator-key")).toBeVisible();
  expect((await choice.boundingBox())!.y).toBe(before!.y);
});

test("a wallet without a passphrase reaches Send past the warning, not beside it", async ({ page }) => {
  await page.addInitScript(() => {
    let fixture: typeof window.__dwFixture;
    Object.defineProperty(window, "__dwFixture", {
      configurable: true,
      get: () => fixture,
      set: (f: NonNullable<typeof window.__dwFixture>) => {
        f.world.lock = { ...f.world.lock, encrypted: false };
        fixture = f;
      },
    });
  });
  const { body, target, field } = await open(page, named("a key change"));
  await expect(field).toHaveCount(0);
  await expect(page.locator(".pinned-foot")).toHaveCount(0);
  await body.evaluate((b) => void (b.scrollTop = 0));
  await expect(target).not.toBeInViewport();
  await body.evaluate((b) => void (b.scrollTop = b.scrollHeight));
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("mn-change-pose")).toBeInViewport({ ratio: 1 });
});

test("the registration's footer reaches the sheet's edge: nothing shows below it", async ({ page }) => {
  const { body } = await open(page, named("Register"));
  const box = (await body.boundingBox())!;
  const strip = { x: box.x + 24, y: box.y + box.height - 22, width: box.width - 60, height: 20 };
  await body.evaluate((b) => void (b.scrollTop = b.scrollHeight));
  const end = await page.screenshot({ clip: strip });
  for (const up of [40, 120, 250]) {
    await body.evaluate((b, up) => void (b.scrollTop = b.scrollHeight - b.clientHeight - up), up);
    expect((await page.screenshot({ clip: strip })).equals(end), `${up} px up`).toBe(true);
  }
});

// The languages with the longest words, and the one written from the right.
for (const { tag } of SHIPPED_LOCALES.filter((l) => ["de", "ru", "pl", "ar"].includes(l.tag)))
  for (const name of ["a key change", "a username vote", "Create a proposal"])
    test(`${name} in ${tag}: the passphrase and the buttons stand in view, with room for the rest`, async ({ page }) => {
      const { body } = await open(page, named(name), `&lang=${tag}`);
      await body.evaluate((b) => void (b.scrollTop = 0));
      const at = await foot(body);
      expect(at.missed).toEqual([]);
      expect(at.cut, "words past their button").toEqual([]);
      const room = await body.evaluate((b) => b.querySelector(".pinned-foot")!.getBoundingClientRect().top - b.getBoundingClientRect().top);
      expect(room, "px above the passphrase").toBeGreaterThan(200);
    });
