// The wallet's Shield locks, read once for Home, every Activity view and the details sheet, so a Shielded add no
// link names pairs with one lock everywhere (`activityList`, `detailArrived`).

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ShieldedActivity, TxRow } from "../api/generated/types";
import { keys, useBackend, useShieldedHistory, useShieldedStatus } from "../api/queries";
import { withShieldedLegs } from "./sourceRows";

/** The engine's largest page: the wallet's newest asset locks, in one read. */
const LOCKS_READ = 500;

const NONE: readonly TxRow[] = [];

/** Whether a confirmed Shielded add names no Core lock: only then can two locks compete for one add, and only then
 * is every lock read (`history_page` builds every record of the wallet in the engine). */
export function unlinkedAdds(shielded: readonly ShieldedActivity[] | null | undefined): boolean {
  return !!shielded?.some((a) => a.kind === "shieldFromCore" && a.status === "confirmed" && !a.coreTxid);
}

/** The wallet's asset locks, named as History names them (a rescan's Shield included); none while no add is unlinked. */
export function useShieldLocks(walletId: string, enabled = true): readonly TxRow[] {
  const b = useBackend();
  const shielded = useShieldedHistory(walletId, enabled);
  const needed = enabled && unlinkedAdds(shielded.data);
  const status = useShieldedStatus(walletId, false, needed);
  const locks = useQuery({
    queryKey: keys.shieldLocks(walletId),
    queryFn: () => b.historyPage(walletId, { sort: "newestFirst", cursor: null, limit: LOCKS_READ, categories: [], types: ["assetLock"], text: null }),
    enabled: needed,
    retry: false,
  });
  return useMemo(() => (needed && locks.data ? withShieldedLegs(locks.data.rows, shielded.data, status.data?.pendingShields) : NONE), [needed, locks.data, shielded.data, status.data]);
}
