import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Backend } from "../../api/backend";
import type { NetworkInfo, TxEstimate, Utxo } from "../../api/generated/types";
import { BackendContext } from "../../api/queries";
import { WALLET_A } from "../../onboarding/testWorld";
import { resetShielded } from "../../shielded/flow";
import { FEE_ROOM } from "../giftCards/funding";
import { useChosenFunds } from "./payFunds";
import { asideCovers, resetAsides } from "./shieldedAlone";
import type { DraftApi, DraftSpec } from "./useDraft";

const AMOUNT = 50_000_000;
const SPEC: DraftSpec = {
  recipient: { address: "yMerchant", amount: AMOUNT, subtractFeeFromAmount: false, label: null, message: null },
  more: [],
  source: { kind: "any" },
  fee: { kind: "recommended", targetBlocks: 6 },
  change: { kind: "auto" },
};
const network = { dirName: "testnet", kind: "testnet", unitName: "tDASH", unitAtom: "tduff" } as unknown as NetworkInfo;
const own = { fee: 192, totalSent: AMOUNT, change: null, inputCount: 1 } as TxEstimate;

/** A Shielded balance of 1.25 DASH, and a move whose coin lands once `land` is called. */
function world() {
  let landed = false;
  const coin = { outpoint: { txid: "ab".repeat(32), vout: 0 }, address: "yMoved", amount: AMOUNT + FEE_ROOM, spendable: true, receivedUnconfirmed: false, confirmations: 1, instantLocked: true, chainLocked: false } as Utxo;
  const b = {
    locale: "en",
    shieldedStatus: async () => ({ active: true, ready: true, spendsAvailable: true, balance: "125000000000" }),
    shieldedMoveQuote: async (_w: string, _to: string, credits: string) => ({ credits, feeCredits: "275000000", totalCredits: String(BigInt(credits) + 275_000_000n), expectedDuffs: Number(BigInt(credits) / 1000n), grant: { maxDuffs: 0, maxCredits: credits }, transitions: 1 }),
    shieldedMove: async () => ({ view: { id: null, to: "core", address: "yMoved", credits: "1", feeCredits: "1", movedCredits: "0", leftCredits: "5", remainingCredits: "0", state: "done" }, balance: "1", stopped: null, unresolved: null, pendingReason: null, record: null }),
    shieldedHistory: async () => [],
    spendUnconfirmedChange: async () => true,
    utxos: async () => (landed ? [coin] : []),
  };
  return { b: b as unknown as Backend, land: () => void (landed = true) };
}

let root: ReturnType<typeof createRoot> | null = null;
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = new QueryClient();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  client.clear();
  resetAsides();
  resetShielded();
  vi.unstubAllGlobals();
});

/** A payment confirmed from its page, which closes while the Dash is on its way. */
async function closedWhileWaiting(prepare: DraftApi["prepare"], estimate: DraftApi["estimate"] = async () => own) {
  const w = world();
  const base = { estimate, prepare, broadcast: async () => ({ txid: "cd".repeat(32) }), spendOnly: async () => undefined } as unknown as DraftApi;
  let draft!: DraftApi;
  function Page() {
    draft = useChosenFunds(WALLET_A, base, network, 0, "Dash moved.", "shielded");
    return null;
  }
  const noop = () => {};
  const doc = { addEventListener: noop, removeEventListener: noop };
  root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
  await act(async () => root!.render(createElement(QueryClientProvider, { client }, createElement(BackendContext, { value: w.b }, createElement(Page)))));
  const shown = await draft.estimate(SPEC);
  const funding = draft.funding!(shown, SPEC)!;
  w.land();
  const running = funding.run("grant");
  running.catch(() => undefined);
  await act(async () => root!.unmount());
  root = null;
  await running;
  return { draft, funding };
}

it("a payment whose page closed keeps its Dash until it is signed", async () => {
  const during: boolean[] = [];
  const { draft } = await closedWhileWaiting(async () => {
    during.push(asideCovers(WALLET_A, AMOUNT));
    throw new Error("refused");
  });
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
  await expect(draft.prepare(SPEC, "grant")).rejects.toThrow("refused");
  expect(during).toEqual([false]);
  // Refused: the next payment may use it.
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
});

it("a payment that stops before it is signed gives its Dash to the next one", async () => {
  const { funding } = await closedWhileWaiting(async () => Promise.reject(new Error("unused")));
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
  funding.giveUp!();
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
});

it("a payment refused while it waits says why in a payment's words", async () => {
  let paid = false;
  const estimate = async () => {
    if (paid) throw { code: "uri.payment_request_paid", message: "engine words", data: null };
    paid = true;
    return own;
  };
  await expect(closedWhileWaiting(async () => Promise.reject(new Error("unused")), estimate)).rejects.toMatchObject({ text: "A payment for this request was already started from this wallet. Check Activity." });
});
