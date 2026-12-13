// A move out of Shielded of several transitions (dw-engine `shielded_move`) is one transfer to the
// user: its transitions' rows read as one, pending while any part of it has not gone through.

import type { ShieldedActivity, ShieldedMoveView } from "../api/generated/types";

/** A transition may be stamped a little before the move's record. */
const SLACK_S = 300;

const KIND = { core: "withdrawal", platform: "unshield" } as const;

/** `records` with each move of several transitions as one record: its first transition's, carrying
 * the move's amount and fees. While a part has not gone through it is pending, with the whole amount;
 * once it stopped, it shows what moved. */
export function withShieldedMoves(records: readonly ShieldedActivity[], moves: readonly ShieldedMoveView[] | null | undefined): ShieldedActivity[] {
  const grouped = (moves ?? []).filter((m) => m.id !== null && m.transitions > 1);
  if (grouped.length === 0) return [...records];
  const taken = new Set<string>();
  const merged = new Map<string, ShieldedActivity>();
  for (const m of grouped) {
    const left = [...m.steps];
    const legs: ShieldedActivity[] = [];
    // Oldest first: the move's transitions ran in order.
    for (const a of [...records].reverse()) {
      // A refused transition left nothing: its row is not the move's.
      if (taken.has(a.id) || a.status === "failed" || a.kind !== KIND[m.to] || a.counterparty !== m.address) continue;
      if (a.createdAt !== null && a.createdAt < m.createdAt - SLACK_S) continue;
      const at = left.indexOf(a.credits);
      if (at < 0) continue;
      left.splice(at, 1);
      legs.push(a);
      taken.add(a.id);
    }
    if (legs.length === 0) continue;
    const open = m.state === "pending" || m.state === "unfinished";
    const sum = (f: (a: ShieldedActivity) => string | null) => legs.reduce((n, a) => n + BigInt(f(a) ?? "0"), 0n);
    const first = legs[0];
    merged.set(first.id, {
      ...first,
      credits: open ? m.credits : String(sum((a) => a.credits)),
      feeCredits: open ? m.feeCredits : String(sum((a) => a.feeCredits)),
      status: open || legs.some((a) => a.status !== "confirmed") ? "pending" : "confirmed",
      blockHeight: open ? null : first.blockHeight,
    });
  }
  return records.flatMap((a) => (merged.has(a.id) ? [merged.get(a.id)!] : taken.has(a.id) ? [] : [a]));
}
