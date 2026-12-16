// Pay ▸ a two-step payment from the Shielded or Platform balance to a Dash address (see
// sendMatrix.ts): step 1 moves the funds to the user's own Dash wallet, step 2 pays the recipient
// from there as an ordinary Dash payment. The engine keeps the route's record (dw-engine
// `send::route`): it outlives the app, pays the recipient at most once, and never before step 1's
// funds can be spent. This module is the renderer's side: the grants each step asks for, the calls,
// and what a payment's sheet says of it in each state.

import { TipChanged, type TipRecipient } from "../../dashpay/tips";
import type { Backend } from "../../api/backend";
import { isAppError } from "../../api/backend";
import type { AuthGrant, ShieldOutcome, SendRouteQuote, SendRouteSource, SendRouteView } from "../../api/generated/types";
import { t } from "../../i18n";
import type { Chain, Unit } from "../../format/amount";
import { failureText, Model } from "../../onboarding/model";
import { moveErrorText } from "../../platform/move";
import { shieldedErrorText } from "../../shielded/flow";
import { GrantModel, PAYMENT_PROMPT } from "../../tools/grant";
import { takenDuffs } from "../../components/ReviewSummary";
import { sendErrorText } from "./model";

export type SendRouteApi = Pick<Backend, "authorizeSet" | "shieldPayment" | "sendRouteStart" | "sendRouteFinish" | "sendRouteCancel" | "sendRouteDismiss" | "authorize" | "revokeGrant" | "lockStatus" | "paymentAuthentication" | "unlock" | "unlockMixingOnly">;

/** The least a step-2 grant leaves for its fee: the route's quoted fee is for a payment of a few
 * coins, and the Dash wallet may sign more. */
const FINISH_FEE_ROOM = 10_000;

/** The `spend` cap of step 2: the amount and room for its network fee. */
export const finishCap = (v: Pick<SendRouteView, "amountDuffs" | "step2FeeDuffs">): number => v.amountDuffs + Math.max(v.step2FeeDuffs * 10, FINISH_FEE_ROOM);

export type PaymentQuote = SendRouteQuote | {
  source: "core";
  paymentPlan: string;
  recipient: string;
  amountDuffs: number;
  totalDuffs: number;
  grant: SendRouteQuote["grant"];
};

/** What the payment takes in all, in duffs: a route's step 1 rounds up to the duff (never below what its grant
 * binds), and reads the source's balance shown when it takes all of it (`balance`, credits). */
export const paymentTotal = (quote: PaymentQuote, balance?: bigint) => quote.source === "core" ? quote.totalDuffs : Number(takenDuffs(BigInt(quote.step1Credits), balance));

/** A route still to finish or cancel. */
export const routeOpen = (v: SendRouteView): boolean => v.state.kind === "moving" || v.state.kind === "ready";

/** The source's name as Pay's From says it. */
const sourceName = (s: SendRouteSource) => (s === "shielded" ? t("pay.contact.from.shielded") : t("pay.contact.from.platform"));

/** How a refusal's amounts read: credits for step 1's move, duffs for step 2's payment. */
export interface RouteErrorFormat {
  credits: (credits: string) => string;
  duffs: (duffs: number) => string;
  chain: Chain;
  unit: Unit;
}

/** Step 2's refusals that mean the Dash wallet lacks the funds: those step 1 moved were spent or
 * arrived short, and nothing else covers the payment. */
const SHORT = ["send.amount_exceeds_balance", "send.amount_with_fee_exceeds_balance", "send.insufficient_mixed_funds"];

/** A refusal of a route call, as the payment's sheet says it. `call`: the call refused. Step 1's are the
 * move's own words; the others (Finish, Cancel, Dismiss) are the Send screen's, never a bare code. */
export function routeErrorText(e: unknown, call: Busy, f: RouteErrorFormat, source?: PaymentQuote["source"] | null): string {
  if (e instanceof TipChanged) return t("dashpay.tips.changed");
  if (isAppError(e) && e.code === "send.route_refused") {
    const reason = e.data?.kind === "reason" ? e.data.reason : "";
    switch (reason) {
      case "open":
        return t("pay.route.refused.open");
      case "changed":
        return t("pay.route.refused.changed");
      case "moving":
        return t("pay.route.card.moving");
      case "sent":
        return t("pay.route.card.sent");
      case "cancelled":
        return t("pay.route.refused.cancelled");
      case "notMoved":
        return t("pay.route.card.notMoved");
      default:
        return t("pay.route.refused.retry");
    }
  }
  if (call === "start") {
    if (!isAppError(e)) return failureText(e);
    if (e.code.startsWith("shielded.")) return shieldedErrorText(e, f.credits, f.duffs, source === "core" ? "add" : "out");
    return (e.code.startsWith("send.") ? sendErrorText(e, f.chain, f.unit)?.text : null) ?? moveErrorText(e, f.credits);
  }
  if (isAppError(e) && SHORT.includes(e.code)) return t("pay.route.refused.short");
  if (isAppError(e) && e.code === "vault.credential_required") return t("pay.route.refused.passphrase");
  return sendErrorText(e, f.chain, f.unit)?.text ?? t("pay.route.refused.failed");
}

/** What a route's sheet says of its state, claiming of step 1 and of the funds only what the engine
 * saw (`step1Known`, `arrivedDuffs`). An armed ready route waits for the next unlock on an `encrypted`
 * wallet (a fresh signing window), for the network otherwise. */
export function routeText(v: SendRouteView, amount: (duffs: number) => string, encrypted = true): string {
  const source = sourceName(v.source);
  switch (v.state.kind) {
    case "moving":
      return v.auto.kind === "armed" ? t("pay.route.card.movingAuto") : t("pay.route.card.moving");
    case "ready":
      // Ready stays ready once the funds arrived: they may have been spent since, or arrived short.
      // Below the amount itself, step 2 needs other coins for more than its fee.
      if (v.arrivedDuffs < v.amountDuffs) return t("pay.route.card.readyShort", { amount: amount(v.amountDuffs) });
      if (v.auto.kind === "awaitingPassphrase") return t("pay.route.card.awaitingPassphrase", { resume: t("pay.route.card.finish") });
      if (v.auto.kind !== "armed") return t("pay.route.card.ready");
      return encrypted ? t("pay.route.card.readyAuto") : t("pay.route.card.readyAutoOpen");
    case "sent":
      return t("pay.route.card.sent");
    case "notMoved":
      if (v.arrivedDuffs > 0) return t("pay.route.card.notMovedArrived");
      return v.step1Known ? t("pay.route.card.notMoved") : t("pay.route.card.notMovedUnknown", { source });
    case "cancelled":
      if (!v.step1Known) return v.state.moved ? t("pay.route.card.cancelledUnknown") : t("pay.route.card.cancelledNoRecord", { source });
      return v.state.moved ? t("pay.route.card.cancelledMoved") : t("pay.route.card.cancelledNotMoved");
  }
}

/** Why step 2 did not run on its own, as Finish's refusal reads; `null` unless it was refused
 * while the route is still open (Finish is offered). */
export function autoRefusalText(v: SendRouteView, f: RouteErrorFormat): string | null {
  if (v.auto.kind !== "refused" || !routeOpen(v)) return null;
  return t("pay.route.card.autoRefused", { reason: routeErrorText(v.auto.error, "finish", f) });
}

/** Refusals a bound step-2 send can end in: it may have gone out (`unknown`), or the network
 * rejected it (`refused`). Shared by `routeAttention` and `routeProgress` so an uncertain or
 * rejected bound send is never reported as confirmed sent. */
const AFTER_BIND_UNKNOWN = ["send.broadcast_unknown", "send.held_until_restart"];
const AFTER_BIND_REJECTED = ["send.broadcast_rejected"];

/** For a route whose step-2 send was bound (`state.kind === "sent"`), whether a refusal of that
 * send makes the outcome uncertain (`unknown`) or rejected (`refused`); `null` when it went out. */
export function sentRouteAttention(v: SendRouteView, refused: string | null): "unknown" | "refused" | null {
  if (v.state.kind !== "sent") return null;
  const codes = [refused, v.auto.kind === "refused" ? v.auto.error.code : null];
  if (codes.some((c) => c !== null && AFTER_BIND_UNKNOWN.includes(c))) return "unknown";
  return codes.some((c) => c !== null && AFTER_BIND_REJECTED.includes(c)) ? "refused" : null;
}

/** What the sheet that started a payment shows of it: on its way with nothing asked of the user,
 * paid, or stopped with the words its card says. A stopped payment waits for the user (`resume`:
 * Resume sends it now), ended unpaid (`ended`), or has an uncertain broadcast (`unknown`). */
export type RouteProgress =
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "stopped"; text: string; resume: boolean; ended: boolean; refused?: boolean; unknown?: boolean };

/** Whether Resume is offered: the funds are ready and nothing sends them on its own (including when
 * funds arrived short, which automatic step 2 never spends other coins to cover). */
export const routeResumable = (v: SendRouteView): boolean => v.state.kind === "ready" && (v.auto.kind !== "armed" || v.arrivedDuffs < v.amountDuffs);

export function routeProgress(v: SendRouteView, f: RouteErrorFormat, finishError?: unknown): RouteProgress {
  if (v.state.kind === "sent") {
    const finishCode = finishError !== undefined && isAppError(finishError) ? finishError.code : null;
    const attention = sentRouteAttention(v, finishCode);
    if (attention === null) return { kind: "sent" };
    const matchedFinish = finishCode !== null && (attention === "unknown" ? AFTER_BIND_UNKNOWN : AFTER_BIND_REJECTED).includes(finishCode);
    const cause = matchedFinish ? finishError : v.auto.kind === "refused" ? v.auto.error : finishError;
    const text = cause !== undefined ? routeErrorText(cause, "finish", f) : t("pay.route.unknown");
    return attention === "unknown"
      ? { kind: "stopped", text, resume: false, ended: false, unknown: true }
      : { kind: "stopped", text, resume: false, ended: true, refused: true };
  }
  const stopped = (text: string, refused = false): RouteProgress => ({ kind: "stopped", text, resume: routeResumable(v), ended: !routeOpen(v), ...(refused ? { refused: true } : {}) });
  const refused = autoRefusalText(v, f);
  if (refused !== null) return stopped(refused, true);
  // Armed, and step 2 pays from what step 1 moved: nothing is asked of the user.
  const short = v.state.kind === "ready" && v.arrivedDuffs < v.amountDuffs;
  if (routeOpen(v) && v.auto.kind === "armed" && !short) return { kind: "sending" };
  return stopped(routeText(v, f.duffs));
}

export type Busy = "start" | "finish" | "cancel" | "dismiss";

/** A wallet's two-step payments: one call at a time, each under the grant it needs. */
export class SendRouteFlow extends Model {
  busy: Busy | null = null;
  /** The route the last call was for, which call it was, and its refusal; `null` when it ended well. */
  error: { id: string | null; call: Busy; error: unknown } | null = null;
  /** The route the sheet that started it is showing: its card stays out of the way meanwhile. */
  watched: string | null = null;
  /** Start has its authorization and is sending. */
  sending = false;
  /** A paid route its sheet let go of while another call still ran: forgotten once that call ends,
   * and kept out of the card until then. */
  forgetting: string | null = null;
  #forget: { view: SendRouteView; after: () => void } | null = null;
  readonly grants: GrantModel;

  constructor(
    private readonly api: SendRouteApi,
    readonly walletId: string,
  ) {
    super();
    this.grants = new GrantModel(api);
    this.grants.prompt = PAYMENT_PROMPT;
    this.grants.subscribe(() => this.changed());
  }

  private async run<T>(busy: Busy, id: string | null, call: () => Promise<T>): Promise<T | null> {
    if (this.busy !== null) return null;
    this.busy = busy;
    this.error = null;
    this.changed();
    try {
      return await call();
    } catch (e) {
      this.error = { id, call: busy, error: e };
      return null;
    } finally {
      this.busy = null;
      this.changed();
      const later = this.#forget;
      this.#forget = null;
      if (later) void this.#forgetNow(later.view, later.after);
    }
  }

  async #forgetNow(v: SendRouteView, after: () => void) {
    await this.dismiss(v);
    this.forgetting = null;
    this.changed();
    after();
  }

  /** Forgets the paid route `v` (Dismiss) as soon as no call runs: at once, or when the running one
   * ends. Start may still be settling its own records after the recipient was paid. `after` runs
   * once it was tried; a refusal is kept for the route's card. One at a time: no payment can start
   * while a call runs, so no second one is asked for before the first was tried. */
  forgetWhenIdle(v: SendRouteView, after: () => void): void {
    this.forgetting = v.id;
    this.changed();
    if (this.busy === null) void this.#forgetNow(v, after);
    else this.#forget = { view: v, after };
  }

  start(quote: PaymentQuote, confirmUnrecorded = false, tip?: TipRecipient) {
    return this.run("start", null, async () => {
      if (tip) throw new TipChanged();
      const move = { kind: "platformOp" as const, ...quote.grant };
      const purpose = quote.source === "core" ? { kind: "shieldPayment" as const, maxDuffs: quote.totalDuffs, plan: quote.paymentPlan } : { ...move, spendDuffs: quote.amountDuffs + quote.step2FeeDuffs };
      let submitted = false;
      try {
        const got = await this.grants.withGrant<SendRouteView | ShieldOutcome>(purpose, this.walletId, async (grant) => {
          this.sending = true;
          this.changed();
          if (quote.source === "core") {
            submitted = true;
            return this.api.shieldPayment(this.walletId, quote.recipient, quote.amountDuffs, grant.id);
          }
          if (!grant.spendGrant) throw new Error("missing payment authorization");
          submitted = true;
          return this.api.sendRouteStart(this.walletId, quote.source, quote.recipient.trim(), quote.amountDuffs, quote.step1Credits, grant.spendGrant.id, grant.id, quote.source === "shielded" && confirmUnrecorded);
        });
        return got?.value ?? null;
      } catch (error) {
        if (submitted && (!isAppError(error) || ["internal", "storage", "platform.broadcast_unknown", "platform.will_be_sent"].includes(error.code))) return "unknown" as const;
        throw error;
      } finally {
        this.sending = false;
      }
    });
  }

  /** Step 2 of a ready route under a `spend` grant of its amount and fee room. */
  finish(v: SendRouteView): Promise<SendRouteView | null> {
    return this.run("finish", v.id, async () => {
      const got = await this.grants.withGrant({ kind: "spend", maxDuffs: finishCap(v) }, this.walletId, (g: AuthGrant) => this.api.sendRouteFinish(this.walletId, v.id, g.id));
      return got?.value ?? null;
    });
  }

  cancel(v: SendRouteView): Promise<SendRouteView | null> {
    return this.run("cancel", v.id, () => this.api.sendRouteCancel(this.walletId, v.id));
  }

  dismiss(v: SendRouteView): Promise<null> {
    return this.run("dismiss", v.id, () => this.api.sendRouteDismiss(this.walletId, v.id));
  }

  /** The route whose sheet is open (Home, Activity, Pay), `null` for none. */
  shown: string | null = null;

  show(id: string | null) {
    this.shown = id;
    this.changed();
  }

  /** The sheet shows route `id` on its way, or (`null`) let go of it. */
  watch(id: string | null) {
    if (this.watched === id) return;
    this.watched = id;
    this.changed();
  }

  /** Drops a shown refusal. */
  clearError() {
    if (this.error === null) return;
    this.error = null;
    this.changed();
  }
}

const flows = new Map<string, SendRouteFlow>();

/** The wallet's route flow, kept while the app runs (a call's result outlives Pay). */
export function sendRouteFor(api: SendRouteApi, walletId: string): SendRouteFlow {
  let f = flows.get(walletId);
  if (!f) {
    f = new SendRouteFlow(api, walletId);
    flows.set(walletId, f);
  }
  return f;
}

/** Tests: forget every flow (a fresh app). */
export function resetSendRoutes() {
  flows.clear();
}
