import type { Tree } from "../core";

/** A coin's own state, wherever the coin is listed. */
export const coins = {
  /** A coin kept out of the spendable balance and of spending while the payment that sent it, or
   * one it was built on, may never confirm. Shown on the coin's row and in that payment's details. */
  pendingUnproven:
    "DashPay Desktop can't yet tell whether the payment that sent this coin will confirm, so the coin isn't counted in your spendable balance or offered for spending until it does.",
  /** A coin restored by a chain reorganization while a verified InstantSend spend may still take it (#1171). */
  restoredForkInput:
    "Held after a chain reorganization while an earlier spend may still settle. Restart DashPay Desktop or wait for the spend to settle.",
} as const satisfies Tree;
