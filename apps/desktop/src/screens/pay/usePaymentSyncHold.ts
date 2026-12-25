import { useEffect, useState } from "react";
import { usePaymentSync } from "../../api/queries";
import { paymentSyncText } from "./paymentSync";

/** How long a start may take before the review says that it takes longer than usual. */
export const STARTING_LIMIT_MS = 60_000;

/** What a review says while a payment of `walletId` that waits for Dash (`waits`) can't be sent yet, `null` when it can. Nothing is
 * approved or moved meanwhile, and the review closes as ever. */
export function usePaymentSyncHold(walletId: string, waits: boolean): string | null {
  const state = usePaymentSync(walletId, waits).data;
  const starting = waits && state === "starting";
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!starting) return;
    const timer = setTimeout(() => setLate(true), STARTING_LIMIT_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [starting]);
  return waits && state ? paymentSyncText(state, late) : null;
}
