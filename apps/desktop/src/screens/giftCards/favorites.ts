import { useCallback, useSyncExternalStore } from "react";
import type { BitrefillMerchant } from "../../api/generated/types";
import { giftFavoritesKey, readGiftFavorites, writeGiftFavorites } from "../../app/walletLocalState";
import { useGiftCountry } from "./country";
import { cleanOrderMerchantName, merchantMatchKey, type UnifiedMerchant, type UnifiedOrder } from "./model";

// Only Bitrefill and PiggyCards split same-name products into separate rows. The first
// one in stock gets the bare catalog key, so that key cannot identify either product.
function favoriteKeys(merchant: UnifiedMerchant): string[] {
  const keys = [];
  if (merchant.bitrefill) keys.push(`bitrefill:${merchant.bitrefill.id}`);
  if (merchant.piggy) keys.push(`piggy:${merchant.piggy.brand.id}`);
  if (merchant.ctx || merchant.cardsrelayOffers.length) keys.push(`merchant:${merchant.key}`);
  return keys;
}

export function isGiftFavorite(merchant: UnifiedMerchant, favorites: ReadonlySet<string>): boolean {
  return favoriteKeys(merchant).some((key) => favorites.has(key));
}

export function merchantSections(
  merchants: UnifiedMerchant[],
  orders: readonly Pick<UnifiedOrder, "merchantName" | "statusHint" | "currency" | "rejected" | "bitrefillId">[],
  favorites: ReadonlySet<string>,
) {
  const pinned = merchants.filter((merchant) => isGiftFavorite(merchant, favorites));
  const hasFavorites = pinned.length > 0;
  const pinnedKeys = new Set(pinned.map((merchant) => merchant.key));
  if (!hasFavorites) {
    for (const order of orders) {
      if (order.rejected) continue;
      if (order.statusHint !== "complete" && order.statusHint !== "processing" && order.statusHint !== "paymentSubmitted") continue;
      const key = merchantMatchKey(cleanOrderMerchantName(order.merchantName));
      const merchant = order.bitrefillId
        ? merchants.find((m) => m.bitrefill?.id === order.bitrefillId)
        : merchants.find((m) => m.key === key);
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
  // Older split rows stored the product ID after the normalized name.
  const favorites = new Set([...readGiftFavorites(key)].map((id) => id.replace(/^[^#]+#(?=bitrefill:|piggy:)/, "")));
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
  const toggle = useCallback((merchant: UnifiedMerchant) => toggleGiftFavorite(key, merchant), [key]);
  return { favorites, toggle };
}

export function toggleGiftFavorite(key: string, merchant: UnifiedMerchant): void {
  const next = new Set(storedGiftFavorites(key));
  const keys = favoriteKeys(merchant);
  if (keys.some((id) => next.has(id))) {
    for (const id of keys) next.delete(id);
  } else {
    next.add(keys[0]);
  }
  saveFavorites(key, next);
}

export function migrateGiftFavorites(key: string, merchants: readonly UnifiedMerchant[], bitrefill: readonly BitrefillMerchant[]): void {
  const previous = storedGiftFavorites(key);
  const legacy = [...previous].filter((id) => !id.includes(":"));
  if (!legacy.length) return;

  // A legacy name alone cannot identify which of two products was starred, even if
  // one of them has since gone out of stock and no longer has a catalog row.
  const ambiguous = new Set(bitrefill.filter((m) => !m.inStock).map((m) => merchantMatchKey(m.name)));
  for (const m of merchants) {
    if (m.key.includes("#")) ambiguous.add(m.key.split("#")[0]);
  }
  const next = new Set(previous);
  for (const id of legacy) {
    const merchant = merchants.find((m) => m.key === id);
    if (!merchant) continue;
    next.delete(id);
    next.add(ambiguous.has(id) ? `unresolved:${id}` : favoriteKeys(merchant)[0]);
  }
  if (legacy.some((id) => !next.has(id))) saveFavorites(key, next);
}

function saveFavorites(key: string, next: Set<string>): void {
  writeGiftFavorites(key, next);
  read.set(key, { raw: rawOf(key), favorites: next });
  for (const w of watchers) w();
}
