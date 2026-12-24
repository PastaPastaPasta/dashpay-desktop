import { useEffect, useReducer, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { keys, useBackend, useShieldedStatus, useSyncRead } from "../api/queries";
import { shieldedReadinessKey, type ReadinessRead } from "../dashpay/queries";
import { useModel } from "../onboarding/model";
import { fundFor } from "../platform/fund";
import { arrivingShields, onShieldMoves, shieldMoves } from "../shielded/arrivals";
import { shieldedFor } from "../shielded/flow";
import { paysOther, pendingFinisherFor } from "./pendingFinish";

/** The wallet's Dash on its way into Shielded that its Shielded balance lacks (duffs), `null` when there
 * is none. `identityOnly`: for the quote of an identity without a username, read on its own. */
export function useShieldArriving(walletId: string, identityOnly = false): number | null {
  const b = useBackend();
  const client = useQueryClient();
  const finisher = useModel(pendingFinisherFor(walletId, { shielded: shieldedFor(b, walletId), platform: fundFor(b, walletId) }));
  const moves = useSyncExternalStore(onShieldMoves, () => shieldMoves(walletId));
  // A read that failed keeps the list it had.
  const listed = useShieldedStatus(walletId).data?.pendingShields ?? [];
  const open = listed.filter((s) => !paysOther(s)).map((s) => ({ txid: s.txid, duffs: s.duffs, ...finisher.shieldWaits(s) }));
  // The sync read is known a moment before the balance it came with is shown.
  const takenAt = useSyncRead(`status:${walletId}`)?.takenAt ?? 0;
  const statusAt = (client.getQueryState(keys.shieldedStatus(walletId))?.dataUpdatedAt ?? 0) >= takenAt ? takenAt : 0;
  const quoteAt = client.getQueryData<ReadinessRead>(shieldedReadinessKey(walletId, identityOnly))?.takenAt ?? 0;
  const { duffs, until } = arrivingShields(moves, open, { now: Date.now(), statusAt, quoteAt });
  const [, wake] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const id = setTimeout(wake, Math.max(0, until - Date.now()) + 1);
    return () => clearTimeout(id);
  }, [until]);
  return duffs;
}
