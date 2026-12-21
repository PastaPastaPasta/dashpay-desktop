// Whether a wallet has asked for CoinJoin (history/activityTypes.ts `hasMixed`): a phone offers CoinJoin's
// starting points only to such a wallet. Drawn from what the phone holds: a mark kept once a status read
// showed CoinJoin, and the wallet's CoinJoin status, the one read Home and every CoinJoin screen share.

import { useEffect } from "react";
import type { CoinJoinStatus } from "../api/generated/types";
import { useCoinJoinStatus } from "../coinjoin/queries";
import { hasMixed } from "../history/activityTypes";

const PREFIX = "dashpay.coinjoin.asked:";

function marked(walletId: string): boolean {
  try {
    return localStorage.getItem(`${PREFIX}${walletId}`) === "1";
  } catch {
    return false;
  }
}

/** Keeps the mark once a status read shows CoinJoin; it stays, as the wallet's CoinJoin history does. */
export function rememberCoinJoinAsked(walletId: string, status: CoinJoinStatus | null | undefined): void {
  if (!hasMixed(status) || marked(walletId)) return;
  try {
    localStorage.setItem(`${PREFIX}${walletId}`, "1");
  } catch {
    // Restricted storage: the status read decides for this session.
  }
}

export function forgetCoinJoinAsked(walletId: string): void {
  try {
    localStorage.removeItem(`${PREFIX}${walletId}`);
  } catch {
    // Ignore restricted storage contexts.
  }
}

export function coinJoinAsked(walletId: string, status: CoinJoinStatus | null | undefined): boolean {
  return marked(walletId) || hasMixed(status);
}

/** The predicate for a wallet; a screen opened before Home reads the status itself. */
export function useCoinJoinAsked(walletId: string | null | undefined): boolean {
  const status = useCoinJoinStatus(walletId ?? "", !!walletId).data;
  useEffect(() => {
    if (walletId) rememberCoinJoinAsked(walletId, status);
  }, [walletId, status]);
  return !!walletId && coinJoinAsked(walletId, status);
}
