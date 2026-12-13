// Wherever a balance offered for spending from the Dash wallet is lower than Home's Dash figure, the
// difference is named under it in Home's own amounts ("0.20 confirming · 2.22 in CoinJoin"), so the two
// figures never disagree unexplained. Home's figure is drawn as Overview draws it.

import type { NetworkInfo } from "../api/generated/types";
import { useBalance, useHeroSync, useUtxos } from "../api/queries";
import { useUi } from "../app/ui";
import { useCoinJoinStatus } from "../coinjoin/queries";
import { useDisplay } from "../format/display";
import { homeBalance, known } from "../format/homeBalance";
import { coreGap, coreGapText } from "../format/spendable";

/** `offered`: the Dash wallet's figure shown for spending; `null` hides the line (unread, or not this source).
 * `coinjoinOffered`: that figure already holds CoinJoin's coins. */
export function useCoreGapText(walletId: string, network: NetworkInfo, offered: number | null | undefined, coinjoinOffered = false): string | null {
  const balance = useBalance(walletId).data;
  const hero = useHeroSync(walletId);
  const status = useCoinJoinStatus(walletId).data;
  const coins = useUtxos(walletId, true).data;
  const shown = useDisplay(network);
  const discreet = useUi((s) => s.discreet);
  if (!balance) return null;
  // As Overview draws it, its sync reading included (a scan in progress shows Dash whole).
  const home = homeBalance(balance, "absent", "absent", status, hero, 0, shown.phone).pools;
  const elsewhere = [home.mixing, home.mixed].filter(known).reduce((n, d) => n + d, 0);
  // Short amounts, as Home's own "0.20 pending": a phone's without the unit, a window's with it.
  const amount = (d: number) => (discreet ? shown.masked() : shown.phone ? shown.brief(d) : `${shown.brief(d)} ${shown.name}`);
  return coreGapText(coreGap(home.core, offered, { balance, status, coins, elsewhere, coinjoinOffered }), amount);
}
