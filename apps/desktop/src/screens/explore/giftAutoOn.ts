// Gift cards are simply available: the first time Stores opens on a network, every provider that
// works there turns on by itself (the same per-network settings Settings holds: CTX everywhere;
// PiggyCards, Bitrefill and CardsRelay's production server on mainnet, where CardsRelay's staging
// server is on for testnet already), so no company is contacted before then. A network whose
// providers were ever chosen, by this or in Settings, keeps that choice (explore/removed.ts).

import { useEffect, useRef } from "react";
import type { NetworkInfo } from "../../api/generated/types";
import { useBackend } from "../../api/queries";
import { useLaunch } from "../../app/App";
import { ui, useUi } from "../../app/ui";
import { giftCardsDecided } from "../../explore/removed";
import { savePrefs } from "../../settings/prefs";

type GiftPrefs = { giftCardsNetworks: string[]; ctxGiftCardsNetworks: string[]; bitrefillGiftCardsNetworks: string[]; cardsrelayGiftCardsNetworks: string[] };

/** Whether any gift card provider is on for the network `dir`. When `includeDefault` is false
 * (auto-on's check), testnet's built-in CardsRelay default does not count as a user choice, while
 * CardsRelay on any other network (e.g. mainnet) does (#2424). */
export const giftCardsOn = (p: GiftPrefs, dir: string, includeDefault = true) =>
  p.giftCardsNetworks.includes(dir) ||
  p.ctxGiftCardsNetworks.includes(dir) ||
  p.bitrefillGiftCardsNetworks.includes(dir) ||
  ((includeDefault || dir !== "testnet") && p.cardsrelayGiftCardsNetworks.includes(dir));

/** While `active` (Stores is shown), turns the providers on once for an undecided network. A save
 * that fails leaves the network undecided, so the next visit tries again. */
export function useGiftCardsAutoOn(network: NetworkInfo, active: boolean) {
  const backend = useBackend();
  const launch = useLaunch();
  const dir = network.dirName;
  const on = useUi((s) => giftCardsOn(s.prefs, dir, false));
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (!active || on || tried.current === dir || giftCardsDecided(dir)) return;
    tried.current = dir;
    const prefs = ui.get().prefs;
    const add = (list: string[]) => (list.includes(dir) ? list : [...list, dir]);
    savePrefs(backend, launch, {
      ctxGiftCardsNetworks: add(prefs.ctxGiftCardsNetworks),
      ...(network.kind === "mainnet"
        ? {
            giftCardsNetworks: add(prefs.giftCardsNetworks),
            bitrefillGiftCardsNetworks: add(prefs.bitrefillGiftCardsNetworks),
            cardsrelayGiftCardsNetworks: add(prefs.cardsrelayGiftCardsNetworks),
          }
        : {}),
    }).catch(() => {
      tried.current = null;
    });
  }, [active, on, dir]); // eslint-disable-line react-hooks/exhaustive-deps
}
