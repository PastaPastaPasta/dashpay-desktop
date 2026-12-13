import type { Balances, Utxo } from "../api/generated/types";
import { inCoinJoinText, type CoinJoinMoney } from "../payments/coinJoinMoney";
import { t } from "../i18n";

const COIN = 100_000_000;

export function pendingCoreDuffs(balance: Balances | null | undefined): number {
  return balance ? Math.max(0, balance.unconfirmed - Math.max(0, balance.restoreHeld)) : 0;
}

export function pendingShortfall(needed: number, spendable: number, pending: number, format: (duffs: number) => string): string | null {
  return needed > spendable && needed <= spendable + pending
    ? t("common.fundsConfirming", { amount: format(pending) })
    : null;
}

/** Why a balance offered for spending is lower than Home's Dash figure, named where that money is: still
 * confirming (Home counts it as pending: an exact part), or in CoinJoin (`payments/coinJoinMoney`: the CoinJoin
 * account's coins, part of Home's Dash on a phone while the mixer is idle). The CoinJoin part is always that one
 * full figure, the same on every screen, said when the offer is lower than Home's Dash beyond what is confirming:
 * a pointer to where the money is (and its action), not a subtraction, since an offer may spend part of it itself
 * (a payment takes the CoinJoin account's denominations while mixing is idle) and then just holds that part.
 * Coins a prepared payment reserves are said only when they would show in the figure's own last digit (0.01 from
 * one coin, 0.0001 below): the figure and Max already hold them. Nothing is said of what no reported bucket
 * accounts for. `null` when nothing is said or a figure is unread. */
export type CoreGap = { confirming: number; coinjoin: number; reserved: number };

export function coreGap(
  home: number | null | undefined,
  offered: number | null | undefined,
  i: {
    balance: Balances | null | undefined;
    coins: readonly Utxo[] | null | undefined;
    coinjoin: CoinJoinMoney | null | undefined;
  },
): CoreGap | null {
  if (typeof home !== "number" || typeof offered !== "number" || !i.balance) return null;
  let rest = home - offered;
  if (rest <= 0) return null;
  const take = (n: number) => {
    const part = Math.max(0, Math.min(rest, n));
    rest -= part;
    return part;
  };
  const confirming = take(pendingCoreDuffs(i.balance));
  // A pointer, not a subtraction: it takes nothing from what a reserve may explain.
  const coinjoin = rest > 0 && i.coinjoin?.inHomeDash ? i.coinjoin.duffs : 0;
  const reservedCoins = (i.coins ?? []).filter((c) => c.reserved && !c.userLocked && !c.coinjoinDenominated).reduce((n, c) => n + c.amount, 0);
  // Said when it would show in the last digit of the figure it sits under.
  const reserved = reservedCoins >= (offered >= COIN ? COIN / 100 : COIN / 10_000) ? take(reservedCoins) : 0;
  return confirming + coinjoin + reserved > 0 ? { confirming, coinjoin, reserved } : null;
}

export type CoreGapPart = { kind: keyof CoreGap; text: string };

/** The gap's parts in the fewest words, each with what it is: "0.20 confirming", "2.22 in CoinJoin". */
export function coreGapParts(gap: CoreGap | null, format: (duffs: number) => string): CoreGapPart[] {
  if (!gap) return [];
  const words: Record<keyof CoreGap, (amount: string) => string> = {
    confirming: (amount) => t("home.core.gap.confirming", { amount }),
    coinjoin: inCoinJoinText,
    reserved: (amount) => t("home.core.gap.reserved", { amount }),
  };
  // A part too small for the amounts shown ("0.00") is not said; a masked amount (discreet) is.
  return (["confirming", "coinjoin", "reserved"] as const)
    .filter((k) => gap[k] > 0)
    .map((k) => [k, format(gap[k])] as const)
    .filter(([, s]) => !/\d/.test(s) || /[1-9]/.test(s))
    .map(([kind, s]) => ({ kind, text: words[kind](s) }));
}

/** The gap as one line: "0.20 confirming · 2.22 in CoinJoin". */
export function coreGapText(gap: CoreGap | null, format: (duffs: number) => string): string | null {
  const parts = coreGapParts(gap, format);
  return parts.length > 0 ? parts.map((p) => p.text).join(t("home.core.separator")) : null;
}
