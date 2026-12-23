import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashPayStatus, NetworkKind, RegistrationQuote, ShieldedCheckName, ShieldedReadiness } from "../../api/generated/types";
import type { usePoolBalances } from "../../api/queries";
import { ui } from "../../app/ui";
import type { PayWithInputs } from "../../dashpay/payWith";
import { JOIN_COPY, type StatusInputs } from "../../dashpay/status";
import { resetWizards } from "../../dashpay/wizard";
import { JoinDashPayPage } from "./JoinDashPay";

type PoolBalances = ReturnType<typeof usePoolBalances>;

const state = vi.hoisted(() => ({
  trezor: false,
  inputs: null as unknown as StatusInputs,
  quote: { totalDuffs: 3_002_260, availableDuffs: 1_000_000 } as { totalDuffs: number; availableDuffs: number } | undefined,
  readiness: null as ShieldedReadiness | null,
  pools: { platform: 0, shielded: 0, shieldedHold: null } as unknown as PoolBalances,
  platform: { error: null } as PayWithInputs["platform"],
  pending: 0,
}));

vi.mock("../../onboarding/model", async (original) => ({
  ...(await original<typeof import("../../onboarding/model")>()),
  useModel: (model: unknown) => model,
}));
vi.mock("../../api/queries", async (original) => ({
  ...(await original<typeof import("../../api/queries")>()),
  useBackend: () => ({ locale: "en-US" }),
  usePoolBalances: () => state.pools,
  useBalance: () => ({ data: { unconfirmed: state.pending, restoreHeld: 0 } }),
  useWallets: () => ({ data: [{ walletId: "w", trezor: state.trezor }] }),
}));
vi.mock("../../coinjoin/queries", async (original) => ({
  ...(await original<typeof import("../../coinjoin/queries")>()),
  useCoinJoinStatus: () => ({ isSuccess: false, data: undefined }),
}));
vi.mock("../../dashpay/queries", async (original) => ({
  ...(await original<typeof import("../../dashpay/queries")>()),
  useStatusInputs: () => ({ inputs: state.inputs, retry: () => undefined }),
  useUsernameQuote: () => state.quote,
  useShieldedReadiness: (_walletId: string, enabled = true) => (enabled ? state.readiness : null),
  usePlatformSource: (_walletId: string, enabled = true) => (enabled ? state.platform : undefined),
  useRegistrations: () => ({ data: [], isSuccess: true, isError: false, refetch: async () => ({ isSuccess: true, data: [] }) }),
  useNamesRead: () => undefined,
}));

function renderPage(opts: {
  network?: NetworkKind;
  trezor?: boolean;
  status?: DashPayStatus;
  availableDuffs?: number;
  discreet?: boolean;
  readiness?: ShieldedReadiness | null;
  held?: boolean;
  platform?: PayWithInputs["platform"];
  pending?: number;
} = {}) {
  const kind = opts.network ?? "mainnet";
  const unitName = kind === "mainnet" ? "DASH" : "tDASH";
  state.trezor = !!opts.trezor;
  state.inputs = {
    status: opts.status ?? { kind: "noIdentity", reason: null },
    statusError: false,
    main: undefined,
    registration: undefined,
    lock: "unlocked",
    syncPercent: null,
    date: (secs) => `day ${secs}`,
    amount: (duffs) => `${duffs / 1e8} ${unitName}`,
    discreet: opts.discreet ?? false,
  };
  state.quote = { totalDuffs: 3_002_260, availableDuffs: opts.availableDuffs ?? 1_000_000 };
  state.readiness = opts.readiness ?? null;
  state.pools = { platform: 0, shielded: 0, shieldedHold: opts.held ? { credits: "3000000000" } : null } as unknown as PoolBalances;
  state.platform = "platform" in opts ? opts.platform : { error: null };
  state.pending = opts.pending ?? 0;
  return renderToStaticMarkup(
    createElement(JoinDashPayPage, {
      walletId: "w",
      network: { kind, dirName: kind, unitName },
    }),
  );
}

describe("JoinDashPayPage shortfall on mainnet", () => {
  beforeEach(() => {
    resetWizards();
    ui.set({ route: "joinDashPay", invitation: null });
  });

  it("reserves the watch-only explanation for unpaired accounts", () => {
    const status = { kind: "noIdentity", reason: "watchOnly" } as const;
    expect(renderPage({ status })).toContain(JOIN_COPY.watchOnly);
    const paired = renderPage({ status, trezor: true });
    expect(paired).not.toContain(JOIN_COPY.watchOnly);
    expect(paired).toContain("Use a separate software wallet to join.");
  });

  it("shows the plain shortfall on mainnet when Shielded readiness is unread and balance is short", () => {
    const html = renderPage({ network: "mainnet", availableDuffs: 1_000_000, readiness: null });
    expect(html).toContain('data-testid="join-shortfall"');
    expect(html).toContain(JOIN_COPY.shortfallMore("0.021 DASH"));
    expect(html).not.toContain('data-testid="join-shielded-readiness"');
  });

  it("hides the shortfall on mainnet while syncing and shows it once synced", () => {
    const syncing = renderPage({ network: "mainnet", status: { kind: "noIdentity", reason: "waitingForSync" }, availableDuffs: 0 });
    expect(syncing).not.toContain('data-testid="join-shortfall"');

    const synced = renderPage({ network: "mainnet", status: { kind: "noIdentity", reason: null }, availableDuffs: 0 });
    expect(synced).toContain('data-testid="join-shortfall"');
    expect(synced).toContain(JOIN_COPY.shortfall("0.031 DASH"));
  });

  it("shows the plain shortfall on mainnet in discreet mode without revealing balances", () => {
    const html = renderPage({ network: "mainnet", availableDuffs: 1_000_000, discreet: true });
    expect(html).toContain('data-testid="join-shortfall"');
    expect(html).toContain(JOIN_COPY.shortfallDiscreet("0.031 DASH"));
    expect(html).not.toContain("0.01 DASH");
    expect(html).not.toContain("0.021 DASH");
  });

  it("keeps null meaning unread off mainnet while Shielded readiness has not loaded", () => {
    const html = renderPage({ network: "testnet", availableDuffs: 1_000_000, readiness: null });
    expect(html).not.toContain('data-testid="join-shortfall"');
  });
});

describe("JoinDashPayPage with no Dash", () => {
  const readiness = (failed: ShieldedCheckName | null): ShieldedReadiness => ({
    denomination: "3000000000",
    checks: (["balance", "rested"] as const).map((check) => ({ check, ready: check !== failed })),
    readyAt: null,
    poolNotes: null,
    poolRequired: 250,
    change: null,
  });
  const has = (html: string, id: string) => html.includes(`data-testid="${id}"`);
  const broke = { network: "testnet", availableDuffs: 0, readiness: readiness("balance") } as const;

  beforeEach(() => {
    resetWizards();
    ui.set({ route: "joinDashPay", invitation: null });
  });

  it("offers Receive Dash in place of Create username, and keeps the invitation", () => {
    const html = renderPage(broke);
    expect(html).toContain("Add about 0.031 tDASH to create a username.");
    expect(has(html, "join-receive")).toBe(true);
    expect(has(html, "join-create")).toBe(false);
    expect(has(html, "join-invitation")).toBe(true);
    expect(html).toMatch(/data-testid="join-identity-only"[^>]*disabled/);
  });

  it("says Dash on its way is arriving", () => {
    expect(renderPage({ ...broke, pending: 3_100_000 })).toContain("Your Dash is arriving.");
  });

  it("offers Create username when Platform or Shielded can pay, or while one is unread", () => {
    for (const opts of [{ ...broke, platform: { quote: {} as RegistrationQuote } }, { ...broke, platform: undefined }, { ...broke, readiness: readiness(null) }, { ...broke, readiness: null }]) {
      const html = renderPage(opts);
      expect(has(html, "join-create")).toBe(true);
      expect(has(html, "join-shortfall")).toBe(false);
    }
  });

  it("shows the Shielded readiness only for funds that will pay", () => {
    expect(has(renderPage(broke), "join-shielded-readiness")).toBe(false);
    expect(has(renderPage({ ...broke, availableDuffs: 10e8 }), "join-shielded-readiness")).toBe(false);
    expect(has(renderPage({ ...broke, readiness: readiness("rested") }), "join-shielded-readiness")).toBe(true);
    expect(has(renderPage({ ...broke, held: true }), "join-shielded-readiness")).toBe(true);
  });
});
