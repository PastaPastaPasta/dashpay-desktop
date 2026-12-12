// Whether a payment to the wallet can still be taken back: until it is InstantSend-locked, ChainLocked or in a
// block, the payer can double-spend it. Receive's check mark and the "Received" toast wait for that; before,
// the payment is only seen.

import { useQueries } from "@tanstack/react-query";
import type { TxStatusInfo } from "../api/generated/types";
import { keys, useBackend } from "../api/queries";

export const isSettled = (status: Pick<TxStatusInfo, "instantLocked" | "chainLocked" | "confirmations">): boolean =>
  status.instantLocked || status.chainLocked || status.confirmations > 0;

/** Which of `txids` are settled, read from each transaction's details (read again with every history or
 * balance change). One not read yet counts as not settled. */
export function useSettled(walletId: string, txids: readonly string[]): ReadonlySet<string> {
  const b = useBackend();
  const unique = [...new Set(txids)];
  const details = useQueries({
    queries: unique.map((txid) => ({ queryKey: keys.txDetail(walletId, txid), queryFn: () => b.txDetail(walletId, txid) })),
  });
  return new Set(unique.filter((_, i) => { const d = details[i].data; return d !== undefined && isSettled(d.status); }));
}
