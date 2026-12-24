import { FIXTURE_FILES } from "../src/fixture/settings";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import type { Route } from "../src/api/generated/types";
import { FIXTURE_NOW } from "../src/fixture/wallet";
import { seedExplainerDismissed } from "./coinjoin";
import { fixtureUrl } from "./helpers";
import { expectLanguagesFit } from "./languageFit";
import { STATES as SWEPT, type State } from "./sweepStates";

// Every screen and sheet of the window holds its text in every shipped language, at the usual size and at the
// smallest. DW_LANG_SHOTS=<dir> also writes <dir>/window/<state>/<size>-<lang>.png.

const navigate = (page: Page, route: Route) => page.evaluate((r) => window.__dwFixture!.shellCommand({ kind: "navigate", route: r }), route);
/** The Trezor step on a custom path, with the device's refusal of it. */
const trezorPath = async (page: Page) => {
  await page.getByTestId("onboarding-trezor").click();
  await page.getByTestId("hardware-advanced").locator("summary").click();
  await page.getByTestId("hardware-by-path").click();
  await page.getByTestId("hardware-account").fill("0h/7");
  await page.getByTestId("hardware-connect").click();
  await page.getByTestId("hardware-failure").waitFor();
};
/** Beside a Trezor wallet whose account can't be read, one on account 3 and one on a custom path, in Settings. */
const trezorWallets = async (page: Page) => {
  for (const custom of [false, true]) {
    await page.evaluate((prompts) => {
      const { settings, wallets } = window.__dwFixture!.world;
      settings.trezor = { prompts };
      (settings.trezorPaths ??= {})[wallets[0].summary.walletId] = null;
    }, custom);
    await navigate(page, "settings");
    await page.getByTestId("settings-tabs-wallets").click();
    await page.getByTestId("settings-add-wallet").click();
    await page.getByTestId("onboarding-trezor").click();
    await page.getByTestId("hardware-advanced").locator("summary").click();
    if (custom) await page.getByTestId("hardware-by-path").click();
    await page.getByTestId("hardware-account").fill(custom ? "0h/7" : "3");
    await page.getByTestId("hardware-connect").click();
    await page.getByTestId("onboarding-open").click();
  }
  await navigate(page, "settings");
};
const addAccount3 = async (page: Page) => {
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "addWallet" }));
  await page.getByTestId("onboarding-trezor").click();
  await page.getByTestId("hardware-advanced").locator("summary").click();
  await page.getByTestId("hardware-account").fill("3");
  await page.getByTestId("hardware-connect").click();
};
const removeTrezor = (index: number) => async (page: Page) => {
  await trezorWallets(page);
  await page.getByTestId("settings-tabs-wallets").click();
  await page.locator(".settings-wallet").nth(index).getByRole("button", { name: /remove/i }).click();
  await page.getByTestId("settings-remove-trezor-path").waitFor();
};
const openSync = async (page: Page) => (await page.getByTestId("status-sync").click(), page.getByTestId("sync-sheet").waitFor());
const STATES: Record<string, State> = {
  ...SWEPT,
  "trezor-account-number": {
    scenario: "no-wallet",
    go: async (page) => {
      await page.getByTestId("onboarding-trezor").click();
      await page.getByTestId("hardware-advanced").locator("summary").click();
      await page.getByTestId("hardware-account").fill("0");
      await page.getByTestId("hardware-connect").click();
      await page.getByTestId("hardware-account-problem").waitFor();
    },
  },
  "trezor-account-path": { scenario: "no-wallet", go: trezorPath },
  "sheet-remove-trezor-unread": { scenario: "trezor", go: removeTrezor(0) },
  "sheet-remove-trezor-account": { scenario: "trezor", go: removeTrezor(1) },
  "sheet-remove-trezor-path": { scenario: "trezor", go: removeTrezor(2) },
  "trezor-already-added": {
    scenario: "trezor",
    go: async (page) => {
      await addAccount3(page);
      await page.getByTestId("onboarding-open").click();
      await page.evaluate(() => void (window.__dwFixture!.world.wallets[1].summary.trezor = false));
      await addAccount3(page);
      await page.getByTestId("onboarding-failure").waitFor();
    },
  },
  "restore-only-trezor": {
    scenario: "restore-holds-restored",
    go: async (page) => {
      await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "addWallet" }));
      await page.getByTestId("onboarding-welcome-text").waitFor();
    },
  },
  "sheet-wipe-trezors": {
    scenario: "trezor",
    go: async (page) => {
      await trezorWallets(page);
      await page.getByTestId("settings-tabs-security").click();
      await page.getByTestId("settings-wipe").click();
      await page.getByTestId("settings-wipe-trezors").waitFor();
    },
  },
  "swap-form": { scenario: "funded", extra: "&network=mainnet", go: async (page) => (await navigate(page, "swap"), await page.getByTestId("dex-start-buy").click(), await page.getByText("Enter an amount to get a quote.").first().waitFor()) },
  "import-refused": {
    scenario: "funded",
    go: async (page) => {
      await navigate(page, "settings");
      await page.getByTestId("settings-tabs-backups").click();
      await page.getByTestId("settings-import-file").click();
      await page.evaluate((p) => (window.__dwFixture!.world.tools.files.open = { name: p, data: "" }), FIXTURE_FILES.walletDatNonHd);
      await page.getByTestId("settings-import-path").fill(FIXTURE_FILES.walletDatNonHd);
      await page.getByTestId("settings-import-inspect").click();
      await page.getByTestId("settings-import-error").waitFor();
    },
  },
  "sheet-swap-services": { scenario: "funded", extra: "&network=mainnet&services=ask", go: async (page) => (await navigate(page, "swap"), await page.getByTestId("dex-start-buy").click(), await page.getByTestId("swap-services").waitFor()) },
  "sheet-gift-services": { scenario: "funded", extra: "&network=mainnet&services=ask", go: async (page) => (await page.getByTestId("sidebar-explore").click(), await page.getByTestId("gift-services").waitFor()) },
  // The status bar's title, DashPay's card and each reason in Sync progress.
  "home-platform-not-synced": { scenario: "dashpay-look-failed", go: (page) => page.getByTestId("dashpay-card").waitFor() },
  "home-shielded-not-synced": { scenario: "shielded-pass-failed", go: (page) => page.getByTestId("hero").waitFor() },
  "sheet-sync-not-synced": { scenario: "shielded-pass-failed", go: openSync },
  "sheet-sync-next-start": { scenario: "dashpay-seed-unverified", go: openSync },
  "sheet-sync-waits-for-network": { scenario: "platform-waits-for-network", go: openSync },
  "tools-dashpay-look-failed": { scenario: "dashpay-look-failed", go: async (page) => (await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "tools", tab: "information" })), page.getByTestId("information-dashpay-line").waitFor()) },
  "sheet-invitation": { scenario: "dashpay-no-identity", go: async (page) => (await navigate(page, "joinDashPay"), await page.getByTestId("join-invitation").click(), await page.getByTestId("claim-paste-field").waitFor()) },
  "sheet-withdraw-all-newer-platform": {
    scenario: "mn-evonodes-keys",
    clock: true,
    go: async (page) => {
      await page.getByTestId("sidebar-masternodes").click();
      await page.evaluate(() => void (window.__dwFixture!.world.masternodes.newerPlatform = true));
      await page.getByTestId("mn-summary-withdraw-all").click();
      await page.getByTestId("mn-withdraw-all").getByText("Update DashPay Desktop to use the owner key").waitFor();
    },
  },
};

const SIZES = [
  { width: 1280, height: 820 },
  { width: 920, height: 600 },
];

for (const [name, state] of Object.entries(STATES))
  for (const size of SIZES)
    test(`${name} holds every language's text at ${size.width}`, async ({ page }, info) => {
      test.slow();
      await seedExplainerDismissed(page);
      if (state.clock) await page.clock.setFixedTime(FIXTURE_NOW);
      await page.setViewportSize(size);
      await page.goto(fixtureUrl(state.scenario, "light", state.extra ?? ""));
      await page.locator("[data-testid=toolbar], [data-testid=lock-screen], [data-testid=onboarding-welcome]").first().waitFor();
      await state.go(page);
      await page.mouse.move(0, 0);
      const dir = process.env.DW_LANG_SHOTS && info.project.name === "webkit" ? join(process.env.DW_LANG_SHOTS, "window", name) : null;
      if (dir) mkdirSync(dir, { recursive: true });
      await expectLanguagesFit(page, dir ? (lang) => page.screenshot({ path: join(dir, `${size.width}-${lang}.png`), animations: "disabled" }) : undefined);
    });
