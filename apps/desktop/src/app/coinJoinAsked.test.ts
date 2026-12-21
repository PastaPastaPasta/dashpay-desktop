import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../api/backend";
import type { CoinJoinStatus } from "../api/generated/types";
import { BackendContext } from "../api/queries";
import { coinJoinAsked, rememberCoinJoinAsked, useCoinJoinAsked } from "./coinJoinAsked";
import { forgetWalletLocalState } from "./walletLocalState";

const status = (over: { state?: CoinJoinStatus["state"] } & Partial<CoinJoinStatus["balances"]> = {}): CoinJoinStatus => {
  const { state = "idle", ...balances } = over;
  return {
    state,
    progress: { overallPercent: 0, denominatedPercent: 0, partiallyMixedPercent: 0, mixedPercent: 0, averageRounds: 0 },
    balances: { anonymizable: 0, denominated: 0, normalizedAnonymized: 0, fullyMixed: 0, poolBalance: 0, mixedBalance: 0, mixingBalance: 0, used: false, mixableUnfinished: 0, coinjoinAccount: 0, heldFromMixing: 0, plainMixable: 0, ...balances },
  } as CoinJoinStatus;
};

describe("whether a wallet has asked for CoinJoin", () => {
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

  it("a wallet that never mixed has not, while its status loads or once it is read", () => {
    expect(coinJoinAsked("w-1", undefined)).toBe(false);
    expect(coinJoinAsked("w-1", status({ anonymizable: 5, plainMixable: 5 }))).toBe(false);
    rememberCoinJoinAsked("w-1", status({ anonymizable: 5 }));
    expect(store.size).toBe(0);
  });

  it("a wallet mixing, holding CoinJoin coins or with CoinJoin history has", () => {
    expect(coinJoinAsked("w-1", status({ state: "mixing" }))).toBe(true);
    expect(coinJoinAsked("w-1", status({ coinjoinAccount: 3 }))).toBe(true);
    expect(coinJoinAsked("w-1", status({ used: true }))).toBe(true);
  });

  it("keeps the answer for the next draw before any status is read, per wallet, until the wallet is forgotten", () => {
    rememberCoinJoinAsked("w-1", status({ used: true }));
    expect(coinJoinAsked("w-1", undefined)).toBe(true);
    expect(coinJoinAsked("w-1", status())).toBe(true);
    expect(coinJoinAsked("w-2", undefined)).toBe(false);
    forgetWalletLocalState("w-1");
    expect(coinJoinAsked("w-1", undefined)).toBe(false);
  });

  it("a screen drawn before Home, More say, reads the status itself and keeps the mark", async () => {
    const noop = () => {};
    vi.stubGlobal("window", { HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const reads: string[] = [];
    const backend = { locale: "en-US", coinjoinStatus: async (id: string) => (reads.push(id), status({ state: "mixing" })) } as unknown as Backend;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const seen: boolean[] = [];
    const Probe = () => (seen.push(useCoinJoinAsked("w-1")), null);
    const root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: { addEventListener: noop, removeEventListener: noop }, addEventListener: noop, removeEventListener: noop } as unknown as Element);
    await act(async () => root.render(createElement(BackendContext.Provider, { value: backend }, createElement(QueryClientProvider, { client }, createElement(Probe)))));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(reads).toEqual(["w-1"]);
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
    expect(coinJoinAsked("w-1", undefined)).toBe(true);
    await act(async () => root.unmount());
    client.clear();
  });
});
