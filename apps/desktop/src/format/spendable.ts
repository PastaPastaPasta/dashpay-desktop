import type { Balances, CoinJoinStatus, Utxo } from "../api/generated/types";
import { t } from "../i18n";

export function pendingCoreDuffs(balance: Balances | null | undefined): number {
  return balance ? Math.max(0, balance.unconfirmed - Math.max(0, balance.restoreHeld)) : 0;
}

export function pendingShortfall(needed: number, spendable: number, pending: number, format: (duffs: number) => string): string | null {
  return needed > spendable && needed <= spendable + pending
    ? t("common.fundsConfirming", { amount: format(pending) })
    : null;
}

/** What of Home's Dash figure a balance offered for spending leaves out, named in Home's own terms: money
 * still confirming (Home counts it as pending), CoinJoin's (Home folds it into Dash on a phone; no plain
 * payment, move or asset lock takes a denomination), coins a prepared payment reserves, and what no
 * reported bucket accounts for. The parts sum to `home - offered`; `null` when nothing is left out or a
 * figure is unread. */
export type CoreGap = { confirming: number; coinjoin: number; reserved: number; other: number };

export function coreGap(
  home: number | null | undefined,
  offered: number | null | undefined,
  i: { balance: Balances | null | undefined; status: CoinJoinStatus | null | undefined; coins: readonly Utxo[] | null | undefined; elsewhere?: number },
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
  // CoinJoin's money Home shows in another row (Mixed, Mixing) is not in its Dash figure.
  const coinjoin = take((i.status?.balances.poolBalance ?? 0) - (i.elsewhere ?? 0));
  const reserved = take((i.coins ?? []).filter((c) => c.reserved && !c.coinjoinDenominated).reduce((n, c) => n + c.amount, 0));
  return { confirming, coinjoin, reserved, other: rest };
}

/** The gap in the fewest words: "2.00 confirming · 2.22 in CoinJoin". */
export function coreGapText(gap: CoreGap | null, format: (duffs: number) => string): string | null {
  if (!gap) return null;
  const words = {
    confirming: (amount: string) => t("home.core.gap.confirming", { amount }),
    coinjoin: (amount: string) => t("home.core.gap.coinjoin", { amount }),
    reserved: (amount: string) => t("home.core.gap.reserved", { amount }),
    other: (amount: string) => t("home.core.gap.rest", { amount }),
  };
  const parts = (["confirming", "coinjoin", "reserved", "other"] as const).filter((k) => gap[k] > 0).map((k) => words[k](format(gap[k])));
  return parts.length > 0 ? parts.join(t("home.core.separator")) : null;
}
