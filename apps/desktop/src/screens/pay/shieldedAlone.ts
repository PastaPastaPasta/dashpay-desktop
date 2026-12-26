// A swap's deposit or a merchant's payment request paid from the Shielded balance alone. All it takes moves
// from Shielded to one of the wallet's own Dash addresses, and the payment is signed with the coins that
// landed there and no other: nothing of the Dash wallet's is spent with them, or linked to them.

import type { Backend } from "../../api/backend";
import { hasCode } from "../../api/backend";
import type { AppError, OutPoint, TxEstimate, Utxo } from "../../api/generated/types";
import { creditsToDuffs } from "../../api/pending";
import { onWalletRemoved } from "../../api/walletRemoved";
import { t } from "../../i18n";
import { moveSpend, outsideShieldedSpend, ShieldedMoveStopped, shieldedSettled } from "../../shielded/flow";
import {
  ARRIVAL_LIMIT_MS, ARRIVAL_POLL_MS, FEE_ROOM, feeBeyondRoom, fundableAmount, fundedEstimate, isFinal, ON_THE_WAY_MS, paymentShortfall, refuseUnscanned, sizeLanding, spendsFrom,
  type FundedEstimate, type FundingApi, type FundingPlan, type FundingWords,
} from "../giftCards/funding";
import { movedNote, PayFundingRefused } from "./model";
import { stoppedAfterMove, syncStopped, withRestart } from "./paymentSync";
import type { DraftSpec } from "./useDraft";

/** Dash moved for a payment that has not spent it: the coins at `address`, `duffs` in all. The engine gives each
 * move an address it never gave before, so they are that move's alone. The next payment from Shielded spends them
 * instead of moving Dash again. Kept in memory. */
interface Aside {
  /** `null` where the move's answer was lost, until the engine's row of it is found: one not in `known`. */
  address: string | null;
  known: ReadonlySet<string>;
  /** What the move asked for, as its row says it. */
  credits: bigint;
  /** It is not known whether all of it was moved. */
  unknown: boolean;
  /** Why the payment failed, for the next one that finds the address still unknown. */
  lost: string;
  duffs: number;
  /** When Dash that never landed stops counting as on its way (ms). */
  until: number;
  /** The most its coins came to, in duffs: one gone since was spent, not still on its way. */
  landed: number;
  /** The payment that waits for this Dash, or is about to sign with it: no other one counts on it, unless a lock
   * cut that payment short. */
  holder: Holder | null;
}
interface Holder {
  cut(): boolean;
}
const busy = (a: Aside) => a.holder !== null && !a.holder.cut();
/** What a payment cut short is refused with before anything moved for it. */
export const CUT: AppError = { code: "send.cancelled", message: "The payment ended.", data: null };
const asides = new Map<string, Aside[]>();
const kept = (walletId: string): readonly Aside[] => asides.get(walletId) ?? [];
const drop = (walletId: string, aside: Aside) => void asides.set(walletId, kept(walletId).filter((a) => a !== aside));

/** The wallet was removed: one added again with its id scans its history anew. */
export const forgetAsides = (walletId: string) => void asides.delete(walletId);
onWalletRemoved(forgetAsides);

/** Tests: nothing was moved (a fresh app). */
export const resetAsides = () => asides.clear();

/** How many of the latest Shielded rows are read to find a move whose answer was lost. */
const RECENT = 50;

const ALL = { includeLocked: true, fullyMixedOnly: false, minConfirmations: null } as const;
const sum = (coins: readonly Utxo[]) => coins.reduce((n, c) => n + c.amount, 0);

/** What `aside`'s move brought so far: not a coin someone else sent there that could still go. */
const brought = (coins: readonly Utxo[], aside: Aside) => coins.filter((c) => c.address === aside.address && !c.receivedUnconfirmed);

type AloneApi = FundingApi & Pick<Backend, "shieldedHistory">;

/** The moves to the wallet's own Dash wallet the engine has kept, by id. */
const withdrawals = async (api: Pick<Backend, "shieldedHistory">, walletId: string) =>
  new Map(((await api.shieldedHistory(walletId, 0, RECENT)) ?? []).flatMap((a) => (a.kind === "withdrawal" && a.direction === "selfTransfer" && a.counterparty !== null ? [[a.id, { address: a.counterparty, credits: BigInt(a.credits) }] as const] : [])));

/** Finds the address of each idle move whose answer was lost: the one paid since with exactly what the move asked
 * for. Where none is, or two are, it stays unknown. */
async function nameLost(api: Pick<Backend, "shieldedHistory">, walletId: string, idle: readonly Aside[]) {
  if (!idle.some((a) => a.address === null)) return;
  const rows = await withdrawals(api, walletId).catch(() => null);
  for (const aside of idle) {
    if (aside.address !== null || !rows) continue;
    const taken = new Set(kept(walletId).map((a) => a.address));
    const since = new Map<string, bigint>();
    for (const [id, { address, credits }] of rows) if (!aside.known.has(id) && !taken.has(address)) since.set(address, (since.get(address) ?? 0n) + credits);
    const fits = [...since].filter(([, credits]) => credits === aside.credits);
    if (fits.length === 1) aside.address = fits[0][0];
  }
}

/** What a payment of `amount` to `outputs` recipients needs in all when it spends `coins` coins, `FEE_ROOM` aside. */
const needs = (amount: number, spec: DraftSpec) => (coins: number) => BigInt(amount + feeBeyondRoom(coins, 1 + spec.more.length));

/** Dash an earlier move left that no payment is using and that pays `need`, in duffs and coins; `null` for none.
 * Throws where that can't be known: unread, or a move whose answer was lost and may still bring it. */
async function leftFor(api: Pick<Backend, "utxos" | "shieldedHistory">, walletId: string, need: (coins: number) => bigint): Promise<{ aside: Aside; duffs: number; coins: number } | null> {
  const idle = kept(walletId).filter((a) => !busy(a));
  if (idle.length === 0) return null;
  await nameLost(api, walletId, idle);
  const all = await api.utxos(walletId, ALL);
  let lost: string | null = null;
  for (const aside of idle) {
    if (busy(aside)) continue;
    const there = brought(all, aside);
    aside.landed = Math.max(aside.landed, sum(there));
    const coming = Date.now() < aside.until;
    if (there.length === 0 && (aside.landed > 0 || !coming)) {
      drop(walletId, aside);
      continue;
    }
    if (aside.address === null) {
      lost = aside.lost;
      continue;
    }
    const mine = there.filter((c) => c.spendable);
    // A coin that is there and not usable is a payment's already, being signed or sent.
    const duffs = sum(mine) + (coming ? Math.max(0, aside.duffs - aside.landed) : 0);
    const coins = Math.max(1, mine.length);
    if (BigInt(duffs) >= need(coins) + BigInt(FEE_ROOM)) return { aside, duffs, coins };
  }
  if (lost !== null) throw new PayFundingRefused(lost, true);
  return null;
}

/** Whether Dash an earlier move left pays `duffs`: said without a read of the coins. */
export const asideCovers = (walletId: string, duffs: number): boolean =>
  kept(walletId).some((a) => !busy(a) && (a.landed > 0 || Date.now() < a.until) && a.duffs >= duffs + FEE_ROOM);

/** `spec` as Shielded pays it alone, as the review shows it; `null` where it can't. Throws where Dash an earlier
 * move left can't be read: a review that moved it again would be wrong; and where Dash would have to move and the
 * wallet's first scan is not done. */
export async function estimateAlone(api: AloneApi, walletId: string, spec: DraftSpec): Promise<FundedEstimate | null> {
  const amount = fundableAmount(spec);
  if (amount === null) return null;
  const need = needs(amount, spec);
  const short = (landing: number) => ({ needed: need(landing), available: 0n, quoted: true });
  const alone = (e: FundedEstimate): FundedEstimate => ({ ...e, fundedBy: { ...e.fundedBy!, alone: true } });
  const left = await leftFor(api, walletId, need);
  if (left) return alone(fundedEstimate(amount, short(left.coins), null, false, left.duffs));
  if (!spendsFrom(await api.shieldedStatus(walletId).catch(() => null))) return null;
  const move = await sizeLanding(api, walletId, (landing) => need(landing) + BigInt(FEE_ROOM));
  if (!move) return null;
  await refuseUnscanned(api, walletId);
  return alone(fundedEstimate(amount, short(move.quote.transitions), move, false));
}

/** Moves `plan`'s Dash and keeps it for the payment that asked: from before the move, so one a lock cut short leaves
 * word that Dash is on its way. */
async function moveAside(api: AloneApi, walletId: string, plan: FundingPlan, credits: string, grantId: string, holder: Holder, said: FundingWords, moved: string): Promise<Aside> {
  await refuseUnscanned(api, walletId);
  // Unread, nothing moves: a move whose answer is lost could not be found again.
  const known = new Set((await withdrawals(api, walletId)).keys());
  if (holder.cut()) throw CUT;
  const aside: Aside = { address: null, known, credits: BigInt(credits), unknown: true, lost: moved, duffs: plan.arrives, until: Infinity, landed: 0, holder };
  asides.set(walletId, [...kept(walletId), aside]);
  try {
    const outcome = await outsideShieldedSpend(walletId, () => api.shieldedMove(walletId, "core", credits, grantId, false, undefined, undefined, "payment"));
    aside.address = outcome.view.address;
    aside.unknown = moveSpend(outcome).state === "pending";
    aside.until = Date.now() + ON_THE_WAY_MS;
    return aside;
  } catch (e) {
    // Only what went, or may have, counts: a refused move brings nothing.
    const went = e instanceof ShieldedMoveStopped ? creditsToDuffs(e.moved) : hasCode(e, "platform.broadcast_unknown") ? plan.arrives : 0;
    if (went === 0) {
      drop(walletId, aside);
      throw e;
    }
    const lost = `${said(e)} ${moved}`;
    const unknown = !(e instanceof ShieldedMoveStopped);
    Object.assign(aside, { unknown, lost, duffs: went, until: Date.now() + ON_THE_WAY_MS });
    if (aside.holder === holder) aside.holder = null;
    await nameLost(api, walletId, [aside]);
    const off = await syncStopped(api, walletId);
    if (!off) throw new PayFundingRefused(lost, true);
    // A part went: the refusal says how much, and what is still in Shielded.
    throw new PayFundingRefused(unknown ? stoppedAfterMove(true, false, off) : withRestart(said(e), off), true);
  } finally {
    shieldedSettled();
  }
}

/** Runs `plan`'s move under `grantId`, or takes Dash an earlier one left, and waits for its coins until `until`
 * (ms): `spendOnly` holds the payment to them. The answer is its estimate then, what a move made here cost,
 * `release`, for when the payment is signed (its coins are the engine's to hold then) or given up, and `spent`, for
 * when it went out. `said`: a refusal in words; `moved`: where the Dash is once it
 * moved and the payment was not sent. `draft.cut`: a lock ended the payment, and its Dash is the next one's. */
export async function runAlone(
  api: AloneApi,
  walletId: string,
  draft: { spendOnly(coins: OutPoint[]): Promise<void>; estimate(spec: DraftSpec): Promise<TxEstimate>; cut?(): boolean },
  spec: DraftSpec,
  plan: FundingPlan,
  grantId: string | null,
  until: number,
  said: FundingWords,
  moved: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<{ estimate: TxEstimate; cost: number; release: () => void; spent: () => void }> {
  const amount = fundableAmount(spec) ?? 0;
  const refuse = (e: unknown): never => {
    throw e instanceof PayFundingRefused ? e : new PayFundingRefused(said(e));
  };
  const left = await leftFor(api, walletId, needs(amount, spec)).catch(refuse);
  // Another payment took it, or it went since the review.
  if (left ? busy(left.aside) : plan.credits === null || grantId === null) throw new PayFundingRefused(t("pay.error.changed"));
  const holder: Holder = { cut: () => draft.cut?.() ?? false };
  const aside = left?.aside ?? (await moveAside(api, walletId, plan, plan.credits!, grantId!, holder, said, moved).catch(refuse));
  // Once another payment took it, this one's end is none of its business.
  const release = () => {
    if (aside.holder === holder) aside.holder = null;
  };
  if (left) aside.holder = holder;
  const uncut = () => {
    if (holder.cut()) throw new PayFundingRefused(moved, true);
  };
  try {
    uncut();
    const anyOwn = await api.spendUnconfirmedChange().catch(() => false);
    const end = Math.min(until, Date.now() + ARRIVAL_LIMIT_MS);
    for (;;) {
      const all = await api.utxos(walletId, ALL).catch((e: unknown) => {
        if (hasCode(e, "vault.locked")) throw new PayFundingRefused(moved, true);
        return [];
      });
      uncut();
      const there = brought(all, aside);
      aside.landed = Math.max(aside.landed, sum(there));
      // With "Spend unconfirmed funds" off, the wallet spends no coin before it is final: coins named one by one skip the engine's own rule.
      const coins = there.filter((c) => c.spendable && (anyOwn || isFinal(c)));
      if (sum(coins) >= amount) {
        try {
          await draft.spendOnly(coins.map((c) => c.outpoint));
          const estimate = await draft.estimate(spec);
          uncut();
          return { estimate, cost: left ? 0 : plan.cost, release, spent: () => drop(walletId, aside) };
        } catch (e) {
          uncut();
          // Short of the fee: a later transition's coin is still to land.
          if (paymentShortfall(e, amount) === null) {
            const note = movedNote(e, moved);
            throw new PayFundingRefused(`${said(e, true)}${note}`, note !== "");
          }
        }
      }
      const off = await syncStopped(api, walletId);
      if (off) throw new PayFundingRefused(stoppedAfterMove(aside.unknown && aside.landed < aside.duffs, false, off), true);
      if (Date.now() + ARRIVAL_POLL_MS >= end) throw new PayFundingRefused(`${t("giftCards.funding.late")} ${moved}`, true);
      await wait(ARRIVAL_POLL_MS);
    }
  } catch (e) {
    release();
    throw e;
  }
}
