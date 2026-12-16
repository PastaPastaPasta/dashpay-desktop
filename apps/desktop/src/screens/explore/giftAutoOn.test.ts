import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { giftCardsOn } from "./giftAutoOn";
import { loadPrefs } from "../../settings/prefs";
import { giftCardsDecided } from "../../explore/removed";
import { DEFAULT_PREFS } from "../../app/ui";
import type { Backend } from "../../api/backend";
import type { LaunchInfo } from "../../api/generated/types";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const empty = { giftCardsNetworks: [], ctxGiftCardsNetworks: [], bitrefillGiftCardsNetworks: [], cardsrelayGiftCardsNetworks: [] };

describe("giftCardsOn and loadPrefs (#2424)", () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", storage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("counts CardsRelay on mainnet as an active gift-card choice", () => {
    const mainnetCardsRelay = { ...empty, cardsrelayGiftCardsNetworks: ["mainnet"] };
    expect(giftCardsOn(mainnetCardsRelay, "mainnet")).toBe(true);
    expect(giftCardsOn(mainnetCardsRelay, "mainnet", false)).toBe(true);
    expect(giftCardsOn(empty, "mainnet", false)).toBe(false);
  });

  it("does not treat testnet's built-in CardsRelay default as an auto-on choice, while still reporting it active", () => {
    const testnetDefault = { ...empty, cardsrelayGiftCardsNetworks: ["testnet"] };
    expect(giftCardsOn(testnetDefault, "testnet")).toBe(true);
    expect(giftCardsOn(testnetDefault, "testnet", false)).toBe(false);
  });

  it("marks networks with non-default saved providers as decided on loadPrefs", async () => {
    const backend = {
      uiSettings: vi.fn(async () => ({ ...DEFAULT_PREFS, cardsrelayGiftCardsNetworks: ["testnet", "mainnet"] })),
    } as unknown as Backend;
    const launch = { theme: null } as unknown as LaunchInfo;
    await loadPrefs(backend, launch);
    expect(giftCardsDecided("mainnet")).toBe(true);
    expect(giftCardsDecided("testnet")).toBe(false);
  });
});
