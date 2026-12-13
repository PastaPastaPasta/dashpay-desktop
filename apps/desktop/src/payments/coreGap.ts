// Wherever a balance offered for spending from the Dash wallet is lower than Home's Dash figure, the
// difference is named under it in Home's own amounts ("0.20 confirming · 2.22 in CoinJoin"), so the two
// figures never disagree unexplained. Home's figure is drawn as Overview draws it.

import type { NetworkInfo } from "../api/generated/types";
import { useBalance, useUtxos } from "../api/queries";
import { useUi } from "../app/ui";
import { useCoinJoinStatus } from "../coinjoin/queries";
import { useDisplay } from "../format/display";
import { homeBalance, known } from "../format/homeBalance";
import { coreGap, coreGapText } from "../format/spendable";

/** `offered`: the Dash wallet's figure shown for spending; `null` hides the line (unread, or not this source). */
export function useCoreGapText(walletId: string, network: NetworkInfo, offered: number | null | undefined): string | null {
  const balance = useBalance(walletId).data;
  const status = useCoinJoinStatus(walletId).data;
  const coins = useUtxos(walletId, true).data;
  const shown = useDisplay(network);
  const discreet = useUi((s) => s.discreet);
  if (!balance) return null;
  const home = homeBalance(balance, "absent", "absent", status, undefined, 0, shown.phone).pools;
  const elsewhere = [home.mixing, home.mixed].filter(known).reduce((n, d) => n + d, 0);
  return coreGapText(coreGap(home.core, offered, { balance, status, coins, elsewhere }), (d) => (discreet ? shown.masked() : shown.phone ? shown.brief(d) : `${shown.full(d)} ${shown.name}`));
}
