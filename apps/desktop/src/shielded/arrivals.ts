// The moves into Shielded this session sent or finished, one record per move, for the screens that wait
// for Dash on its way there (transfer/shieldArriving.ts). It only watches: no move is sent, tried again
// or finished from here.

import type { ShieldOutcome } from "../api/generated/types";

export interface ShieldMove {
  /** Its lock, `null` while a send runs and has not named it. */
  txid: string | null;
  /** What Shielded gains, the pool's fee out. */
  duffs: number;
  /** `running`: its call is out; `sent`: the list of open locks says the rest; `refused`: Platform
   * refused it in the user's sheet, and it waits for a Finish. */
  state: "running" | "sent" | "landed" | "refused";
  /** When it came to this state (ms). */
  at: number;
  /** `landed`: when the first read that says a pass ended after it was taken (ms). */
  passAt: number | null;
}

/** An open lock of the wallet's list: `waits` while it goes on by itself or at the user's Finish. */
export interface OpenShield {
  txid: string;
  duffs: number;
  waits: boolean;
  /** When it turns late (ms). */
  lateAt: number;
}

/** A move is waited for this long after it came to its state. */
export const ARRIVING_MS = 20 * 60_000;

/** Kept out of a lock whose fee this session did not quote: above the pool's flat fee (0.0021 DASH). */
export const UNKNOWN_FEE_DUFFS = 300_000;
const gainOf = (lockDuffs: number) => Math.max(0, lockDuffs - UNKNOWN_FEE_DUFFS);

const NONE: readonly ShieldMove[] = [];
const moves = new Map<string, readonly ShieldMove[]>();
const listeners = new Set<() => void>();

export const shieldMoves = (walletId: string): readonly ShieldMove[] => moves.get(walletId) ?? NONE;

export function onShieldMoves(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

function keep(walletId: string, next: readonly ShieldMove[]) {
  moves.set(walletId, next);
  for (const f of listeners) f();
}

const without = (walletId: string, txid: string | null) => shieldMoves(walletId).filter((m) => m.txid !== txid);

const put = (walletId: string, txid: string | null, state: ShieldMove["state"], duffs: number) =>
  keep(walletId, [...without(walletId, txid), { txid, duffs, state, at: Date.now(), passAt: null }]);

const SENT_AS = { applied: "landed", proofWaiting: "sent", notApplied: "refused", consumptionUnknown: null } as const;

/** A send that gives Shielded `duffs` starts. Returns its end, with what it came to (`null`: refused or cancelled). */
export function shieldSending(walletId: string, duffs: number): (outcome: ShieldOutcome | null) => void {
  put(walletId, null, "running", duffs);
  return (outcome) => {
    keep(walletId, without(walletId, null));
    const state = outcome && SENT_AS[outcome.state.kind];
    if (state) put(walletId, outcome.txid, state, duffs);
  };
}

/** A finish of an open lock starts. Returns its end: whether Platform took the lock. */
export function shieldFinishing(walletId: string, lock: { txid: string; duffs: number; waits: boolean; checking: boolean }): (applied: boolean) => void {
  const before = shieldMoves(walletId).find((m) => m.txid === lock.txid);
  const duffs = before?.duffs ?? gainOf(lock.duffs);
  const waits = lock.waits && before?.state !== "refused";
  if (waits) put(walletId, lock.txid, "running", duffs);
  return (applied) => {
    // One being checked may have landed long ago: the balance may hold it already.
    if (applied && !lock.checking) put(walletId, lock.txid, "landed", duffs);
    else if (waits) put(walletId, lock.txid, "sent", duffs);
  };
}

/** A sync read taken at `takenAt` (ms) says no pass runs. Only the first after a move is kept: later ones say nothing new of it. */
export function shieldPassEnded(walletId: string, takenAt: number) {
  const found = (m: ShieldMove) => m.state === "landed" && m.passAt === null && takenAt > m.at;
  if (shieldMoves(walletId).some(found)) keep(walletId, shieldMoves(walletId).map((m) => (found(m) ? { ...m, passAt: takenAt } : m)));
}

export function forgetShieldMoves() {
  if (moves.size === 0) return;
  moves.clear();
  for (const f of listeners) f();
}

/** What is on its way to Shielded beyond the balance as last read (`null`: nothing). A move that landed
 * counts until the username's quote was read after the first pass that ended after it, and adds nothing
 * once the balance was. `until` (ms): when it changes by time alone. */
export function arrivingShields(
  all: readonly ShieldMove[],
  open: readonly OpenShield[],
  /** When the balance and the quote shown were asked for (ms). */
  read: { now: number; statusAt: number; quoteAt: number },
): { duffs: number | null; until: number } {
  const live = all.filter((m) => m.state === "refused" || read.now < m.at + ARRIVING_MS);
  let duffs: number | null = null;
  let until = Infinity;
  const count = (more: number, end: number) => {
    duffs = (duffs ?? 0) + more;
    until = Math.min(until, end);
  };
  for (const m of live) {
    const listed = open.find((l) => l.txid === m.txid);
    if (m.state === "running") count(m.duffs, m.at + ARRIVING_MS);
    else if (m.state === "sent") {
      if (listed ? listed.waits : read.statusAt <= m.at) count(m.duffs, listed ? Math.min(listed.lateAt, m.at + ARRIVING_MS) : m.at + ARRIVING_MS);
    } else if (m.state === "landed" && (m.passAt === null || read.quoteAt < m.passAt))
      count(m.passAt !== null && read.statusAt >= m.passAt ? 0 : m.duffs, m.at + ARRIVING_MS);
  }
  // The engine takes no second send while one is open: a lock listed beside a running send is that send's.
  if (!live.some((m) => m.txid === null))
    for (const l of open) if (l.waits && !live.some((m) => m.txid === l.txid)) count(gainOf(l.duffs), l.lateAt);
  return { duffs, until };
}
