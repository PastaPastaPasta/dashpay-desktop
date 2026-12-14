import { useEffect } from "react";
import { useBackend, useLockStatus } from "../../api/queries";
import { useUi } from "../../app/ui";

/** The wallets (`network:wallet`) whose CTX orders were read once this run. */
const read = new Set<string>();

/** Once a run, after unlock: reads the wallet's CTX orders when CTX is on and signed in, so a CTX
 * `Payment` that is due goes again (dw-app posts the due ones on the order list's read). */
export function useCtxPaymentRetry(walletId: string | undefined, networkDir: string) {
  const b = useBackend();
  const enabled = useUi((s) => s.prefs.ctxGiftCardsNetworks.includes(networkDir));
  const state = useLockStatus().data?.state;
  const open = state === "unlocked" || state === "unencrypted";
  useEffect(() => {
    if (!walletId || !enabled || !open) return;
    const key = `${networkDir}:${walletId}`;
    if (read.has(key)) return;
    read.add(key);
    void b
      .ctxGiftCardAccount(walletId)
      .then((account) => (account.kind === "signedIn" ? b.ctxGiftCardOrders(walletId) : undefined))
      .catch(() => undefined);
  }, [b, walletId, networkDir, enabled, open]);
}
