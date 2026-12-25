import { expect, test, type Page } from "./base";
import { TOKEN } from "../../src/fixture/tokens";
import { fromMore, horizontalOverflow, keysGone, openPhone } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS } from "./pin";

// A wallet without its keys (after a start over, docs/design/MOBILE-UNLOCK.md "No recovery phrase"): what they must
// sign is off and says so.

const SHIELDED = "tdash1zq0k8yv6m2e3x9n4c5w7a8s0d2f4g6h8j0k2l4m6n8p0q2r4s6t8u0v2w4x6y8z0a2c4e6g8j0m2";
const PLATFORM = "tdash1kq7r3m9x2v5c8n4z6w0e2t4y6u8p0s2a4d6f8h";

async function sendTo(page: Page, address: string) {
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").fill(address);
  await page.getByTestId("compact-title").tap();
  await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
}

async function marketName(page: Page, label: string) {
  await fromMore(page, "marketplace");
  await expect(page.getByTestId("marketplace-check")).toHaveText(/All \d+ names checked\./, { timeout: 20_000 });
  const name = page.getByTestId(`marketplace-name-${label}`);
  if (!(await name.isVisible())) await page.getByTestId("marketplace-view-all").tap();
  await name.tap();
}

// Each place where a wallet without its keys could still ask for a PIN that nothing comes of.
const WAITS: Record<string, { scenario: string; extra?: string; go: (page: Page) => Promise<unknown>; off: string }> = {
  "Send from Shielded": { scenario: "funded", go: (page) => sendTo(page, SHIELDED), off: "pay-continue" },
  "Send from Platform": { scenario: "funded", go: (page) => sendTo(page, PLATFORM), off: "pay-continue" },
  "a username's sale": { scenario: "dashpay-registered", go: (page) => marketName(page, "alice"), off: "marketplace-list" },
  "a username's purchase": { scenario: "dashpay-registered", go: (page) => marketName(page, "bob-shop"), off: "marketplace-buy" },
  "another username": {
    scenario: "dashpay-registered",
    go: async (page) => {
      await fromMore(page, "profile");
      await page.getByTestId("profile-usernames-row").tap();
    },
    off: "profile-add-username",
  },
  "an invitation": { scenario: "invitation-valid", go: (page) => page.getByTestId("home-invitation-card").locator("button, a").first().tap(), off: "claim-accept" },
  "a token's send": {
    scenario: "dashpay-tokens",
    go: async (page) => {
      await fromMore(page, "profile");
      await page.getByTestId("profile-tokens-row").tap();
      await page.locator(`[data-testid=tokens-row][data-token="${TOKEN.gem}"]`).tap();
    },
    off: "token-send",
  },
  "a look for own identities": { scenario: "dashpay-identities", go: (page) => fromMore(page, "settings-advanced"), off: "identities-find-mine" },
  "a signed message": { scenario: "funded", go: (page) => page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "tools", tab: "signVerify" })), off: "sign-sign" },
  "a swap to Dash": {
    scenario: "funded",
    extra: "&network=mainnet",
    go: async (page) => {
      await page.getByTestId("tab-money").tap();
      await page.getByTestId("money-swap").tap();
    },
    off: "dex-start-buy",
  },
};

for (const [name, w] of Object.entries(WAITS))
  test(`${name} waits for the keys, and says so`, async ({ page }) => {
    await openPhone(page, w.scenario, "light", w.extra);
    await w.go(page);
    await page.getByTestId(w.off).waitFor();
    await keysGone(page);
    await expect(page.getByTestId(w.off)).toBeDisabled();
    await expect(page.getByText("Add this wallet's keys first.").first()).toBeVisible();
    expect(await horizontalOverflow(page)).toEqual([]);
  });

test("what is not off yet asks for no PIN and says why, and Edit profile opens no form", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "&unlock=pin-nobio");
  await fromMore(page, "profile");
  await page.getByTestId("profile-tips").tap();
  await page.getByTestId("tip-core").getByRole("button", { name: "Publish" }).tap();
  await keysGone(page);
  await page.getByTestId("tip-confirm").tap();
  await expect(page.getByText("This is a watch-only wallet: it can't sign.").first()).toBeVisible();
  await expect(page.locator("[data-testid$=pin-keys]")).toHaveCount(0);

  await page.goto("about:blank");
  await openPhone(page, "dashpay-registered");
  await fromMore(page, "profile");
  await keysGone(page);
  await page.getByTestId("profile-edit").tap();
  await expect(page.getByText("Add this wallet's keys first.").first()).toBeVisible();
  await expect(page.getByTestId("edit-profile-name")).toHaveCount(0);
});

test("neither the PIN nor the biometric is asked for before the reason", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "&unlock=pin");
  await fromMore(page, "profile");
  await page.getByTestId("profile-tips").tap();
  await page.getByTestId("tip-core").getByRole("button", { name: "Publish" }).tap();
  const prompts = () => page.evaluate(() => window.__dwFixture!.world.phone!.prompts);
  const before = await prompts();
  await keysGone(page);
  await page.getByTestId("tip-confirm").tap();
  await expect(page.getByText("This is a watch-only wallet: it can't sign.").first()).toBeVisible();
  expect(await prompts()).toBe(before);
  await expect(page.locator("[data-testid$=pin-keys]")).toHaveCount(0);
});

test("a wallet with its keys never sees it, also right after an unlock", async ({ page }) => {
  await openPhone(page, "two-step-ready", "light", "&unlock=pin-nobio");
  // Any frame that says it counts, from the unlock on.
  await page.evaluate(() => {
    const w = window as unknown as { __said: number };
    w.__said = 0;
    new MutationObserver(() => {
      if (document.body.textContent!.includes("Add this wallet's keys first.")) w.__said++;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    window.__dwFixture!.shellCommand({ kind: "lock" });
  });
  await enterPin(page, "lock-pin", FIXTURE_PIN_DIGITS);
  await page.locator('[data-txid="route:route-1"]').tap();
  await expect(page.getByTestId("route-sheet-finish")).toBeEnabled();
  await page.getByTestId("route-sheet-finish").tap();
  await expect(page.locator("[data-testid$=pin-keys]").first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __said: number }).__said)).toBe(0);
});
