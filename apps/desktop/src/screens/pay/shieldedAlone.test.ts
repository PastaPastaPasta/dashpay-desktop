import { afterEach, describe, expect, it, vi } from "vitest";
import type { OutPoint, ShieldedActivity, ShieldedMoveOutcome, ShieldedSpendQuote, ShieldedStatus, SyncStatus, TxEstimate, Utxo } from "../../api/generated/types";
import { appError, WALLET_A } from "../../onboarding/testWorld";
import { resetShielded } from "../../shielded/flow";
import { forgetScanned } from "../../api/walletScanned";
import { FEE_ROOM, feeBeyondRoom } from "../giftCards/funding";
import { asideCovers, estimateAlone, forgetAsides, resetAsides, runAlone } from "./shieldedAlone";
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
  ({ outpoint: { txid: "ab".repeat(32), vout }, address: OWN, amount, spendable: true, confirmations: 0, instantLocked: false, chainLocked: false, receivedUnconfirmed: false, coinjoinDenominated: false, ...over }) as Utxo;
const withdrawal = (id: string, counterparty: string, direction = "selfTransfer", credits = "50200000000") => ({ id, kind: "withdrawal", direction, counterparty, credits }) as ShieldedActivity;
const outcome = (state: "done" | "pending" | "stopped" = "done", movedCredits = "0", address = OWN) =>
  ({ view: { id: null, to: "core", address, credits: "1", feeCredits: "1", movedCredits, leftCredits: "5", remainingCredits: "0", state }, balance: "1", stopped: state === "stopped" ? "shielded.spend_refused" : null, unresolved: null, pendingReason: null, record: null }) as unknown as ShieldedMoveOutcome;
const paid = { fee: 200_000, totalSent: AMOUNT, change: null, inputCount: 1 } as TxEstimate;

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
    spendUnconfirmedChange: vi.fn(async () => true),
    syncStatus: vi.fn(async () => ({ running: true, caughtUp: true, tipHeight: 2_000_000 }) as SyncStatus),
    walletScanHeight: vi.fn(async (): Promise<number | null> => 2_000_000),
    utxos: vi.fn(async () => [own, ...(lands[Math.min(read++, lands.length - 1)] ?? [])]),
    ...over,
  };
  const draft = { spendOnly: vi.fn(async (_coins: OutPoint[]) => undefined), estimate: vi.fn(async () => paid) };
  return { api, draft };
}
const said = (e: unknown) => `refused: ${(e as { code?: string }).code ?? "?"}`;
const noWait = () => Promise.resolve();
const plan = { credits: "50200000000", arrives: AMOUNT + FEE_ROOM, cost: 275_000, grant: { maxDuffs: 0, maxCredits: "1" }, alone: true as const };
const run = (w: ReturnType<typeof world>, p: Parameters<typeof runAlone>[4] = plan, until = Date.now() + 600_000) => runAlone(w.api, WALLET_A, w.draft, spec, p, "g", until, said, "Dash moved.", noWait);

afterEach(() => {
  resetShielded();
  resetAsides();
  forgetScanned();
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

describe("a wallet whose first scan is not done", () => {
  const behind = { walletScanHeight: vi.fn(async (): Promise<number | null> => 1_998_000) };
  const syncing = "The wallet is still syncing. Try again once it has finished.";

  it("moves nothing from Shielded, at the review or at Send, and says it is syncing", async () => {
    await expect(estimateAlone(world([], behind).api, WALLET_A, spec)).rejects.toMatchObject({ text: syncing });
    const w = world([], behind);
    await expect(run(w)).rejects.toMatchObject({ text: syncing, moved: false });
    expect(w.api.shieldedMove).not.toHaveBeenCalled();
    expect(asideCovers(WALLET_A, 1)).toBe(false);
  });

  it("still spends Dash an earlier move brought", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    await expect(run(world(), plan, 0)).rejects.toMatchObject({ moved: true });
    forgetScanned();
    const w = world([[landed]], behind);
    expect((await estimateAlone(w.api, WALLET_A, spec))?.fundedBy?.credits).toBeNull();
    await expect(run(w, { ...plan, credits: null as never })).resolves.toMatchObject({ cost: 0 });
  });
});

it("a removed wallet's moved Dash is forgotten, and no other wallet's", async () => {
  await expect(run(world(), plan, 0)).rejects.toMatchObject({ moved: true });
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
  forgetAsides("other");
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
  forgetAsides(WALLET_A);
  expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
});

describe("paying from Shielded alone", () => {
  it("stops waiting once the sync is off, and says a move whose outcome is not known apart", async () => {
    const known = "Nothing was paid. The Dash for this payment is in your Dash wallet or on its way there. It shows once the sync runs. Then pay again from your Dash wallet. To start the sync again, restart the app.";
    const may = "Nothing was paid. The Dash for this payment may be on its way to your Dash wallet. If it is, it shows once the sync runs. Look there before you pay again. If it is there, pay from your Dash wallet. To start the sync again, restart the app.";
    const paymentSync = vi.fn(async () => "stopped" as const);
    const off = async (over: object, lands: Utxo[][] = [], text = may) => {
      resetAsides();
      const w = world(lands, { paymentSync, ...over });
      await expect(run(w)).rejects.toMatchObject({ text, moved: true });
      expect(w.draft.spendOnly).not.toHaveBeenCalled();
      return w;
    };
    const pending = { shieldedMove: vi.fn(async () => outcome("pending")) };
    await off({}, [], known);
    // The payment after it counts on that Dash: it moves nothing, and says the same.
    const next = world([], { paymentSync });
    await expect(run(next)).rejects.toMatchObject({ text: known });
    expect(next.api.shieldedMove).not.toHaveBeenCalled();
    await off(pending);
    await off({ shieldedMove: vi.fn().mockRejectedValue(appError("platform.broadcast_unknown")) });
    // A part of it is there: the rest may be on its way. All of it is there: nothing is unknown.
    await off(pending, [[coin(1, 1_000)]]);
    await off(pending, [[coin(1, plan.arrives, { spendable: false })]], known);
    await off({ shieldedMove: vi.fn(async () => outcome("stopped", "5000")) }, [], "refused: ? To start the sync again, restart the app.");
  });

  it("spends the coins the move brought and no other", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const w = world([[], [landed]]);
    await expect(run(w)).resolves.toMatchObject({ estimate: paid, cost: 275_000 });
    expect(w.api.shieldedMove).toHaveBeenCalledExactlyOnceWith(WALLET_A, "core", plan.credits, "g", false, undefined, undefined, "payment");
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

  it("whose request was paid meanwhile says only that, not that nothing was paid", async () => {
    const w = world([[coin(0, AMOUNT + FEE_ROOM)]]);
    w.draft.estimate.mockRejectedValue(appError("uri.payment_request_paid"));
    await expect(run(w)).rejects.toMatchObject({ text: "refused: uri.payment_request_paid" });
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
    const ran = await run(next, shown!.fundedBy!);
    expect(ran).toMatchObject({ estimate: paid, cost: 0 });
    // Until it is signed or given up, no other payment counts on that Dash; given up, the next one does.
    expect((await estimateAlone(world([[landed]]).api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
    ran.release();
    expect((await estimateAlone(world([[landed]]).api, WALLET_A, spec))?.fundedBy?.credits).toBeNull();
    expect(next.api.shieldedMove).not.toHaveBeenCalled();
    expect(next.draft.spendOnly).toHaveBeenCalledWith([landed.outpoint]);
    // Paid: the next payment moves again.
    ran.spent();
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
    (await run(w)).release();
    expect((await estimateAlone(world([[landed]]).api, WALLET_A, spec))?.fundedBy?.credits).toBeNull();
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
    await expect(run(world([[]]), plan, Date.now() + 1_000)).rejects.toBeDefined();
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000 });
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });

  it("whose move got no answer and can't be found: nothing more moves until it is, or a quarter of an hour passed", async () => {
    const lost = world([], { shieldedMove: vi.fn().mockRejectedValue(appError("platform.broadcast_unknown")) });
    await expect(run(lost)).rejects.toMatchObject({ text: "refused: platform.broadcast_unknown Dash moved." });
    await expect(estimateAlone(world().api, WALLET_A, spec)).rejects.toMatchObject({ text: "refused: platform.broadcast_unknown Dash moved." });
    const again = world();
    await expect(run(again)).rejects.toMatchObject({ text: "refused: platform.broadcast_unknown Dash moved." });
    expect(again.api.shieldedMove).not.toHaveBeenCalled();
    // Another move made since could be the lost one: neither is taken. A payment to someone else is not.
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const since = [withdrawal("new", OWN), withdrawal("out", "yTheirs", "out"), withdrawal("old", "yOlder")];
    const unclear = world([[landed]], { shieldedHistory: vi.fn(async () => [withdrawal("newer", "yNewer"), ...since]) });
    await expect(estimateAlone(unclear.api, WALLET_A, spec)).rejects.toBeDefined();
    // Nor is the only move since, where it asked for another amount.
    const other = world([[landed]], { shieldedHistory: vi.fn(async () => [withdrawal("newer", OWN, "selfTransfer", "7000000000")]) });
    await expect(estimateAlone(other.api, WALLET_A, spec)).rejects.toBeDefined();
    const found = world([[landed]], { shieldedHistory: vi.fn(async () => since) });
    expect((await estimateAlone(found.api, WALLET_A, spec))?.fundedBy?.credits).toBeNull();
    resetAsides();
    await expect(run(lost)).rejects.toBeDefined();
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000 });
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });

  it("plans no second move while what the first one brought can't be read", async () => {
    await expect(run(world([[]]), plan, Date.now() + 1_000)).rejects.toBeDefined();
    const unread = world([], { utxos: vi.fn().mockRejectedValue(appError("internal")) });
    await expect(estimateAlone(unread.api, WALLET_A, spec)).rejects.toMatchObject({ code: "internal" });
    await expect(run(unread)).rejects.toMatchObject({ text: "refused: internal" });
    expect(unread.api.shieldedMove).not.toHaveBeenCalled();
  });

  it("counts a coin of it that was spent elsewhere as gone, not as still on its way", async () => {
    const half = (AMOUNT + FEE_ROOM) / 2;
    const [a, c] = [coin(0, half), coin(1, half)];
    const short = appError("send.amount_with_fee_exceeds_balance", { kind: "fee", fee: 192, available: AMOUNT });
    const w = world([[a, c]]);
    w.draft.estimate.mockRejectedValue(short);
    await expect(run(w, plan, Date.now() + 1_000)).rejects.toBeDefined();
    expect((await estimateAlone(world([[c]]).api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });

  it("takes the Dash that landed since a review that planned to move it again", async () => {
    await expect(run(world([[]]), plan, Date.now() + 1_000)).rejects.toBeDefined();
    const w = world([[coin(0, AMOUNT + FEE_ROOM)]]);
    await expect(run(w)).resolves.toMatchObject({ cost: 0 });
    expect(w.api.shieldedMove).not.toHaveBeenCalled();
  });

  it("with unconfirmed funds not to be spent, waits until its coins are final", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const w = world([[landed], [landed], [{ ...landed, instantLocked: true }]], { spendUnconfirmedChange: vi.fn(async () => false) });
    await run(w);
    expect(w.api.utxos).toHaveBeenCalledTimes(3);
    expect(w.draft.spendOnly).toHaveBeenCalledTimes(1);
  });
});

describe("two payments from Shielded at once", () => {
  /** A payment whose Dash moves to `address` and lands once `land` is called. */
  const waitingFor = (address: string, amount = AMOUNT + FEE_ROOM) => {
    let there = false;
    const landed = coin(address.length, amount, { address });
    const w = world([], { shieldedMove: vi.fn(async () => outcome("done", "0", address)), utxos: vi.fn(async () => (there ? [landed] : [])) });
    const tick = () => new Promise<void>((done) => setTimeout(done, 1));
    const paying = runAlone(w.api, WALLET_A, w.draft, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", tick);
    return { w, paying, landed, land: () => void (there = true) };
  };

  it("each waits for its own Dash and pays with it, whichever lands first", async () => {
    const a = waitingFor("yFirst");
    await vi.waitFor(() => expect(a.w.api.utxos).toHaveBeenCalled());
    const b = waitingFor("ySecond1");
    await vi.waitFor(() => expect(b.w.api.utxos).toHaveBeenCalled());
    b.land();
    const paidB = await b.paying;
    paidB.spent();
    a.land();
    await expect(a.paying).resolves.toMatchObject({ estimate: paid, cost: 275_000 });
    expect([a.w.draft.spendOnly.mock.calls, b.w.draft.spendOnly.mock.calls]).toEqual([[[[a.landed.outpoint]]], [[[b.landed.outpoint]]]]);
    expect([a.w.api.shieldedMove, b.w.api.shieldedMove].map((m) => m.mock.calls.length)).toEqual([1, 1]);
  });

  it("a second review counts none of the Dash the first one waits for", async () => {
    const a = waitingFor("yFirst");
    await vi.waitFor(() => expect(a.w.api.utxos).toHaveBeenCalled());
    expect(asideCovers(WALLET_A, 1_000_000)).toBe(false);
    expect((await estimateAlone(world([[a.landed]]).api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
    a.land();
    await a.paying;
  });

  it("one that gave its Dash up does not give up the next one's", async () => {
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const first = await run(world([[landed]]));
    first.release();
    await run(world([[landed]]), { ...plan, credits: null, cost: 0, grant: null });
    first.release();
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
  });

  it("only one takes the Dash an earlier move left", async () => {
    await expect(run(world([[]]), plan, Date.now() + 1_000)).rejects.toBeDefined();
    const left = { ...plan, credits: null, cost: 0, grant: null };
    const landed = coin(0, AMOUNT + FEE_ROOM);
    const [one, two] = [world([[landed]]), world([[landed]])];
    const ended = await Promise.allSettled([run(one, left), run(two, left)]);
    expect(ended.map((e) => e.status)).toEqual(["fulfilled", "rejected"]);
    expect(two.draft.spendOnly).not.toHaveBeenCalled();
    expect([one, two].flatMap((w) => w.api.shieldedMove.mock.calls)).toEqual([]);
  });
});

describe("a payment from Shielded that a lock cuts short", () => {
  const locked = appError("vault.locked");
  const landed = coin(0, AMOUNT + FEE_ROOM);
  /** The next payment, reviewed and paid after the unlock: it spends the Dash that moved, and moves none. */
  const nextPays = async () => {
    const next = world([[landed]]);
    const shown = await estimateAlone(next.api, WALLET_A, spec);
    expect(shown?.fundedBy?.credits).toBeNull();
    await run(next, shown!.fundedBy!);
    expect(next.draft.spendOnly).toHaveBeenCalledWith([landed.outpoint]);
    expect(next.api.shieldedMove).not.toHaveBeenCalled();
  };

  it("whose coins can't be read any more ends, and its Dash is the next one's", async () => {
    const w = world([], { utxos: vi.fn<() => Promise<Utxo[]>>().mockResolvedValueOnce([]).mockRejectedValue(locked) });
    await expect(run(w, plan, Date.now() + 5_000)).rejects.toMatchObject({ text: "Dash moved.", moved: true });
    expect(w.api.utxos).toHaveBeenCalledTimes(2);
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
    await nextPays();
  });

  it("and unlocked again before the next read gives its Dash up all the same", async () => {
    let cut = false;
    const w = world([[]]);
    const paying = runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", () => new Promise((done) => setTimeout(done, 1)));
    paying.catch(() => undefined);
    await vi.waitFor(() => expect(w.api.utxos).toHaveBeenCalled());
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
    cut = true;
    // At once: no review after the unlock counts it as another payment's.
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
    await expect(paying).rejects.toMatchObject({ text: "Dash moved.", moved: true });
    expect(w.draft.spendOnly).not.toHaveBeenCalled();
    await nextPays();
  });

  it("does not free the Dash the next one took meanwhile", async () => {
    let cut = false;
    const w = world([[]]);
    let read!: () => void;
    const reading = new Promise<void>((done) => (read = done));
    const paying = runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", () => reading);
    paying.catch(() => undefined);
    await vi.waitFor(() => expect(w.api.utxos).toHaveBeenCalled());
    cut = true;
    const next = await run(world([[landed]]), { ...plan, credits: null, cost: 0, grant: null });
    read();
    await expect(paying).rejects.toBeDefined();
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
    next.release();
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
  });

  it("while the Dash is still moving: nothing more moves until that move answered, then the next one spends it", async () => {
    let cut = false;
    let answer!: (o: ShieldedMoveOutcome) => void;
    const w = world([[]], { shieldedMove: vi.fn(() => new Promise<ShieldedMoveOutcome>((done) => (answer = done))) });
    const paying = runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", noWait);
    paying.catch(() => undefined);
    await vi.waitFor(() => expect(w.api.shieldedMove).toHaveBeenCalled());
    // Not cut: another payment moves its own.
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
    cut = true;
    const early = world();
    await expect(estimateAlone(early.api, WALLET_A, spec)).rejects.toMatchObject({ text: "Dash moved." });
    await expect(run(early)).rejects.toMatchObject({ text: "Dash moved." });
    expect(early.api.shieldedMove).not.toHaveBeenCalled();
    answer(outcome());
    await expect(paying).rejects.toMatchObject({ text: "Dash moved.", moved: true });
    await nextPays();
  });

  it("whose move answers late, lost, does not free the Dash the next one took meanwhile", async () => {
    let cut = false;
    let lose!: (e: unknown) => void;
    const w = world([[]], { shieldedMove: vi.fn(() => new Promise<ShieldedMoveOutcome>((_, fail) => (lose = fail))) });
    const paying = runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", noWait);
    paying.catch(() => undefined);
    await vi.waitFor(() => expect(w.api.shieldedMove).toHaveBeenCalled());
    cut = true;
    // The engine has its row before its answer.
    const next = await run(world([[landed]], { shieldedHistory: vi.fn(async () => [withdrawal("new", OWN), withdrawal("old", "yOlder")]) }), { ...plan, credits: null, cost: 0, grant: null });
    lose(appError("platform.broadcast_unknown"));
    await expect(paying).rejects.toMatchObject({ moved: true });
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(false);
    next.release();
    expect(asideCovers(WALLET_A, AMOUNT)).toBe(true);
  });

  it("whose move takes long to answer is not forgotten", async () => {
    let cut = false;
    const w = world([[]], { shieldedMove: vi.fn(() => new Promise<ShieldedMoveOutcome>(() => undefined)) });
    void runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", noWait);
    await vi.waitFor(() => expect(w.api.shieldedMove).toHaveBeenCalled());
    cut = true;
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000 });
    await expect(estimateAlone(world().api, WALLET_A, spec)).rejects.toMatchObject({ text: "Dash moved." });
  });

  it("before its move began moves nothing", async () => {
    const w = world();
    await expect(runAlone(w.api, WALLET_A, { ...w.draft, cut: () => true }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", noWait)).rejects.toMatchObject({ text: "refused: send.cancelled", moved: false });
    expect(w.api.shieldedMove).not.toHaveBeenCalled();
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });

  it("whose move was refused holds nothing", async () => {
    let cut = false;
    const w = world([], { shieldedMove: vi.fn(async () => ((cut = true), outcome("stopped"))) });
    await expect(runAlone(w.api, WALLET_A, { ...w.draft, cut: () => cut }, spec, plan, "g", Date.now() + 600_000, said, "Dash moved.", noWait)).rejects.toMatchObject({ moved: false });
    expect((await estimateAlone(world().api, WALLET_A, spec))?.fundedBy?.credits).not.toBeNull();
  });
});
