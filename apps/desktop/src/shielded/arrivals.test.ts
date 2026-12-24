import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShieldOutcome } from "../api/generated/types";
import { takenRead } from "../api/queries";
import { LATE_MS } from "../transfer/pendingFinish";
import { ARRIVING_MS, arrivingShields, forgetShieldMoves, shieldFinishing, shieldMoves, shieldPassEnded, shieldSending, UNKNOWN_FEE_DUFFS, type OpenShield } from "./arrivals";

const W = "w";
const LOCK = "a".repeat(64);
const T0 = 1_000_000;
const outcome = (kind: ShieldOutcome["state"]["kind"]): ShieldOutcome =>
  ({ txid: LOCK, state: kind === "applied" ? { kind, balance: "0" } : kind === "notApplied" ? { kind, error: "platform.unavailable" } : { kind } });
const listed = (over: Partial<OpenShield> = {}): OpenShield => ({ txid: LOCK, duffs: 2_000_000, waits: true, lateAt: T0 + LATE_MS, ...over });
const read = (over: Partial<Parameters<typeof arrivingShields>[2]> = {}) => ({ now: Date.now(), statusAt: 0, quoteAt: 0, ...over });
const duffs = (open: OpenShield[] = [], over: Parameters<typeof read>[0] = {}) => arrivingShields(shieldMoves(W), open, read(over)).duffs;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  forgetShieldMoves();
});
afterEach(() => vi.useRealTimers());

describe("one record per move into Shielded", () => {
  it("a running send counts what its quote says arrives, once, also when its lock is already listed", () => {
    const ended = shieldSending(W, 1_990_000);
    expect(duffs()).toBe(1_990_000);
    expect(duffs([listed()])).toBe(1_990_000);
    ended(outcome("proofWaiting"));
    expect(duffs([listed()])).toBe(1_990_000);
  });

  it("a sent one counts before the list shows it, also when that read began in the same millisecond", () => {
    shieldSending(W, 1_990_000)(outcome("proofWaiting"));
    expect(duffs([], { statusAt: T0 - 1 })).toBe(1_990_000);
    expect(duffs([], { statusAt: T0 })).toBe(1_990_000);
    expect(duffs([listed()], { statusAt: T0 })).toBe(1_990_000);
    expect(duffs([], { statusAt: T0 + 1 })).toBeNull();
    expect(duffs([listed({ waits: false })], { statusAt: T0 + 1 })).toBeNull();
  });

  it("one that Platform refused, that failed or may have landed does not", () => {
    shieldSending(W, 1_990_000)(outcome("notApplied"));
    expect(duffs([listed()])).toBeNull();
    for (const ends of [outcome("consumptionUnknown"), null]) {
      forgetShieldMoves();
      shieldSending(W, 1_990_000)(ends);
      expect(shieldMoves(W)).toEqual([]);
    }
  });

  it("a landed one counts until a quote read after the first pass that ended after it, for good", () => {
    shieldSending(W, 1_990_000)(outcome("applied"));
    expect(duffs([listed()])).toBe(1_990_000);
    shieldPassEnded(W, T0);
    expect(shieldMoves(W)[0].passAt).toBeNull();
    shieldPassEnded(W, T0 + 10);
    expect(duffs([], { quoteAt: T0 + 9, statusAt: T0 + 9 })).toBe(1_990_000);
    // The balance has it, the quote was asked for before: nothing is added, and it still waits.
    expect(duffs([], { quoteAt: T0 + 9, statusAt: T0 + 10 })).toBe(0);
    expect(duffs([], { quoteAt: T0 + 10, statusAt: T0 + 9 })).toBeNull();
    shieldPassEnded(W, T0 + 5_000);
    expect(shieldMoves(W)[0].passAt).toBe(T0 + 10);
    expect(duffs([], { quoteAt: T0 + 10, statusAt: T0 + 5_000 })).toBeNull();
  });

  it("only a pass that ended well is one: not a running or failed one", async () => {
    shieldSending(W, 1_990_000)(outcome("applied"));
    vi.setSystemTime(T0 + 1);
    for (const [kind, sync, passAt] of [["status", { syncing: true, lastPassFailed: false }, null], ["info", { syncing: false, lastPassFailed: true }, null], ["info", { syncing: false, lastPassFailed: false }, T0 + 1]] as const) {
      await takenRead(`${kind}:${W}`, async () => sync);
      expect(shieldMoves(W)[0].passAt).toBe(passAt);
    }
  });

  it("a finish keeps the amount and counts while it runs, though the list has dropped the lock", () => {
    const ended = shieldFinishing(W, { ...listed(), checking: false });
    expect(duffs([], { statusAt: T0 + 1 })).toBe(2_000_000 - UNKNOWN_FEE_DUFFS);
    ended(true);
    expect(duffs([], { statusAt: T0 + 1 })).toBe(2_000_000 - UNKNOWN_FEE_DUFFS);
    shieldFinishing(W, { ...listed(), checking: false })(false);
    expect(duffs([listed()])).toBe(2_000_000 - UNKNOWN_FEE_DUFFS);
  });

  it("trying a refused one again does not count until it lands; one being checked never does", () => {
    shieldSending(W, 1_990_000)(outcome("notApplied"));
    const again = shieldFinishing(W, { ...listed(), checking: false });
    expect(duffs([listed()])).toBeNull();
    again(true);
    expect(duffs()).toBe(1_990_000);
    forgetShieldMoves();
    const check = shieldFinishing(W, { ...listed({ waits: false }), checking: true });
    expect(duffs()).toBeNull();
    check(true);
    expect(duffs()).toBeNull();
  });

  it("a lock of an earlier session leaves room for the fee it was not told", () => {
    expect(duffs([listed()])).toBe(2_000_000 - UNKNOWN_FEE_DUFFS);
    expect(duffs([listed({ waits: false })])).toBeNull();
    expect(duffs([listed({ duffs: 1 })])).toBe(0);
  });

  it("none is waited for after 20 minutes, and says when that is", () => {
    expect(ARRIVING_MS).toBe(LATE_MS);
    for (const ends of ["running", "proofWaiting", "applied"] as const) {
      forgetShieldMoves();
      vi.setSystemTime(T0);
      const ended = shieldSending(W, 1_990_000);
      if (ends !== "running") ended(outcome(ends));
      expect(arrivingShields(shieldMoves(W), [], read()).until).toBe(T0 + ARRIVING_MS);
      vi.setSystemTime(T0 + ARRIVING_MS - 1);
      expect(duffs()).toBe(1_990_000);
      vi.setSystemTime(T0 + ARRIVING_MS);
      expect(duffs()).toBeNull();
    }
    expect(arrivingShields([], [listed({ lateAt: T0 + 7 })], read()).until).toBe(T0 + 7);
  });
});
