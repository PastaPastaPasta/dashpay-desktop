import { hasCode, type Backend } from "../../api/backend";
import { refusedWhileLocked, subscribeWalletGate, walletGateClosed } from "../../api/lockGate";
import { ui } from "../../app/ui";
import { t } from "../../i18n";
import { psbtErrorText, SESSION_BROADCASTS } from "../../tools/psbt";
import { psbtKeepsOutputs, unsignedKeepsPromise, type Confirmed, type Outcome, type Sending } from "./model";

export type TrezorStage = "preparing" | "signing" | "checking";

export function watchPayment(account: string) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const { walletId, payLinks } = ui.get();
  const check = () => {
    const now = ui.get();
    if (walletGateClosed() || now.route !== "pay" || now.walletId !== walletId || (walletId !== null && account !== walletId) || now.payLinks !== payLinks) cancel();
  };
  const stopUi = ui.subscribe(check);
  const stopLock = subscribeWalletGate(check);
  window.addEventListener("pagehide", cancel);
  check();
  return {
    cancel,
    signal: controller.signal,
    dispose() {
      stopUi();
      stopLock();
      window.removeEventListener("pagehide", cancel);
    },
  };
}

interface Payment {
  api: Pick<Backend, "analyzePsbt" | "trezorSignPsbt" | "broadcastPsbt" | "revokeGrant">;
  walletId: string;
  grantId: string;
  confirmed: Confirmed;
  create: () => Promise<{ draft: number; psbt: string }>;
  signal: AbortSignal;
  stage: (s: TrezorStage) => void;
  broadcasting: (sent: Sending) => void;
}

/** A string keeps the review open for a fresh attempt. After handoff only a network outcome is possible. */
export async function sendOnTrezor({ api, walletId, grantId, confirmed, create, signal, stage, broadcasting }: Payment): Promise<Outcome | string> {
  let draft: number;
  let signed: string;
  let tx: string;
  let finalized: string;
  try {
    signal.throwIfAborted();
    const payment = await create();
    draft = payment.draft;
    const { psbt } = payment;
    signal.throwIfAborted();
    const before = await api.analyzePsbt(walletId, psbt);
    signal.throwIfAborted();
    tx = before.unsignedTxid;
    if (!unsignedKeepsPromise(confirmed, before) || before.total === null || before.total > confirmed.total) return t("pay.error.changed");
    if (before.signability !== "trezor" || before.status !== "needsSignatures") return t("pay.confirm.trezor.unsupported");
    if (SESSION_BROADCASTS.get(tx)) return t("pay.confirm.trezor.earlier");
    stage("signing");
    signed = await api.trezorSignPsbt(walletId, psbt, grantId, signal);
    signal.throwIfAborted();
    stage("checking");
    const after = await api.analyzePsbt(walletId, signed);
    signal.throwIfAborted();
    if (after.unsignedTxid !== tx || after.total !== before.total || !psbtKeepsOutputs(confirmed, after)) return t("pay.error.changed");
    if (after.status !== "complete" || after.unsignedInputs !== 0 || !after.finalizedTxid) return t("pay.confirm.trezor.incomplete");
    finalized = after.finalizedTxid;
    if (SESSION_BROADCASTS.get(tx)) return t("pay.confirm.trezor.earlier");
  } catch (e) {
    return signal.aborted ? t("onboarding.hardware.errors.cancelled") : psbtErrorText(e);
  } finally {
    void api.revokeGrant(grantId).catch(() => null);
  }

  const sent = { amount: confirmed.estimate.totalSent, fee: confirmed.estimate.fee };
  SESSION_BROADCASTS.set(tx, { kind: "pending" });
  broadcasting(sent);
  try {
    const txid = await api.broadcastPsbt(signed, draft);
    if (txid === finalized) {
      SESSION_BROADCASTS.set(tx, { kind: "sent", txid });
      return { kind: "sent", ...sent, txid };
    }
  } catch (e) {
    if (refusedWhileLocked(e) || hasCode(e, "send.cancelled") || hasCode(e, "app.unknown_handle") ||
        hasCode(e, "psbt.no_peers") || hasCode(e, "psbt.broadcast_rejected") ||
        hasCode(e, "psbt.not_complete") || hasCode(e, "send.held_until_restart")) {
      SESSION_BROADCASTS.set(tx, null);
      return { kind: "failed", text: psbtErrorText(e) };
    }
  }
  SESSION_BROADCASTS.set(tx, { kind: "unknown" });
  return { kind: "unknown", ...sent, txid: finalized, retry: false, text: t("pay.confirm.trezor.unknown") };
}
