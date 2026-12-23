import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashPayStatus, NetworkKind, ShieldedReadiness } from "../../api/generated/types";
import type { usePoolBalances } from "../../api/queries";
import { DEFAULT_PREFS, ui } from "../../app/ui";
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
}));

vi.mock("../../onboarding/model", async (original) => ({
  ...(await original<typeof import("../../onboarding/model")>()),
  useModel: (model: unknown) => model,
}));
vi.mock("../../api/queries", async (original) => ({
  ...(await original<typeof import("../../api/queries")>()),
  useBackend: () => ({ locale: "en-US" }),
  usePoolBalances: () => state.pools,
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
  state.pools = { platform: 0, shielded: 0, shieldedHold: null } as unknown as PoolBalances;
  return renderToStaticMarkup(
    createElement(JoinDashPayPage, {
      walletId: "w",
      network: { kind, dirName: kind, unitName },
    }),
  );
}

describe("JoinDashPayPage shortfall", () => {
  beforeEach(() => {
    resetWizards();
    ui.set({ route: "joinDashPay", invitation: null, prefs: DEFAULT_PREFS });
  });
  afterEach(() => ui.set({ prefs: DEFAULT_PREFS }));
  const shieldedOff = () => ui.set({ prefs: { ...DEFAULT_PREFS, experimentalOverrides: { mainnet: { shieldedRegistration: false } } } });

  it("reserves the watch-only explanation for unpaired accounts", () => {
    const status = { kind: "noIdentity", reason: "watchOnly" } as const;
    expect(renderPage({ status })).toContain(JOIN_COPY.watchOnly);
    const paired = renderPage({ status, trezor: true });
    expect(paired).not.toContain(JOIN_COPY.watchOnly);
    expect(paired).toContain("Use a separate software wallet to join.");
  });

  it("shows the plain shortfall with Shielded turned off, its readiness unread and the balance short", () => {
    shieldedOff();
    const html = renderPage({ network: "mainnet", availableDuffs: 1_000_000, readiness: null });
    expect(html).toContain('data-testid="join-shortfall"');
    expect(html).toContain(JOIN_COPY.shortfall("0.031 DASH"));
    expect(html).not.toContain('data-testid="join-shielded-readiness"');
  });

  it("hides the shortfall while syncing and shows it once synced", () => {
    shieldedOff();
    const syncing = renderPage({ network: "mainnet", status: { kind: "noIdentity", reason: "waitingForSync" }, availableDuffs: 0 });
    expect(syncing).not.toContain('data-testid="join-shortfall"');

    const synced = renderPage({ network: "mainnet", status: { kind: "noIdentity", reason: null }, availableDuffs: 0 });
    expect(synced).toContain('data-testid="join-shortfall"');
    expect(synced).toContain(JOIN_COPY.shortfall("0.031 DASH"));
  });

  it("shows the plain shortfall in discreet mode without revealing balances", () => {
    shieldedOff();
    const html = renderPage({ network: "mainnet", availableDuffs: 1_000_000, discreet: true });
    expect(html).toContain('data-testid="join-shortfall"');
    expect(html).toContain(JOIN_COPY.shortfall("0.031 DASH"));
    expect(html).not.toContain("0.01 DASH");
  });

  it.each(["mainnet", "testnet"] as const)("keeps null meaning unread on %s while Shielded readiness has not loaded", (network) => {
    const html = renderPage({ network, availableDuffs: 1_000_000, readiness: null });
    expect(html).not.toContain('data-testid="join-shortfall"');
  });
});
