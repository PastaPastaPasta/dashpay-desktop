import { useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { moveRefreshEndedAt, useBackend, useSyncRead } from "../api/queries";
import { shieldedReadinessKey } from "../dashpay/queries";
import { useModel } from "../onboarding/model";
import { fundFor } from "../platform/fund";
import { onOptimisticShieldedChange, shieldedFor, shieldRefused, shieldsSent, type ShieldSent } from "../shielded/flow";
import { LATE_MS, paysOther, pendingFinisherFor, type PendingTransfer } from "./pendingFinish";

/** The wallet's Dash on its way into Shielded (duffs): a move running now, one whose lock is still
 * finishing by itself or at the user's Finish, and one that landed until a pass has looked for its
 * notes and the username's quote was read after it. One that failed or was refused, is late or may already have
 * landed is no part of it. */
export function useShieldArriving(walletId: string, identityOnly = false): number {
  const b = useBackend();
  const client = useQueryClient();
  const shielded = shieldedFor(b, walletId);
  const finisher = pendingFinisherFor(walletId, { shielded, platform: fundFor(b, walletId) });
  useModel(shielded);
  useModel(finisher);
  const sent = useSyncExternalStore(onOptimisticShieldedChange, () => shieldsSent(walletId));
  const status = useSyncRead(`status:${walletId}`);
  const info = useSyncRead(`info:${walletId}`);
  const running = shielded.running && shielded.step === "running" && shielded.request?.kind === "add" ? shielded.request.duffs : 0;
  const quoteAt = client.getQueryState(shieldedReadinessKey(walletId, identityOnly))?.dataUpdatedAt ?? 0;
  const ended = (at: number) => moveRefreshEndedAt(at, [status, info]);
  return running + arrivingShields(finisher.transfers, sent, { now: Date.now(), statusAt: status?.takenAt ?? 0, ended, quoteAt });
}

export function arrivingShields(
  transfers: readonly PendingTransfer[],
  sent: readonly ShieldSent[],
  /** Times in ms; `ended`: when a pass that began after `at` was read to have ended, or `null`. */
  read: { now: number; statusAt: number; ended: (at: number) => number | null; quoteAt: number },
): number {
  const open = transfers.filter((p) => p.kind === "shielded" && !paysOther(p) && !shieldRefused(p.txid) && (p.state === "pending" || p.state === "needsUser"));
  const unseen = sent.filter(({ at, landed }) => {
    if (read.now - at >= LATE_MS) return false;
    if (!landed) return read.statusAt <= at;
    const ended = read.ended(at);
    return ended === null || read.quoteAt <= ended;
  });
  return [...open, ...unseen].reduce((n, { duffs }) => n + duffs, 0);
}
