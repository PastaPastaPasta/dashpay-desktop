import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetLastPools, readLastPools, rememberPools } from "./lastPools";
import { forgetWalletLocalState } from "./walletLocalState";

describe("last pools", () => {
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

  it("keeps fresh figures, ignores a pool still loading, and drops one the wallet no longer has", () => {
    rememberPools("testnet", "w1", { shielded: 125_000_000, platform: "loading" });
    expect(readLastPools("testnet", "w1")).toEqual({ shielded: 125_000_000 });
    rememberPools("testnet", "w1", { shielded: "loading", platform: 40_000_000 });
    expect(readLastPools("testnet", "w1")).toEqual({ shielded: 125_000_000, platform: 40_000_000 });
    rememberPools("testnet", "w1", { shielded: "absent", platform: "failed" });
    expect(readLastPools("testnet", "w1")).toEqual({ platform: 40_000_000 });
    expect(readLastPools("mainnet", "w1")).toEqual({});
  });

  it("reads nothing from a damaged entry", () => {
    store.set("dashpay.last-pools:testnet:w1", '{"shielded":-1,"platform":"x"}');
    expect(readLastPools("testnet", "w1")).toEqual({});
    store.set("dashpay.last-pools:testnet:w1", "not json");
    expect(readLastPools("testnet", "w1")).toEqual({});
  });

  it("is forgotten with the wallet, on every network, and only that wallet's", () => {
    rememberPools("testnet", "w1", { shielded: 1, platform: 2 });
    rememberPools("mainnet", "w1", { shielded: 3, platform: "loading" });
    rememberPools("testnet", "w2", { shielded: 4, platform: "loading" });
    forgetLastPools("w1", [...store.keys()]);
    expect(readLastPools("testnet", "w1")).toEqual({});
    expect(readLastPools("mainnet", "w1")).toEqual({});
    expect(readLastPools("testnet", "w2")).toEqual({ shielded: 4 });
    forgetWalletLocalState("w2");
    expect(readLastPools("testnet", "w2")).toEqual({});
  });
});
