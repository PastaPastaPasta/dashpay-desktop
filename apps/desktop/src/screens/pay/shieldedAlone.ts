// A swap's deposit or a merchant's payment request paid from the Shielded balance alone. All it takes moves
// from Shielded to one of the wallet's own Dash addresses, and the payment is signed with the coins that
// landed there and no other: nothing of the Dash wallet's is spent with them, or linked to them.

import type { Backend } from "../../api/backend";
import { hasCode } from "../../api/backend";
import type { OutPoint, TxEstimate, Utxo } from "../../api/generated/types";
import { creditsToDuffs } from "../../api/pending";
import { t } from "../../i18n";
import { moveSpend, outsideShieldedSpend, ShieldedMoveStopped, shieldedSettled } from "../../shielded/flow";
import {
  ARRIVAL_LIMIT_MS, ARRIVAL_POLL_MS, FEE_ROOM, feeBeyondRoom, fundableAmount, fundedEstimate, ON_THE_WAY_MS, paymentShortfall, sizeLanding, spendsFrom,
  type FundedEstimate, type FundingApi, type FundingPlan,
} from "../giftCards/funding";
import { PayFundingRefused } from "./model";
import type { DraftSpec } from "./useDraft";

/** Dash moved for a payment that has not spent it: the coins at `address`, `duffs` in all. The engine gives each
 * move an address it never gave before, so they are that move's alone. The next payment from Shielded spends them instead of moving Dash again. Kept in memory. */
interface Aside {
  address: string;
  duffs: number;
  /** When Dash that never landed stops counting as on its way (ms). */
  until: number;
  landed: boolean;
}
const asides = new Map<string, Aside>();

/** Tests: nothing was moved (a fresh app). */
export const resetAsides = () => asides.clear();

/** How many of the latest Shielded rows are read to find a move whose answer was lost. */
const RECENT = 50;

/** The payment that spent the Dash went out. */
export const asideSpent = (walletId: string) => void asides.delete(walletId);

const ALL = { includeLocked: true, fullyMixedOnly: false, minConfirmations: null } as const;
const sum = (coins: readonly Utxo[]) => coins.reduce((n, c) => n + c.amount, 0);

const landedCoins = (coins: readonly Utxo[], aside: Aside) =>
  coins.filter((c) => c.address === aside.address && c.spendable && !c.receivedUnconfirmed);

/** What an earlier move left for the next payment, in duffs and coins; `null` once spent elsewhere, or never landed. */
async function waiting(api: Pick<Backend, "utxos">, walletId: string): Promise<{ duffs: number; coins: number } | null> {
  const aside = asides.get(walletId);
  if (!aside) return null;
  const coins = landedCoins(await api.utxos(walletId, ALL), aside);
  if (coins.length > 0) aside.landed = true;
  const coming = Date.now() < aside.until;
  if (coins.length === 0 && (aside.landed || !coming)) {
    asides.delete(walletId);
    return null;
  }
  return { duffs: coming ? Math.max(sum(coins), aside.duffs) : sum(coins), coins: Math.max(1, coins.length) };
}

/** Whether Dash an earlier move left pays `duffs`: said without a read of the coins. */
export function asideCovers(walletId: string, duffs: number): boolean {
  const aside = asides.get(walletId);
  return aside !== undefined && (aside.landed || Date.now() < aside.until) && aside.duffs >= duffs + FEE_ROOM;
}

/** `spec` as Shielded pays it alone, as the review shows it; `null` where it can't. */
export async function estimateAlone(api: FundingApi, walletId: string, spec: DraftSpec): Promise<FundedEstimate | null> {
  const amount = fundableAmount(spec);
  if (amount === null) return null;
  const needed = (landing: number) => BigInt(amount + feeBeyondRoom(landing, 1 + spec.more.length));
  const short = (landing: number) => ({ needed: needed(landing), available: 0n, quoted: true });
  const alone = (e: FundedEstimate): FundedEstimate => ({ ...e, fundedBy: { ...e.fundedBy!, alone: true } });
  const left = await waiting(api, walletId).catch(() => null);
  if (left && BigInt(left.duffs) >= needed(left.coins) + BigInt(FEE_ROOM)) return alone(fundedEstimate(amount, short(left.coins), null, false, left.duffs));
  if (!spendsFrom(await api.shieldedStatus(walletId).catch(() => null))) return null;
  const move = await sizeLanding(api, walletId, (landing) => needed(landing) + BigInt(FEE_ROOM));
  return move && alone(fundedEstimate(amount, short(move.quote.transitions), move, false));
}

type AloneApi = FundingApi & Pick<Backend, "shieldedHistory">;

/** The moves to the Dash wallet the engine has kept, by id, with the address each pays. */
const withdrawals = async (api: AloneApi, walletId: string) =>
  new Map(((await api.shieldedHistory(walletId, 0, RECENT)) ?? []).flatMap((a) => (a.kind === "withdrawal" && a.counterparty !== null ? [[a.id, a.counterparty] as const] : [])));

/** Runs `plan`'s move under `grantId` and waits for its coins until `until` (ms): `spendOnly` holds the payment
 * to them, and the answer is its estimate then, and what a move made here cost. `said`: a refusal of the move in
 * words; `moved`: where the Dash is once it moved and the payment was not sent. */
export async function runAlone(
  api: AloneApi,
  walletId: string,
  draft: { spendOnly(coins: OutPoint[]): Promise<void>; estimate(spec: DraftSpec): Promise<TxEstimate> },
  spec: DraftSpec,
  plan: FundingPlan,
  grantId: string | null,
  until: number,
  said: (e: unknown) => string,
  moved: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<{ estimate: TxEstimate; cost: number }> {
  const amount = fundableAmount(spec) ?? 0;
  let cost = 0;
  if (plan.credits !== null) {
    asides.delete(walletId);
    if (grantId === null) throw new PayFundingRefused(t("pay.error.changed"));
    const credits = plan.credits;
    // Unread, nothing moves: a move whose answer is lost could not be found again.
    const known = await withdrawals(api, walletId).catch((e: unknown) => {
      throw new PayFundingRefused(said(e));
    });
    const aside = (address: string, duffs: number): Aside => ({ address, duffs, until: Date.now() + ON_THE_WAY_MS, landed: false });
    try {
      const outcome = await outsideShieldedSpend(walletId, () => api.shieldedMove(walletId, "core", credits, grantId, false));
      asides.set(walletId, aside(outcome.view.address, plan.arrives));
      moveSpend(outcome);
    } catch (e) {
      // Only what went, or may have, counts: a refused move brings nothing. One whose answer was lost is named by
      // the row the engine kept of it.
      const lost = hasCode(e, "platform.broadcast_unknown");
      const went = e instanceof ShieldedMoveStopped ? creditsToDuffs(e.moved) : 0;
      const row = lost ? [...(await withdrawals(api, walletId).catch(() => known))].find(([id]) => !known.has(id)) : undefined;
      const address = lost ? row?.[1] : asides.get(walletId)?.address;
      if (address !== undefined && (lost || went > 0)) asides.set(walletId, aside(address, lost ? plan.arrives : went));
      else asides.delete(walletId);
      throw new PayFundingRefused(lost || went > 0 ? `${said(e)} ${moved}` : said(e));
    } finally {
      shieldedSettled();
    }
    cost = plan.cost;
  }
  const end = Math.min(until, Date.now() + ARRIVAL_LIMIT_MS);
  for (;;) {
    const aside = asides.get(walletId);
    if (!aside) throw new PayFundingRefused(t("pay.error.changed"));
    const coins = landedCoins(await api.utxos(walletId, ALL).catch(() => []), aside);
    if (coins.length > 0) aside.landed = true;
    if (sum(coins) >= amount) {
      try {
        await draft.spendOnly(coins.map((c) => c.outpoint));
        return { estimate: await draft.estimate(spec), cost };
      } catch (e) {
        // Short of the fee: a later transition's coin is still to land.
        if (paymentShortfall(e, amount) === null) throw new PayFundingRefused(`${said(e)} ${moved}`);
      }
    }
    if (Date.now() + ARRIVAL_POLL_MS >= end) throw new PayFundingRefused(`${t("giftCards.funding.late")} ${moved}`);
    await wait(ARRIVAL_POLL_MS);
  }
}
