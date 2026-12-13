// A move out of Shielded of several transitions (dw-engine `shielded_move`) is one transfer to the
// user: its transitions' rows read as one, pending while any part of it has not gone through. A row is
// the move's only when the move recorded it as one of its own transitions (`activities`), never by its
// address or amount: a later transfer to the same address of the same amount stays its own row.

import type { ShieldedActivity, ShieldedMoveView } from "../api/generated/types";

/** `records` with each move of several transitions as one record: its first transition's, carrying
 * the move's amount and fees. While a part has not gone through it is pending, with the whole amount;
 * once it stopped, it shows what moved. */
export function withShieldedMoves(records: readonly ShieldedActivity[], moves: readonly ShieldedMoveView[] | null | undefined): ShieldedActivity[] {
  const grouped = (moves ?? []).filter((m) => m.id !== null && m.transitions > 1 && m.activities.length > 0);
  if (grouped.length === 0) return [...records];
  const taken = new Set<string>();
  const merged = new Map<string, ShieldedActivity>();
  for (const m of grouped) {
    const own = new Set(m.activities);
    // Oldest first: the move's transitions ran in order. A refused transition left nothing.
    const legs = [...records].reverse().filter((a) => own.has(a.id) && !taken.has(a.id) && a.status !== "failed");
    if (legs.length === 0) continue;
    for (const a of legs) taken.add(a.id);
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
