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
const read = new Map<string, { raw: string | null; favorites: ReadonlySet<string> }>();

function rawOf(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storedGiftFavorites(key: string): ReadonlySet<string> {
  const raw = rawOf(key);
  const hit = read.get(key);
  if (hit && hit.raw === raw) return hit.favorites;
  const favorites = readGiftFavorites(key);
  read.set(key, { raw, favorites });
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
    () => storedGiftFavorites(key),
    () => storedGiftFavorites(key),
  );
  const toggle = useCallback((merchant: string) => toggleGiftFavorite(key, merchant), [key]);
  return { favorites, toggle };
}

export function toggleGiftFavorite(key: string, merchant: string): void {
  const next = new Set(storedGiftFavorites(key));
  if (next.has(merchant)) next.delete(merchant);
  else next.add(merchant);
  writeGiftFavorites(key, next);
  read.set(key, { raw: rawOf(key), favorites: next });
  for (const w of watchers) w();
}
