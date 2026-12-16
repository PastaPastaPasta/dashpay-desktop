import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectiveDashPayStatus, forgetCreatedWallet, isCreatedWallet, noteCreatedWallet } from "./createdWallet";
import { homeCard, type StatusInputs } from "../dashpay/status";
import { sidebarJoins } from "../components/shell";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const baseInputs = (status: StatusInputs["status"], syncPercent: number | null = null): StatusInputs => ({
  status,
  statusError: false,
  main: undefined,
  registration: undefined,
  lock: "unlocked",
  deviceUnlocked: false,
  syncPercent,
  date: () => "Jan 1, 2026",
  amount: (d) => `${d} tDASH`,
  discreet: false,
  instant: undefined,
});

describe("createdWallet (#2398)", () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", storage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("treats startupIncomplete lookup and discovery failures on a newly created wallet as Join DashPay", () => {
    noteCreatedWallet("new-1");
    expect(isCreatedWallet("new-1")).toBe(true);

    for (const startup of ["notRun", "starting", "discoveryFailed", "identityUnsettled"] as const) {
      // Unread sync, stopped uncaught-up sync, and actively syncing all retain waitingForSync.
      for (const sync of [undefined, { caughtUp: false }] as const) {
        const whileWaiting = effectiveDashPayStatus("new-1", { kind: "startupIncomplete", startup }, sync);
        expect(whileWaiting).toEqual({ kind: "noIdentity", reason: "waitingForSync" });
        expect(sidebarJoins(whileWaiting)).toBe(true);
        const card = homeCard(baseInputs(whileWaiting, sync ? 42 : null));
        expect(card?.state).toBe("joinWaiting");
        expect(card?.action?.label).toBe("Join DashPay");
      }

      const synced = effectiveDashPayStatus("new-1", { kind: "startupIncomplete", startup }, { caughtUp: true });
      expect(synced).toEqual({ kind: "noIdentity", reason: null });
      expect(sidebarJoins(synced)).toBe(true);
      expect(homeCard(baseInputs(synced))?.state).toBe("join");
    }
  });

  it("keeps seedBindingUnverified and restored wallets unchanged", () => {
    noteCreatedWallet("new-1");
    expect(effectiveDashPayStatus("new-1", { kind: "startupIncomplete", startup: "seedBindingUnverified" }, { caughtUp: false })).toEqual({
      kind: "startupIncomplete",
      startup: "seedBindingUnverified",
    });
    expect(effectiveDashPayStatus("restored-1", { kind: "startupIncomplete", startup: "discoveryFailed" }, { caughtUp: false })).toEqual({
      kind: "startupIncomplete",
      startup: "discoveryFailed",
    });
    forgetCreatedWallet("new-1");
    expect(isCreatedWallet("new-1")).toBe(false);
  });
});
