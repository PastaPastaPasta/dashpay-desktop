import { expect, test, type Locator, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../src/fixture/wallet";
import { CLUB, EXTERNAL_SIGNATURE, HOME, KEY_OWNER, OP_PREPARED, OP_UPDATE_SAVED } from "../src/fixture/masternodes";
import { fixtureUrl, openTransfer } from "./helpers";

// A PIN wallet in the window layout (a tablet or a small window): every masternode sheet's PIN step is
// drawn under its choice and brought into view, each key on screen and under nothing, so a click at
// its centre reaches it. And a step open while the layout crosses to a phone and back (or the other
// way) stays the same step: what was typed stays, and the request it answers is the one it was opened
// for.

const PIN = "123456";
const SH_ROW = `mn-row-${"ec".repeat(32)}`;
const PIN_WALLET = "&device=ios&unlock=pin-nobio";
const nav = (page: Page, route: string) => page.evaluate((route) => window.__dwFixture!.shellCommand({ kind: "navigate", route } as never), route);

const masternodes = async (page: Page) => {
  await nav(page, "masternodes");
  await expect(page.getByTestId("page-masternodes")).toBeVisible({ timeout: 20_000 });
};
const sharedPane = async (page: Page) => {
  await masternodes(page);
  await page.getByTestId(SH_ROW).click();
  await expect(page.getByTestId("sh-detail")).toBeVisible({ timeout: 20_000 });
};
const tick = async (target: Locator) => {
  const input = (await target.evaluate((e) => e.tagName === "INPUT")) ? target : target.locator("input");
  await input.check();
};

type Sheet = { name: string; scenario: string; pad: string; go: (page: Page) => Promise<Locator> };
const SHEETS: Sheet[] = [
  {
    name: "a vote",
    scenario: "governance",
    pad: "vote-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("masternodes-tabs-governance").click();
      await page.getByTestId("proposal-row-dash-incubator-nov").click();
      await page.getByTestId("proposal-vote").click();
      await page.getByTestId("vote-outcome-yes").click();
      return page.getByTestId("vote-send");
    },
  },
  {
    name: "a username vote",
    scenario: "names-vote-mixed",
    pad: "name-vote-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("masternodes-tabs-names").click();
      await page.getByTestId("name-row-a11ce").click();
      await page.getByTestId("name-vote").click();
      await page.getByTestId("name-choice-abstain").click();
      return page.getByTestId("name-vote-send");
    },
  },
  {
    name: "Register",
    scenario: "reg",
    pad: "reg-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("mn-set-up").click();
      await page.getByTestId("reg-continue").click();
      await page.getByTestId("reg-step-collateral").waitFor();
      await page.getByTestId("reg-continue").click();
      await page.getByTestId("reg-operator-key").fill("ab".repeat(48));
      await page.getByTestId("reg-service").fill("1.2.3.20:19999");
      await page.getByTestId("reg-continue").click();
      await page.getByTestId("reg-owner").waitFor();
      await page.getByTestId("reg-continue").click();
      await expect(page.getByTestId("reg-review-total")).toBeVisible();
      return page.getByTestId("reg-register");
    },
  },
  {
    name: "Register ▸ Prove",
    scenario: "reg-prepared",
    pad: "reg-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId(`mn-op-continue-${OP_PREPARED}`).click();
      await page.getByTestId("reg-signature").fill(EXTERNAL_SIGNATURE);
      return page.getByTestId("reg-submit");
    },
  },
  {
    name: "a key change",
    scenario: "mn-list",
    pad: "mn-change-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId(`mn-row-${HOME}`).click();
      await page.getByTestId("mn-change-keys").click();
      await page.getByTestId("mn-change-operator-keychain").click();
      await expect(page.getByTestId("mn-change-review-fee")).toBeVisible();
      return page.getByTestId("mn-change-send");
    },
  },
  {
    name: "Create a proposal",
    scenario: "governance",
    pad: "create-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("masternodes-tabs-governance").click();
      await page.getByTestId("governance-create").click();
      await page.getByTestId("create-name").fill("desktop-translations");
      await page.getByTestId("create-url").fill("https://www.dashcentral.org/p/desktop-translations");
      await page.getByTestId("create-continue").click();
      await page.getByTestId("create-amount").fill("10");
      await page.getByTestId("create-continue").click();
      await expect(page.getByTestId("create-review-total")).toBeVisible();
      return page.getByTestId("create-pay");
    },
  },
  {
    name: "Resend",
    scenario: "mn-update-saved-behind-sent",
    pad: "mn-op-resend-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId(`mn-op-resend-${OP_UPDATE_SAVED}`).click();
      await expect(page.getByTestId("mn-op-resend-sheet")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("mn-op-resend-confirm");
    },
  },
  {
    name: "a key change saved unsent",
    scenario: "mn-update-saved-behind-sent",
    pad: "mn-change-unsent-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId(`mn-row-${HOME}`).click();
      await page.getByTestId("mn-change-keys").click();
      await expect(page.getByTestId("mn-change-unsent")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("mn-change-unsent-resend");
    },
  },
  {
    name: "a rewards withdrawal",
    scenario: "mn-track",
    pad: "mn-withdraw-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId(`mn-row-${CLUB}`).click();
      await page.getByTestId("mn-withdraw-open").click();
      await page.getByTestId("mn-withdraw-add").click();
      await page.getByTestId("mn-add-owner").click();
      await page.getByTestId("mn-add-key-input").fill(KEY_OWNER);
      await page.getByTestId("mn-add-key-submit").click();
      await expect(page.getByTestId("mn-add-key-result")).toBeVisible({ timeout: 20_000 });
      await page.getByTestId("mn-add-key-done").click();
      await page.getByTestId("mn-withdraw-max").click();
      await page.getByTestId("mn-withdraw-ack").check();
      await page.getByTestId("mn-withdraw-next").click();
      await expect(page.getByTestId("mn-withdraw-review")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("mn-withdraw-send");
    },
  },
  {
    name: "a shared masternode's Dissolve",
    scenario: "sh-detail",
    pad: "sh-dissolve-credential-pin",
    go: async (page) => {
      await sharedPane(page);
      await page.getByTestId("sh-dissolve-open").click();
      await expect(page.getByTestId("sh-dissolve-figures")).toBeVisible({ timeout: 20_000 });
      await tick(page.getByTestId("sh-dissolve-accept"));
      return page.getByTestId("sh-dissolve-now");
    },
  },
  {
    name: "a shared masternode's Dissolve together",
    scenario: "sh-detail",
    pad: "sh-together-credential-pin",
    go: async (page) => {
      await sharedPane(page);
      await page.getByTestId("sh-dissolve-open").click();
      await page.getByTestId("sh-dissolve-together").click();
      await expect(page.getByTestId("sh-together-fee")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("sh-together-start");
    },
  },
  {
    name: "a shared masternode's key change",
    scenario: "sh-detail",
    pad: "sh-keychange-credential-pin",
    go: async (page) => {
      await sharedPane(page);
      await page.getByTestId("sh-keychange-open").click();
      await tick(page.getByTestId("sh-keychange-voting-keychain"));
      return page.getByTestId("sh-keychange-start");
    },
  },
  {
    name: "a shared masternode's standby",
    scenario: "sh-standby-none",
    pad: "sh-standby-create-credential-pin",
    go: async (page) => {
      await sharedPane(page);
      await page.getByTestId("sh-standby-create").click();
      await expect(page.getByTestId("sh-standby-create-sheet")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("sh-standby-create-confirm");
    },
  },
  {
    name: "a shared session's maintenance approval",
    scenario: "sh-together-approve",
    pad: "sh-credential-pin",
    go: async (page) => {
      await masternodes(page);
      await page.getByTestId("mn-shared").click();
      await page.getByTestId("sh-in-progress").getByRole("button").first().click();
      await expect(page.getByTestId("sh-row-togetherApprove")).toBeVisible({ timeout: 20_000 });
      return page.getByTestId("sh-approve-maintenance");
    },
  },
];

/** Keys of the pad `pad` whose centre does not reach the key: off screen, or under something. */
const missedKeys = (page: Page, pad: string) =>
  page.getByTestId(`${pad}-keys`).evaluate((keys) =>
    [...keys.querySelectorAll<HTMLElement>("button")]
      .filter((k) => {
        const b = k.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return !hit || !(hit === k || k.contains(hit));
      })
      .map((k) => k.dataset.testid ?? k.textContent),
  );

async function open(page: Page, scenario: string, size: { width: number; height: number }) {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.setViewportSize(size);
  await page.goto(fixtureUrl(scenario, "light", PIN_WALLET));
  await page.locator('[data-testid="toolbar"], [data-testid="compact-topbar"]').first().waitFor();
}

async function pressWhenArmed(target: Locator) {
  await expect(target).toBeVisible({ timeout: 20_000 });
  await expect(target).toBeEnabled({ timeout: 20_000 });
  await expect(target).not.toHaveAttribute("data-arming");
  await target.click();
}

/** Waits for the page's animations (a step's entrance, a sheet's growth) to end. */
const rest = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));

for (const size of [
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
  { width: 820, height: 1180 },
])
  for (const sheet of SHEETS)
    test(`${size.width}×${size.height}, a PIN wallet: ${sheet.name}'s PIN step shows every key whole and under nothing`, async ({ page }) => {
      await open(page, sheet.scenario, size);
      await expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact");
      await pressWhenArmed(await sheet.go(page));
      await expect(page.getByTestId(`${sheet.pad}-key-1`)).toBeEnabled({ timeout: 20_000 });
      await rest(page);
      expect(await missedKeys(page, sheet.pad), "keys a click at their centre misses").toEqual([]);
      // Clicked where they are, the keys take the PIN, and the step leaves.
      for (const d of PIN) await page.getByTestId(`${sheet.pad}-key-${d}`).click();
      await expect(page.getByTestId(`${sheet.pad}-step`)).toHaveCount(0, { timeout: 20_000 });
    });

/** Marks the step element, so a later read tells whether it is the same one. */
const markStep = (step: Locator) => step.evaluate((e) => void ((e as unknown as { __was: true }).__was = true));
const sameStep = (step: Locator) => step.evaluate((e) => (e as unknown as { __was?: true }).__was === true);

const WINDOW = { width: 1024, height: 768 };
const PHONE = { width: 390, height: 844 };

type Cross = { name: string; scenario: string; pad: string; step: string; go: (page: Page) => Promise<Locator>; done: (page: Page) => Promise<void> };
const CROSSES: Cross[] = [
  {
    name: "Shield",
    scenario: "funded",
    pad: "grant-sheet-pin",
    step: "grant-sheet",
    go: async (page) => {
      await openTransfer(page, "coreToShielded");
      await page.getByTestId("transfer-amount").fill("0.01");
      await page.getByTestId("transfer-continue").click();
      await expect(page.getByTestId("shielded-body")).toHaveAttribute("data-step", "confirm");
      return page.getByTestId("shielded-go");
    },
    done: async (page) => {
      await expect(page.getByTestId("grant-sheet")).toHaveCount(0, { timeout: 20_000 });
      await expect(page.getByTestId("shielded-body")).not.toHaveAttribute("data-step", "confirm");
    },
  },
  {
    name: "Create a proposal",
    scenario: "governance",
    pad: "create-pin",
    step: "create-pin-step",
    go: SHEETS.find((s) => s.pad === "create-pin")!.go,
    done: async (page) => {
      await expect(page.getByTestId("create-pin-step")).toHaveCount(0, { timeout: 20_000 });
    },
  },
];

for (const cross of CROSSES)
  for (const [from, to] of [
    [WINDOW, PHONE],
    [PHONE, WINDOW],
  ])
    test(`${cross.name}: a PIN step opened at ${from.width}×${from.height} stays the same step through ${to.width}×${to.height} and back, and answers the request it was opened for`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await open(page, cross.scenario, from);
      const compact = (size: { width: number }) => size === PHONE;
      const layoutIs = (size: { width: number }) => (compact(size) ? expect(page.locator("html")).toHaveAttribute("data-layout", "compact") : expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact"));
      await layoutIs(from);
      await page.evaluate(() => {
        const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => unknown }; __asks: string[] };
        w.__asks = [];
        const invoke = w.__TAURI_INTERNALS__.invoke;
        w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
          if (c.startsWith("authorize")) w.__asks.push(c);
          return invoke(c, a, o);
        };
      });
      await pressWhenArmed(await cross.go(page));
      const step = page.getByTestId(cross.step);
      await expect(page.getByTestId(`${cross.pad}-key-1`)).toBeEnabled({ timeout: 20_000 });
      await markStep(step);
      for (const d of PIN.slice(0, 3)) await page.getByTestId(`${cross.pad}-key-${d}`).click();
      for (const size of [to, from]) {
        await page.setViewportSize(size);
        await layoutIs(size);
        await rest(page);
        await expect(step, `the step at ${size.width}×${size.height}`).toBeVisible();
        expect(await sameStep(step), `the same step at ${size.width}×${size.height}`).toBe(true);
        expect(await missedKeys(page, cross.pad), `keys missed at ${size.width}×${size.height}`).toEqual([]);
      }
      expect(await page.evaluate(() => (window as unknown as { __asks: string[] }).__asks), "nothing asked before the PIN is whole").toEqual([]);
      for (const d of PIN.slice(3)) await page.getByTestId(`${cross.pad}-key-${d}`).click();
      await cross.done(page);
      expect(await page.evaluate(() => (window as unknown as { __asks: string[] }).__asks), "one request, asked once").toHaveLength(1);
      expect(errors).toEqual([]);
    });
