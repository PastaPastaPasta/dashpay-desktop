import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetWalletLocalState, giftFavoritesKey } from "../../app/walletLocalState";
import { merchantSections, storedGiftFavorites, toggleGiftFavorite } from "./favorites";
import { mergeMerchants, type UnifiedOrder } from "./model";

const merchants = mergeMerchants([], Array.from({ length: 8 }, (_, index) => ({ id: String(index), name: `Shop ${index}` })), []);
const order = (index: number, statusHint: UnifiedOrder["statusHint"] = "complete") => ({
  merchantName: `Shop ${index} Gift Card`, statusHint, currency: "USD",
});

describe("pinned gift card merchants", () => {
  it("takes six distinct available merchants in purchase order, skipping unpaid and cancelled orders", () => {
    const orders = [
      order(9), order(0, "awaitingPayment"), order(0, "cancelled"), order(0, "refunded"),
      { ...order(0), currency: "EUR" }, order(7, "paymentSubmitted"), order(6, "processing"),
      order(7), order(5), order(4), order(3), order(2), order(1),
    ];
    const { pinned, hasFavorites, rest } = merchantSections(merchants, orders, new Set(["missing"]));
    expect(hasFavorites).toBe(false);
    expect(pinned.map((merchant) => merchant.key)).toEqual(["shop 7", "shop 6", "shop 5", "shop 4", "shop 3", "shop 2"]);
    expect(rest).toEqual(merchants.slice(0, 2));
  });

  it("pins every available favorite in catalog sort order instead of filling with recents", () => {
    const stars = new Set(merchants.slice(1).reverse().map((merchant) => merchant.key));
    expect(merchantSections(merchants, [order(0)], stars)).toEqual({
      pinned: merchants.slice(1), hasFavorites: true, rest: [merchants[0]],
    });
  });
});

describe("a wallet's favorite stores", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("go with the wallet: a removed wallet restored in the same session has none", () => {
    const key = giftFavoritesKey("w-restored", "testnet", "US");
    toggleGiftFavorite(key, "shop 1");
    const before = storedGiftFavorites(key);
    expect(storedGiftFavorites(key)).toBe(before);
    expect([...before]).toEqual(["shop 1"]);
    forgetWalletLocalState("w-restored");
    expect([...storedGiftFavorites(key)]).toEqual([]);
    toggleGiftFavorite(key, "shop 2");
    expect(JSON.parse(store.get(key) ?? "[]")).toEqual(["shop 2"]);
  });
});
