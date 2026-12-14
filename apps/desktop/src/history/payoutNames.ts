// The names of the wallet's own payouts (`payoutNames`), read once for Home, every Activity view and the details
// sheet, so one row carries one name everywhere.

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TxPurpose } from "../api/generated/types";
import { keys, useBackend, usePlatformActivity, useShieldedHistory } from "../api/queries";
import { payoutNames, type DetailRead } from "./sourceRows";

/** The engine's largest page: every Core unlock that pays the wallet, in one read. More than this names nothing. */
const UNLOCKS_READ = 500;

const NONE: ReadonlyMap<string, TxPurpose> = new Map();

/** Each own payout's name by txid; `isPending` until every read it needs has answered (an error is an answer:
 * nothing is named). */
export function usePayoutNames(walletId: string, enabled = true): DetailRead<ReadonlyMap<string, TxPurpose>> {
  const b = useBackend();
  const unlocks = useQuery({
    queryKey: keys.payoutUnlocks(walletId),
    queryFn: () => b.historyPage(walletId, { sort: "newestFirst", cursor: null, limit: UNLOCKS_READ, categories: [], types: ["platformTransfer"], text: null }),
    enabled,
    retry: false,
  });
  const platform = usePlatformActivity(walletId, enabled);
  const shielded = useShieldedHistory(walletId, enabled);
  const data = useMemo(() => {
    if (!unlocks.data || !platform.data) return NONE;
    return payoutNames(unlocks.data.rows, unlocks.data.nextCursor === null, platform.data, shielded.data ?? []);
  }, [unlocks.data, platform.data, shielded.data]);
  return { data, isPending: enabled && (unlocks.isPending || platform.isPending || shielded.isPending) };
}
