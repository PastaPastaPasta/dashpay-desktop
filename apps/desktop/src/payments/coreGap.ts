// Wherever a balance offered for spending from the Dash wallet is lower than Home's Dash figure, the
// difference is named under it in Home's own amounts ("0.20 confirming · 2.22 in CoinJoin"), so the two
// figures never disagree unexplained. Home's figure is drawn as Overview draws it.

import type { NetworkInfo } from "../api/generated/types";
import { useBalance, useHeroSync, useUtxos } from "../api/queries";
import { useUi } from "../app/ui";
import { useCoinJoinStatus } from "../coinjoin/queries";
import { useDisplay } from "../format/display";
import { homeBalance } from "../format/homeBalance";
import { coreGap, coreGapParts, type CoreGapPart } from "../format/spendable";
import { coinJoinMoney } from "./coinJoinMoney";
import { t } from "../i18n";

/** What of Home's Dash figure `offered` leaves out, in parts (`coreGapParts`); `null` hides it (unread, or not
 * this source). The CoinJoin part is `coinJoinMoney`'s figure, with its action beside it where the screen offers it. */
export function useCoreGap(walletId: string, network: NetworkInfo, offered: number | null | undefined): CoreGapPart[] | null {
  const balance = useBalance(walletId).data;
  const hero = useHeroSync(walletId);
  const status = useCoinJoinStatus(walletId).data;
  const coins = useUtxos(walletId, true).data;
  const shown = useDisplay(network);
  const discreet = useUi((s) => s.discreet);
  if (!balance) return null;
  // As Overview draws it, its sync reading included (a scan in progress shows Dash whole).
  const home = homeBalance(balance, "absent", "absent", status, hero, 0, shown.phone).pools;
  // Short amounts, as Home's own "0.20 pending": a phone's without the unit, a window's with it.
  const amount = (d: number) => (discreet ? shown.masked() : shown.phone ? shown.brief(d) : `${shown.brief(d)} ${shown.name}`);
  const parts = coreGapParts(coreGap(home.core, offered, { balance, coins, coinjoin: coinJoinMoney(status, shown.phone) }), amount);
  return parts.length > 0 ? parts : null;
}

/** The same, as one line ("0.20 confirming · 2.22 in CoinJoin"). */
export function useCoreGapText(walletId: string, network: NetworkInfo, offered: number | null | undefined): string | null {
  const parts = useCoreGap(walletId, network, offered);
  return parts ? parts.map((p) => p.text).join(t("home.core.separator")) : null;
}
