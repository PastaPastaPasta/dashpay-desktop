// A payment that waits for Dash on its way to the Dash wallet (moved for it, or by an earlier payment) needs the
// sync: the engine refuses its move while the sync is not running. This says so before anything is approved.

import type { Backend } from "../../api/backend";
import { isAppError } from "../../api/backend";
import type { PaymentSyncName } from "../../api/generated/types";
import { t } from "../../i18n";

/** `said` of a sync that stopped, then how to get it going again. */
export const withRestart = (said: string): string => `${said} ${t("pay.sync.restart")}`;

/** The sync stopped while a payment waited for its Dash, before the payment itself was sent. `unknown`: it is not known
 * whether that Dash was moved. `card`: a gift card's checkout, which has no choice of balance. */
export const stoppedAfterMove = (unknown: boolean, card = false): string =>
  withRestart(card ? t(unknown ? "giftCards.funding.stoppedUnknown" : "giftCards.funding.stopped") : t(unknown ? "pay.sync.movedUnknown" : "pay.sync.moved"));

/** Why a payment that waits for Dash can't be sent yet, `null` when it can. `late`: it starts for a while already. */
export function paymentSyncText(state: PaymentSyncName, late = false): string | null {
  switch (state) {
    case "ready":
      return null;
    case "starting":
      return late ? t("pay.sync.late") : t("pay.sync.starting");
    case "checking":
      return t("pay.sync.checking");
    case "stopped":
      return withRestart(t("pay.sync.stopped"));
  }
}

/** The engine's refusal of a payment's move (`platform.sync_not_ready`) in words; `null` for another error. */
export function syncRefusalText(e: unknown): string | null {
  if (!isAppError(e) || e.code !== "platform.sync_not_ready") return null;
  const reason = e.data?.kind === "reason" ? e.data.reason : "";
  return paymentSyncText(reason === "stopped" || reason === "checking" ? reason : "starting");
}

/** Whether the sync is off for good while a payment waits for its Dash: nothing brings that Dash into view now. An
 * unread state is no answer. */
export const syncStopped = async (api: Pick<Backend, "paymentSync">): Promise<boolean> => (await api.paymentSync?.().catch(() => null)) === "stopped";
