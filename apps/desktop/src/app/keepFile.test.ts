import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsItsKeys } from "./needsItsKeys";
import { forgetKeepFileRead, noteKeepFileRead, resetKeepFileCache } from "./keepFile";
import { forgetWalletLocalState } from "./walletLocalState";

const A = "a1".repeat(32);
const B = "b2".repeat(32);
const KEY = "dashwallet.keep-file-read";
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[];

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  resetKeepFileCache();
});
afterEach(() => vi.unstubAllGlobals());

describe("the wallets whose keep-the-file line was read", () => {
  it("are kept across a restart until the wallet goes", () => {
    noteKeepFileRead([A, B]);
    noteKeepFileRead([A]);
    expect(stored()).toEqual([A, B]);
    resetKeepFileCache();
    forgetKeepFileRead(A);
    expect(stored()).toEqual([B]);
    forgetWalletLocalState(B);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("a damaged entry reads as none", () => {
    localStorage.setItem(KEY, "{");
    noteKeepFileRead([A]);
    expect(stored()).toEqual([A]);
  });

  it("only a wallet its phrase does not bring back whole needs its file", () => {
    const wallet = { watchOnly: false, hasMnemonic: true, legacyIssued: false };
    expect(needsItsKeys(wallet)).toBe(false);
    expect(needsItsKeys({ ...wallet, hasMnemonic: false })).toBe(true);
    expect(needsItsKeys({ ...wallet, legacyIssued: true })).toBe(true);
    expect(needsItsKeys({ watchOnly: true, hasMnemonic: false, legacyIssued: false })).toBe(false);
  });
});
