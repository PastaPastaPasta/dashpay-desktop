import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetWalletLocalState } from "../../app/walletLocalState";
import {
  initialAdvanced,
  persistValidatedChangeAddress,
  readCustomChangeAddress,
  readKeepChangeAddress,
  resetKeepChangeSettings,
  writeCustomChangeAddress,
  writeKeepChangeAddress,
} from "./keepChange";
import { changePolicy, DEFAULT_ADVANCED } from "./model";

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

describe("Keep custom change address preference (#1418)", () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
  });

  afterEach(() => {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("remembers the custom change address per wallet and network when enabled", () => {
    expect(readKeepChangeAddress()).toBe(false);
    writeCustomChangeAddress("w1", "testnet", "yChange1");
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();

    writeKeepChangeAddress(true);
    expect(readKeepChangeAddress()).toBe(true);
    writeCustomChangeAddress("w1", "testnet", "  yChange1  ");
    expect(readCustomChangeAddress("w1", "testnet")).toBe("yChange1");
    expect(readCustomChangeAddress("w1", "mainnet")).toBeNull();
    expect(readCustomChangeAddress("w2", "testnet")).toBeNull();

    expect(initialAdvanced("w1", "testnet").changeAddress).toBe("yChange1");
    expect(initialAdvanced("w1", "mainnet").changeAddress).toBeNull();
  });

  it("clears stored addresses when disabled, reset, or cleared explicitly", () => {
    writeKeepChangeAddress(true);
    writeCustomChangeAddress("w1", "testnet", "yChange1");
    writeCustomChangeAddress("w2", "testnet", "yChange2");

    // Explicit clear (Clear All) clears only that wallet/network.
    writeCustomChangeAddress("w1", "testnet", null);
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();
    expect(readCustomChangeAddress("w2", "testnet")).toBe("yChange2");

    // Disabling clears every remembered custom change address.
    writeKeepChangeAddress(false);
    expect(readKeepChangeAddress()).toBe(false);
    writeKeepChangeAddress(true);
    expect(readCustomChangeAddress("w2", "testnet")).toBeNull();

    // Reset options turns it off and clears.
    writeCustomChangeAddress("w1", "testnet", "yChange3");
    resetKeepChangeSettings();
    expect(readKeepChangeAddress()).toBe(false);
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();
  });

  it("forgets stored change addresses when a wallet is removed", () => {
    writeKeepChangeAddress(true);
    writeCustomChangeAddress("w1", "testnet", "yChange1");
    writeCustomChangeAddress("w2", "testnet", "yChange2");

    forgetWalletLocalState("w1");
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();
    expect(readCustomChangeAddress("w2", "testnet")).toBe("yChange2");
  });

  it("preserves CoinJoin's no-change-output rule when paying with mixed coins", () => {
    const mixedWithChange = { ...DEFAULT_ADVANCED, coins: "mixed" as const, changeAddress: "yChange1" };
    expect(changePolicy(mixedWithChange)).toEqual({ kind: "auto" });
    const anyWithChange = { ...DEFAULT_ADVANCED, coins: "any" as const, changeAddress: "yChange1" };
    expect(changePolicy(anyWithChange)).toEqual({ kind: "address", address: "yChange1" });
  });

  it("only persists validated active-network Core addresses and drops superseded checks", async () => {
    writeKeepChangeAddress(true);
    const classify = async (_net: string, text: string) =>
      text === "yValidCoreAddr"
        ? ({ kind: "core", scriptHash: false } as const)
        : ({ kind: "invalid", problem: { kind: "invalidBase58Length" } } as const);

    // Partial / invalid edit is not persisted.
    expect(await persistValidatedChangeAddress(classify, "w1", "testnet", "yPart", () => true)).toBe(false);
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();

    // Valid Core address is persisted.
    expect(await persistValidatedChangeAddress(classify, "w1", "testnet", "  yValidCoreAddr  ", () => true)).toBe(true);
    expect(readCustomChangeAddress("w1", "testnet")).toBe("yValidCoreAddr");

    // Superseded validation does not overwrite a cleared value.
    expect(await persistValidatedChangeAddress(classify, "w1", "testnet", "", () => true)).toBe(false);
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();
    expect(await persistValidatedChangeAddress(classify, "w1", "testnet", "yValidCoreAddr", () => false)).toBe(false);
    expect(readCustomChangeAddress("w1", "testnet")).toBeNull();
  });
});
