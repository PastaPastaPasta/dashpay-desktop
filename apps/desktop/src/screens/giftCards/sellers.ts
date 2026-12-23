// The gift card sellers this network uses, and whether the user agreed to them (services/agreed.ts).

import type { NetworkInfo } from "../../api/generated/types";
import { navigate, useUi } from "../../app/ui";
import { giftCardsDecided } from "../../explore/removed";
import { useServicesAgreed } from "../../services/agreed";
import { generalMoreTab } from "../settings/General";
import { CARDSRELAY_NETWORKS, type ProviderId } from "./model";

export function openGiftCardSettings() {
  navigate("settings", { settingsTab: generalMoreTab(), settingsFocus: "settings-gift-cards" });
}

/** The sellers that work on `kind`. */
const available = (kind: NetworkInfo["kind"]): ProviderId[] =>
  kind === "mainnet" ? ["ctx", "piggy", "bitrefill", "cardsrelay"] : CARDSRELAY_NETWORKS.includes(kind) ? ["ctx", "cardsrelay"] : ["ctx"];

/** The sellers on for `network`; before anyone chose (screens/explore/giftAutoOn.ts), the ones that
 * would turn on. `ask`: some are, and the user has not agreed to them yet. */
export function useGiftSellers(network: NetworkInfo): { sellers: ProviderId[]; ask: boolean } {
  const agreed = useServicesAgreed("giftCards");
  const prefs = useUi((s) => s.prefs);
  const dir = network.dirName;
  const lists = { ctx: prefs.ctxGiftCardsNetworks, piggy: prefs.giftCardsNetworks, bitrefill: prefs.bitrefillGiftCardsNetworks, cardsrelay: prefs.cardsrelayGiftCardsNetworks };
  const works = available(network.kind);
  const chosen = giftCardsDecided(dir) || prefs.ctxGiftCardsNetworks.includes(dir) || prefs.giftCardsNetworks.includes(dir) || prefs.bitrefillGiftCardsNetworks.includes(dir);
  const sellers = chosen ? works.filter((id) => lists[id].includes(dir)) : works;
  return { sellers, ask: !agreed && sellers.length > 0 };
}
