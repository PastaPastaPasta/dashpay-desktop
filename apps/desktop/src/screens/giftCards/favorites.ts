import { useCallback, useSyncExternalStore } from "react";
import { giftFavoritesKey, readGiftFavorites, writeGiftFavorites } from "../../app/walletLocalState";
import { useGiftCountry } from "./country";
import { findMerchantForOrder, type UnifiedMerchant, type UnifiedOrder } from "./model";

export function merchantSections(
  merchants: UnifiedMerchant[],
  orders: readonly Pick<UnifiedOrder, "merchantName" | "statusHint" | "currency">[],
  favorites: ReadonlySet<string>,
) {
  const pinned = merchants.filter((merchant) => favorites.has(merchant.key));
  const hasFavorites = pinned.length > 0;
  const pinnedKeys = new Set(pinned.map((merchant) => merchant.key));
  if (!hasFavorites) {
    for (const order of orders) {
      if (order.statusHint !== "complete" && order.statusHint !== "processing" && order.statusHint !== "paymentSubmitted") continue;
      const merchant = findMerchantForOrder(order.merchantName, merchants);
      if (!merchant || merchant.currency !== order.currency || pinnedKeys.has(merchant.key)) continue;
      pinned.push(merchant);
      pinnedKeys.add(merchant.key);
      if (pinned.length === 6) break;
    }
  }
  const rest = merchants.filter((merchant) => !pinnedKeys.has(merchant.key));
  return { pinned, hasFavorites, rest };
}

const watchers = new Set<() => void>();
const read = new Map<string, ReadonlySet<string>>();

function stored(key: string): ReadonlySet<string> {
  let favorites = read.get(key);
  if (!favorites) {
    favorites = readGiftFavorites(key);
    read.set(key, favorites);
  }
  return favorites;
}

/** The wallet's favorite gift card merchants for the country chosen, the same set wherever a star
 * shows (a Stores row, a merchant's purchase). */
export function useGiftFavorites(walletId: string, network: string) {
  const key = giftFavoritesKey(walletId, network, useGiftCountry());
  const favorites = useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => void watchers.delete(w);
    },
    () => stored(key),
    () => stored(key),
  );
  const toggle = useCallback(
    (merchant: string) => {
      const next = new Set(stored(key));
      if (next.has(merchant)) next.delete(merchant);
      else next.add(merchant);
      read.set(key, next);
      writeGiftFavorites(key, next);
      for (const w of watchers) w();
    },
    [key],
  );
  return { favorites, toggle };
}
