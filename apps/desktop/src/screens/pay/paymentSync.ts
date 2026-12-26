// A payment that waits for Dash on its way to the Dash wallet (moved for it, or by an earlier payment) needs the
// sync, and a wallet that is not being scanned again: the engine refuses its move otherwise. This says so before
// anything is approved.

import type { Backend } from "../../api/backend";
import { isAppError } from "../../api/backend";
import type { PaymentSyncName } from "../../api/generated/types";
import { RESCAN_TEXT } from "../../app/rescan";
import { RESCAN_HOLD_TEXT } from "../../app/rescanHold";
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
    case "rescanning":
      return t("errors.stillSyncing");
    case "rescanInterrupted":
      return RESCAN_TEXT.interrupted;
    case "rescanFirst":
      return RESCAN_HOLD_TEXT.text;
  }
}

const WAITS: Record<Exclude<PaymentSyncName, "ready">, true> = { starting: true, checking: true, stopped: true, rescanning: true, rescanInterrupted: true, rescanFirst: true };

/** The engine's refusal of a payment's move (`platform.sync_not_ready`) in words; `null` for another error. */
export function syncRefusalText(e: unknown): string | null {
  if (!isAppError(e) || e.code !== "platform.sync_not_ready") return null;
  const reason = e.data?.kind === "reason" ? e.data.reason : "";
  return paymentSyncText(Object.hasOwn(WAITS, reason) ? (reason as keyof typeof WAITS) : "starting");
}

/** Whether the sync is off for good while a payment waits for its Dash: nothing brings that Dash into view now. An
 * unread state is no answer. */
export const syncStopped = async (api: Pick<Backend, "paymentSync">, walletId: string): Promise<boolean> => (await api.paymentSync?.(walletId).catch(() => null)) === "stopped";
