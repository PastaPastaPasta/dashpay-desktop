import { afterEach, describe, expect, it, vi } from "vitest";
import type { OutPoint, ShieldedActivity, ShieldedMoveOutcome, ShieldedSpendQuote, ShieldedStatus, TxEstimate, Utxo } from "../../api/generated/types";
import { appError, WALLET_A } from "../../onboarding/testWorld";
import { resetShielded } from "../../shielded/flow";
import { FEE_ROOM, feeBeyondRoom } from "../giftCards/funding";
import { asideCovers, asideSpent, estimateAlone, resetAsides, runAlone } from "./shieldedAlone";
import type { DraftSpec } from "./useDraft";

const AMOUNT = 50_000_000;
const OWN = "yOwn";
const spec: DraftSpec = {
  recipient: { address: "yProvider", amount: AMOUNT, subtractFeeFromAmount: false, label: null, message: null },
  more: [],
  source: { kind: "any" },
  fee: { kind: "recommended", targetBlocks: 6 },
  change: { kind: "auto" },
};
const quoteOf = (credits: string, transitions = 1): ShieldedSpendQuote => ({
  credits, feeCredits: "275000000", totalCredits: String(BigInt(credits) + 275_000_000n), expectedDuffs: Number(BigInt(credits) / 1000n),
  grant: { maxDuffs: 0, maxCredits: String(BigInt(credits) + 275_000_000n) }, transitions,
});
const coin = (vout: number, amount: number, over: Partial<Utxo> = {}) =>
  ({ outpoint: { txid: "ab".repeat(32), vout }, address: OWN, amount, spendable: true, receivedUnconfirmed: false, coinjoinDenominated: false, ...over }) as Utxo;
const withdrawal = (id: string, counterparty: string) => ({ id, kind: "withdrawal", counterparty }) as ShieldedActivity;
const outcome = (state: "done" | "stopped" = "done", movedCredits = "0") =>
  ({ view: { id: null, to: "core", address: OWN, credits: "1", feeCredits: "1", movedCredits, leftCredits: "5", remainingCredits: "0", state }, balance: "1", stopped: state === "stopped" ? "shielded.spend_refused" : null, unresolved: null, pendingReason: null, record: null }) as unknown as ShieldedMoveOutcome;
const paid = { fee: 2_000, totalSent: AMOUNT, change: null, inputCount: 1 } as TxEstimate;

/** The Dash wallet holds 9 DASH elsewhere; `lands` are the coins each read finds beside it. */
function world(lands: Utxo[][] = [], over: object = {}) {
  const own = coin(90, 900_000_000, { address: "yElsewhere" });
  let read = 0;
  const api = {
    shieldedStatus: vi.fn(async () => ({ active: true, ready: true, spendsAvailable: true, balance: "125000000000" }) as ShieldedStatus),
    shieldedMoveQuote: vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits)),
    shieldedMove: vi.fn(async () => outcome()),
    coinjoinStatus: vi.fn(),
    shieldedHistory: vi.fn(async () => [withdrawal("old", "yOlder")]),
    utxos: vi.fn(async () => [own, ...(lands[Math.min(read++, lands.length - 1)] ?? [])]),
    ...over,
  };
  const draft = { spendOnly: vi.fn(async (_coins: OutPoint[]) => undefined), estimate: vi.fn(async () => paid) };
  return { api, draft };
}
const said = (e: unknown) => `refused: ${(e as { code?: string }).code ?? "?"}`;
const noWait = () => Promise.resolve();
const plan = { credits: "50002000000", arrives: AMOUNT + FEE_ROOM, cost: 275_000, grant: { maxDuffs: 0, maxCredits: "1" }, alone: true as const };
const run = (w: ReturnType<typeof world>, p: Parameters<typeof runAlone>[4] = plan, until = Date.now() + 600_000) => runAlone(w.api, WALLET_A, w.draft, spec, p, "g", until, said, "Dash moved.", noWait);

afterEach(() => {
  resetShielded();
  resetAsides();
  vi.useRealTimers();
});

describe("the review of a payment from Shielded alone", () => {
  it("moves all of it, whatever the Dash wallet holds, and never says mixed coins are spent", async () => {
    const { api } = world();
    const shown = await estimateAlone(api, WALLET_A, spec);
    expect(shown?.fundedBy).toMatchObject({ credits: String((AMOUNT + FEE_ROOM) * 1000), arrives: AMOUNT + FEE_ROOM, alone: true });
    expect([shown?.fee, shown?.spendsFullyMixed]).toEqual([275_000 + FEE_ROOM, false]);
    expect(api.coinjoinStatus).not.toHaveBeenCalled();
  });

  it("brings the fee of every coin the move lands as", async () => {
    const { api } = world([], { shieldedMoveQuote: vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits, 20)) });
    expect((await estimateAlone(api, WALLET_A, spec))?.fundedBy?.arrives).toBe(AMOUNT + FEE_ROOM + feeBeyondRoom(20));
  });

  it("is none where Shielded can't pay all of it", async () => {
    expect(await estimateAlone(world([], { shieldedMoveQuote: vi.fn().mockRejectedValue(appError("shielded.insufficient_funds")) }).api, WALLET_A, spec)).toBeNull();
    expect(await estimateAlone(world([], { shieldedStatus: vi.fn(async () => null) }).api, WALLET_A, spec)).toBeNull();
  });
});

describe("paying from Shielded alone", () => {
  it("spends the coins the move brought and no other", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const w = world([[], [landed]]);
    await expect(run(w)).resolves.toEqual({ estimate: paid, cost: 275_000 });
    expect(w.api.shieldedMove).toHaveBeenCalledExactlyOnceWith(WALLET_A, "core", plan.credits, "g", false);
    expect(w.draft.spendOnly).toHaveBeenCalledExactlyOnceWith([landed.outpoint]);
    // Held to its coins before it is estimated.
    expect(w.draft.spendOnly.mock.invocationCallOrder[0]).toBeLessThan(w.draft.estimate.mock.invocationCallOrder[0]);
  });

  it("leaves out a coin someone else sent that is not confirmed", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const foreign = coin(1, AMOUNT, { receivedUnconfirmed: true });
    const w = world([], { utxos: vi.fn<() => Promise<Utxo[]>>().mockResolvedValueOnce([foreign]).mockResolvedValue([foreign, landed]) });
    await run(w);
    expect(w.draft.spendOnly.mock.calls).toEqual([[[landed.outpoint]]]);
  });

  it("waits for a later part's coin while the first ones fall short of the fee", async () => {
    const [a, c] = [coin(0, AMOUNT), coin(1, FEE_ROOM)];
    const w = world([[a], [a, c]]);
    w.draft.estimate.mockRejectedValueOnce(appError("send.amount_with_fee_exceeds_balance", { kind: "fee", fee: 192, available: AMOUNT }));
    await expect(run(w)).resolves.toMatchObject({ cost: 275_000 });
    expect(w.draft.spendOnly).toHaveBeenLastCalledWith([a.outpoint, c.outpoint]);
  });

  it("moves nothing when the kept moves can't be read first, or Shielded refuses", async () => {
    const unread = world([], { shieldedHistory: vi.fn().mockRejectedValue(appError("internal")) });
    await expect(run(unread)).rejects.toMatchObject({ text: "refused: internal" });
    expect(unread.api.shieldedMove).not.toHaveBeenCalled();
    const refused = world([], { shieldedMove: vi.fn(async () => outcome("stopped")) });
    await expect(run(refused)).rejects.toMatchObject({ text: "refused: shielded.spend_refused" });
    expect(asideCovers(WALLET_A, 1)).toBe(false);
  });

  it("that did not wait its Dash out: the next one spends that Dash and moves nothing", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const late = world([[]]);
    await expect(run(late, plan, Date.now() + 1_000)).rejects.toMatchObject({ text: "The payment could not be sent in time. Dash moved." });
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
    const next = world([[landed]]);
    const shown = await estimateAlone(next.api, WALLET_A, spec);
    expect(shown?.fundedBy).toMatchObject({ credits: null, cost: 0, grant: null, alone: true });
    await expect(run(next, shown!.fundedBy!)).resolves.toEqual({ estimate: paid, cost: 0 });
    expect(next.api.shieldedMove).not.toHaveBeenCalled();
    expect(next.draft.spendOnly).toHaveBeenCalledWith([landed.outpoint]);
    // Paid: the next payment moves again.
    asideSpent(WALLET_A);
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });

  it("whose move got no answer: the next one waits for that Dash and moves nothing", async () => {
    const kept = [withdrawal("new", OWN), withdrawal("old", "yOlder")];
    const lost = world([], {
      shieldedMove: vi.fn().mockRejectedValue(appError("platform.broadcast_unknown")),
      shieldedHistory: vi.fn().mockResolvedValueOnce(kept.slice(1)).mockResolvedValue(kept),
    });
    await expect(run(lost)).rejects.toMatchObject({ text: "refused: platform.broadcast_unknown Dash moved." });
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const next = world([[landed]]);
    const shown = await estimateAlone(next.api, WALLET_A, spec);
    expect(shown?.fundedBy?.credits).toBeNull();
    await run(next, shown!.fundedBy!);
    expect(next.draft.spendOnly).toHaveBeenCalledWith([landed.outpoint]);
  });

  it("forgets Dash that landed and was spent by another payment, or that never came", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const w = world([[landed]]);
    await run(w);
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
    await expect(run(world([[]]), plan, Date.now() + 1_000)).rejects.toBeDefined();
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000 });
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });
});
