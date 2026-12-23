import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Utxo } from "../../api/generated/types";
import { QUERY_DEFAULTS } from "../../api/queryDefaults";
import { BackendContext } from "../../api/queries";
import { IpcBackend } from "../../api/tauri";
import { ui } from "../../app/ui";
import { resetWizards, wizardFor } from "../../dashpay/wizard";
import { installFixture } from "../../fixture";
import { FIXTURE_WALLET_ID as walletId } from "../../fixture/scenarios";
import { appError } from "../../onboarding/testWorld";
import { JoinDashPayPage } from "./JoinDashPay";

// The Join page and the payment step over the fixture's engine and the app's own query settings: what
// a wallet short of a username's price is told, as each balance is held, unread, refused or failed.

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, get, server) => react.useSyncExternalStore(subscribe, get, server ?? get);
  return { ...react, default: { ...react, useSyncExternalStore }, useSyncExternalStore };
});

const HELD = { held: [{ activityId: "h", transition: "1".repeat(64), credits: "30000000000" }], heldCredits: "30000000000" };
const NO_SHIELDED = { balance: "0", notes: undefined, activity: [] };
const SCANNING = { ...NO_SHIELDED, ready: false, scanning: true };

const coin = (amount: number, over: Partial<Utxo> = {}): Utxo => ({
  outpoint: { txid: "7a".repeat(32), vout: 0 }, address: "yXbH3JxbVWgEzq6aZDyEbNQx5PtUfZvvXZ", amount, confirmations: 6, blockHeight: 1, timestamp: 1, instantLocked: true, chainLocked: true,
  userLocked: false, reserved: false, label: null, isChange: false, isCoinbase: false, coinjoinDenominated: false, coinjoinRounds: null, spendable: true, assetLockSpendable: true, excluded: null,
  pendingUnproven: false, receivedUnconfirmed: false, ...over,
});
const UNSEEN = { confirmations: 0, blockHeight: null, instantLocked: false, chainLocked: false, spendable: false, assetLockSpendable: false } as const;

function start(scenario: "empty" | "empty-activity", shielded: Record<string, unknown> = {}, opened: "open" | "again" = "open") {
  vi.stubGlobal("window", globalThis);
  const fixture = installFixture({ scenario });
  const { world } = fixture;
  Object.assign(world.pending.shielded!, shielded);
  const backend = new IpcBackend("fixture");
  // A static render draws a page just opened: `open` keeps a failed read as a page already open does.
  const client = new QueryClient({ defaultOptions: { ...QUERY_DEFAULTS, queries: { ...QUERY_DEFAULTS.queries, retryOnMount: opened === "again" } } });
  const page = () =>
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: backend }, createElement(JoinDashPayPage, { walletId, network: world.launch.network }))));
  const queries = () => client.getQueryCache().getAll();
  const asked = (q: ReturnType<typeof queries>[number]) => (q.options as { enabled?: unknown }).enabled !== false;
  /** Every read the page asks for, until it asks for no more. */
  const settled = async () => {
    for (;;) {
      for (const q of queries()) if (!asked(q)) client.getQueryCache().remove(q);
      const html = page();
      const due = queries().filter((q) => asked(q) && q.state.dataUpdateCount + q.state.errorUpdateCount === 0);
      if (due.length === 0) return html;
      await Promise.all(due.map((q) => q.fetch().catch(() => undefined)));
    }
  };
  const quotes = () => queries().filter((q) => q.queryKey[0] === "dashpay" && q.queryKey[1] === "quote");
  const dash = (coins: Utxo[], confirmed: number, unconfirmed = 0) => {
    const w = world.wallets[0];
    w.coins = coins;
    w.summary = { ...w.summary, balances: { ...w.summary.balances!, confirmed, unconfirmed, total: confirmed + unconfirmed } };
  };
  const step = () => wizardFor(backend, walletId).begin({ kind: "core" }, "source");
  return { world, backend, client, page, settled, quotes, dash, step };
}

const has = (html: string, id: string) => html.includes(`data-testid="${id}"`);
const tag = (html: string, id: string) => html.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const off = (html: string, id: string) => / disabled(=|>| )/.test(tag(html, id));
const kind = (html: string) => tag(html, "registration-pay-with").match(/data-kind="([^"]+)"/)?.[1];

beforeEach(() => {
  resetWizards();
  ui.set({ route: "joinDashPay", invitation: null, discreet: false });
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

describe("A: Shielded funds held or not scanned yet are waited for, never passed over for a public payment", () => {
  for (const [name, shielded, says] of [
    ["held by an earlier payment", { ...NO_SHIELDED, ...HELD }, "held by an earlier payment"],
    ["not scanned yet", SCANNING, "still syncing"],
  ] as const)
    it(name, async () => {
      const app = start("empty", shielded);
      app.step();
      const html = await app.settled();
      expect(kind(html)).toBe("tip");
      expect(html).toContain(says);
      expect(has(html, "privacy-advanced")).toBe(true);
      expect(has(html, "pay-with-platform")).toBe(false);
      expect(has(html, "privacy-shield-first")).toBe(false);
    });

  it("Platform as the one balance that can pay says the payment is public, for a username and an identity", async () => {
    for (const identityOnly of [false, true]) {
      resetWizards();
      const app = start("empty", NO_SHIELDED);
      wizardFor(app.backend, walletId).begin({ kind: "core", identityOnly }, "source");
      const html = await app.settled();
      expect(has(html, "pay-with-platform")).toBe(true);
      expect(html).toContain("This payment will be public");
      clearMocks();
    }
  });
});

describe("B: with Platform empty too, held or unscanned Shielded funds ask for no Dash", () => {
  for (const [name, shielded] of [["held", { ...NO_SHIELDED, ...HELD }], ["not scanned yet", SCANNING]] as const)
    it(name, async () => {
      const app = start("empty-activity", shielded);
      const html = await app.settled();
      expect(has(html, "join-create")).toBe(true);
      expect(off(html, "join-create")).toBe(false);
      expect(has(html, "join-shortfall")).toBe(false);
      expect(has(html, "join-shielded-readiness")).toBe(true);
      app.step();
      const step = await app.settled();
      expect(kind(step)).toBe("tip");
      expect(has(step, "registration-receive")).toBe(false);
    });

  it("a hold too small to help still asks", async () => {
    const html = await start("empty-activity", { ...NO_SHIELDED, held: [{ ...HELD.held[0], credits: "1000000" }], heldCredits: "1000000" }).settled();
    expect(has(html, "join-receive")).toBe(true);
  });
});

describe("C: Dash the wallet has but this cannot spend is named, on the page and the step", () => {
  for (const [name, coins, says] of [
    ["locked", [coin(5_000_000, { userLocked: true, spendable: false, assetLockSpendable: false })], "0.05 tDASH locked"],
    ["reserved", [coin(5_000_000, { reserved: true, spendable: false, assetLockSpendable: false })], "0.05 tDASH reserved"],
  ] as const)
    it(name, async () => {
      const app = start("empty-activity");
      app.dash([...coins], 5_000_000);
      const html = await app.settled();
      expect(html).toContain(`Your Dash can’t be used for this yet: ${says}.`);
      expect(has(html, "join-receive")).toBe(false);
      expect(off(html, "join-create")).toBe(true);
      app.step();
      const step = await app.settled();
      expect(step).toContain(`Your Dash can’t be used for this yet: ${says}.`);
      expect(has(step, "registration-receive")).toBe(false);
    });

  it("in CoinJoin, which a window's Home shows apart from Dash", async () => {
    const app = start("empty-activity");
    app.dash([coin(10_000_100, { coinjoinDenominated: true, coinjoinRounds: 4, assetLockSpendable: false })], 10_000_100);
    expect(await app.settled()).toContain("in CoinJoin.");
  });

  it("too little even so: what to add", async () => {
    const app = start("empty-activity");
    app.dash([coin(500_000, { userLocked: true, spendable: false, assetLockSpendable: false })], 500_000);
    expect(await app.settled()).toContain("Add about 0.031 tDASH to create a username.");
  });
});

describe("D: only Dash a registration can spend once it confirms is arriving", () => {
  const ARRIVING = '<span data-testid="join-shortfall">Your Dash is arriving.';

  it("the wallet's own change coming back is", async () => {
    const app = start("empty-activity");
    app.dash([coin(5_000_000, { ...UNSEEN, isChange: true })], 5_000_000);
    expect(await app.settled()).toContain(ARRIVING);
  });

  it("an unconfirmed CoinJoin coin is not", async () => {
    const app = start("empty-activity");
    app.dash([coin(10_000_100, { ...UNSEEN, coinjoinDenominated: true })], 0, 10_000_100);
    const html = await app.settled();
    expect(html).not.toMatch(/data-testid="join-shortfall"[^>]*>Your Dash is arriving/);
  });
});

describe("E: reading a refused quote again changes nothing on screen", () => {
  it("the page and the step", async () => {
    const app = start("empty-activity");
    const before = await app.settled();
    expect(has(before, "join-receive")).toBe(true);
    let answer = () => {};
    const out = new Promise<void>((r) => (answer = r));
    const quote = app.backend.registrationQuote.bind(app.backend);
    app.backend.registrationQuote = async (...args) => (await out, quote(...args));
    const again = app.quotes().map((q) => q.fetch().catch(() => undefined));
    expect(app.quotes().filter((q) => q.state.fetchStatus === "fetching").length).toBeGreaterThanOrEqual(3);
    expect(app.page()).toBe(before);
    app.step();
    const step = app.page();
    expect(kind(step)).toBe("short");
    expect(has(step, "registration-receive")).toBe(true);
    answer();
    await Promise.all(again);
    expect(app.page()).toBe(step);
  });

  it("the page opened again", async () => {
    const app = start("empty-activity", {}, "again");
    const before = await app.settled();
    app.backend.registrationQuote = () => new Promise(() => {});
    expect(has(before, "join-receive")).toBe(true);
    expect(app.page()).toBe(before);
  });

  it("a refused Shielded quote", async () => {
    const app = start("empty-activity", { spendsAvailable: false });
    const before = await app.settled();
    app.backend.registrationQuote = () => new Promise(() => {});
    for (const q of app.quotes()) void q.fetch();
    expect(app.page()).toBe(before);
  });
});

describe("F: a Platform read that failed says nothing about the balance", () => {
  const failPlatform = (app: ReturnType<typeof start>) => {
    const quote = app.backend.registrationQuote.bind(app.backend);
    app.backend.registrationQuote = async (id, request) => {
      if (request.funding.kind === "platformAddresses") throw appError("platform.unavailable");
      return quote(id, request);
    };
  };

  it("with none before it, no Dash is asked for, and the step says Platform did not answer", async () => {
    const app = start("empty-activity");
    failPlatform(app);
    const html = await app.settled();
    expect(has(html, "join-create")).toBe(true);
    expect(has(html, "join-shortfall")).toBe(false);
    app.step();
    const step = await app.settled();
    expect(has(step, "registration-receive")).toBe(false);
    expect(step).toContain("Dash Platform did not answer. Try again.");
  });

  it("with an answer before it, that one stands", async () => {
    for (const [scenario, shown] of [["empty", "join-create"], ["empty-activity", "join-receive"]] as const) {
      const app = start(scenario, NO_SHIELDED);
      const before = await app.settled();
      expect(has(before, shown)).toBe(true);
      failPlatform(app);
      await Promise.all(app.quotes().map((q) => q.fetch().catch(() => undefined)));
      expect(app.page()).toBe(before);
      clearMocks();
    }
  });
});

describe("G: the button waits for the reads that decide what it is", () => {
  it("and may be pressed only then", async () => {
    const app = start("empty-activity");
    const quote = app.backend.registrationQuote.bind(app.backend);
    app.backend.registrationQuote = () => new Promise(() => {});
    await Promise.race([app.settled(), new Promise((r) => setTimeout(r, 300))]);
    const waiting = app.page();
    expect(has(waiting, "join-create")).toBe(true);
    expect(off(waiting, "join-create")).toBe(true);
    expect(has(waiting, "join-shortfall")).toBe(false);
    app.backend.registrationQuote = quote;
    app.client.clear();
    const html = await app.settled();
    expect(off(html, "join-receive")).toBe(false);
  });
});

describe("an identity without a username, by its own price", () => {
  it("is offered while Platform covers it, and not a username", async () => {
    const app = start("empty-activity");
    const nothing = await app.settled();
    expect(off(nothing, "join-identity-only")).toBe(true);
    clearMocks();
    const some = start("empty-activity");
    some.world.pending.platform!.addresses[0].credits = "1000000000";
    const html = await some.settled();
    expect(has(html, "join-receive")).toBe(true);
    expect(off(html, "join-identity-only")).toBe(false);
  });
});
