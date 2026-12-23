// What a swap's deposit can spend: the Dash wallet, and the Shielded balance beyond it, which the
// confirm sheet moves to the Dash wallet first (giftCards/funding.ts).

import { comingCovers, useShieldedReach } from "../screens/giftCards/funding";

export interface SwapFunds {
  /** The Dash wallet's and Shielded's together, in duffs; `undefined` while the Dash wallet is unread. */
  available: number | undefined;
  /** Shielded adds to the Dash wallet here. */
  shielded: boolean;
  /** Whether a deposit of `duffs` is more than both hold. Never while Shielded is still being read, or while
   * Dash on its way from Shielded covers it. */
  short(duffs: number): boolean;
}

/** `own`: what the Dash wallet can put into the deposit. `wanted`: a swap is being entered. */
export function useSwapFunds(walletId: string, own: number | undefined, wanted: boolean): SwapFunds {
  const reach = useShieldedReach(walletId, wanted);
  return swapFunds(own, reach, (duffs) => comingCovers(walletId, { needed: BigInt(duffs), available: BigInt(own ?? 0), quoted: false }));
}

/** `reach` as `useShieldedReach` reads it: `undefined` while unread, `null` where Shielded can't pay. */
export function swapFunds(own: number | undefined, reach: number | null | undefined, coming: (duffs: number) => boolean): SwapFunds {
  const available = own === undefined ? undefined : own + (reach ?? 0);
  return {
    available,
    shielded: available !== undefined && (reach ?? 0) > 0,
    short: (duffs) => available !== undefined && duffs > available && reach !== undefined && !coming(duffs),
  };
}
