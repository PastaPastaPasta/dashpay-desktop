import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoinJoinStatus, PurchaseIntent, PurchaseMove, ShieldedMoveOutcome, ShieldedSpendQuote, ShieldedStatus, TxEstimate } from "../../api/generated/types";
import { SHIELDED_CODES } from "../../api/pending";
import { appError, WALLET_A } from "../../onboarding/testWorld";
import { resetShielded } from "../../shielded/flow";
import { PayFundingRefused } from "../pay/model";
import type { DraftSpec } from "../pay/useDraft";
import { comingCovers, coveredWith, estimateFunded, FEE_ROOM, fundedEstimate, paymentShortfall, resetFunding, runFunding, sizeMove, SMALL_CHANGE } from "./funding";

const short = (needed: number, available: number) => ({ needed: BigInt(needed), available: BigInt(available), quoted: true });

/** A move's quote: `lost` duffs of what leaves Shielded never reach the Dash wallet, and its fee is 275,000 duffs. */
const quoteOf = (credits: string, lost = 0): ShieldedSpendQuote => ({
  credits,
  feeCredits: "275000500",
  totalCredits: String(BigInt(credits) + 275_000_500n),
  expectedDuffs: Math.max(0, Number(BigInt(credits) / 1000n) - lost),
  grant: { maxDuffs: 0, maxCredits: String(BigInt(credits) + 275_000_500n) },
  transitions: 1,
});

const INVOICE = 12_345_678;
const spec = (over: Partial<DraftSpec["recipient"] & { subtractFeeFromAmount: boolean }> = {}): DraftSpec => ({
  recipient: { address: "yInvoice", amount: INVOICE, subtractFeeFromAmount: false, label: null, message: null, ...over },
  more: [],
  source: { kind: "any" },
  fee: { kind: "recommended", targetBlocks: 6 },
  change: { kind: "auto" },
});
const ORDER: PurchaseIntent = { provider: "piggy", order: "42", duffs: INVOICE };
const noCoins = appError("send.amount_exceeds_balance", { kind: "duffs", needed: null, available: 0 });
const feeShort = (available: number) => appError("send.amount_with_fee_exceeds_balance", { kind: "fee", fee: 226, available });
const status = (over: Partial<ShieldedStatus> = {}) => ({ active: true, ready: true, spendsAvailable: true, balance: "125000000000", ...over }) as ShieldedStatus;
const paid: TxEstimate = { fee: 374, sizeBytes: 374, inputCount: 2, change: 1_600, totalSent: INVOICE, leftOver: 0, waitsForIncoming: false, spendsFullyMixed: false };
const mixing = (fullyMixed: number) => ({ state: "idle", balances: { fullyMixed } }) as unknown as CoinJoinStatus;
const moved = (state: "done" | "pending" | "stopped", movedCredits = "0") =>
  ({ view: { id: null, to: "core", address: "yOwn", credits: "1", feeCredits: "1", movedCredits, leftCredits: "5", remainingCredits: "0", state }, balance: "1", stopped: state === "stopped" ? "shielded.spend_refused" : null, unresolved: null, pendingReason: null, record: null }) as unknown as ShieldedMoveOutcome;

function api(over: Partial<Parameters<typeof estimateFunded>[0]> = {}) {
  return {
    shieldedStatus: vi.fn(async () => status()),
    shieldedMoveQuote: vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits, 190)),
    shieldedMove: vi.fn(async () => moved("done")),
    purchaseMoves: vi.fn(async (_w: string, _provider: string, _order: string): Promise<PurchaseMove[]> => []),
    stopPurchaseMoves: vi.fn(async (_w: string, _provider: string, _order: string) => null),
    coinjoinStatus: vi.fn(async () => mixing(0)),
    ...over,
  };
}

afterEach(() => {
  resetShielded();
  resetFunding();
  vi.useRealTimers();
});

describe("a payment's shortfall", () => {
  it("reads the amount against what the Dash wallet has, with the fee when the refusal names it", () => {
    expect(paymentShortfall(noCoins, INVOICE)).toEqual(short(INVOICE, 0));
    expect(paymentShortfall(appError("send.amount_exceeds_balance", { kind: "duffs", needed: 12_345_904, available: 5_000_000 }), INVOICE)).toEqual(short(12_345_904, 5_000_000));
    expect(paymentShortfall(feeShort(12_345_700), INVOICE)).toEqual(short(12_345_904, 12_345_700));
  });

  it("is none for any other refusal, or one that names no balance", () => {
    expect(paymentShortfall(appError("send.amount_with_fee_exceeds_balance", { kind: "fee", fee: 226, available: null }), 1_000)).toBeNull();
    expect(paymentShortfall(appError("send.insufficient_mixed_funds", { kind: "duffs", needed: null, available: 1 }), 1_000)).toBeNull();
    expect(paymentShortfall(appError("send.cancelled"), 1_000)).toBeNull();
    expect(paymentShortfall(new Error("offline"), 1_000)).toBeNull();
  });

  it("is covered by a Shielded balance that brings what is missing and the fee room", () => {
    expect(coveredWith(short(1_000_000, 400_000), 600_000 + FEE_ROOM)).toBe(true);
    expect(coveredWith(short(1_000_000, 400_000), 600_000 + FEE_ROOM - 1)).toBe(false);
    expect(coveredWith(short(1_000_000, 400_000), undefined)).toBe(false);
    expect(coveredWith(short(1_000_000, 400_000), null)).toBe(false);
  });

  it("does not count a small coin of the Dash wallet's: the payment is made without it", () => {
    expect(coveredWith(short(1_000_000, SMALL_CHANGE), 1_000_000 + FEE_ROOM - 1)).toBe(false);
    expect(coveredWith(short(1_000_000, SMALL_CHANGE), 1_000_000 + FEE_ROOM)).toBe(true);
    expect(coveredWith(short(1_000_000, SMALL_CHANGE + 1), 1_000_000 - SMALL_CHANGE - 1 + FEE_ROOM)).toBe(true);
  });
});

describe("sizing the move", () => {
  it("asks for the shortfall on top until what arrives covers the need", async () => {
    const shieldedMoveQuote = vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits, 190));
    const move = await sizeMove({ shieldedMoveQuote }, WALLET_A, 7_347_904n);
    expect(shieldedMoveQuote.mock.calls.map((c) => c[2])).toEqual(["7347904000", "7348094000"]);
    expect(shieldedMoveQuote.mock.calls.every((c) => c[0] === WALLET_A && c[1] === "core")).toBe(true);
    expect([move.duffs, move.quote.expectedDuffs]).toEqual([7_348_094, 7_347_904]);
  });

  it("takes the first quote when all of it arrives, or when the quote names no arrival", async () => {
    const whole = vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits));
    expect((await sizeMove({ shieldedMoveQuote: whole }, WALLET_A, 500_000n)).duffs).toBe(500_000);
    expect(whole).toHaveBeenCalledOnce();
    const unnamed = vi.fn(async (_w: string, _to: string, credits: string) => ({ ...quoteOf(credits), expectedDuffs: null }));
    expect((await sizeMove({ shieldedMoveQuote: unnamed }, WALLET_A, 500_000n)).duffs).toBe(500_000);
  });

  it("raises a move below the least one to it", async () => {
    const shieldedMoveQuote = vi.fn(async (_w: string, _to: string, credits: string) => {
      if (BigInt(credits) < 190_000_500n) throw appError(SHIELDED_CODES.belowMinimum, { kind: "number", value: 190_000_500 });
      return quoteOf(credits);
    });
    expect((await sizeMove({ shieldedMoveQuote }, WALLET_A, 4_000n)).duffs).toBe(190_001);
    expect(shieldedMoveQuote.mock.calls.map((c) => c[2])).toEqual(["4000000", "190001000"]);
  });

  it("gives the quote's refusal back when Shielded can't make the move, and stops after four quotes", async () => {
    const tooMany = appError(SHIELDED_CODES.tooManyNotes, { kind: "spendNotes", notes: 9, max: 6, most: "1000" });
    await expect(sizeMove({ shieldedMoveQuote: vi.fn().mockRejectedValue(tooMany) }, WALLET_A, 4_000n)).rejects.toBe(tooMany);
    const least = appError(SHIELDED_CODES.belowMinimum, { kind: "number", value: 1_000 });
    await expect(sizeMove({ shieldedMoveQuote: vi.fn().mockRejectedValue(least) }, WALLET_A, 4_000n)).rejects.toBe(least);
    const never = vi.fn(async (_w: string, _to: string, credits: string) => ({ ...quoteOf(credits), expectedDuffs: 0 }));
    await expect(sizeMove({ shieldedMoveQuote: never }, WALLET_A, 4_000n)).rejects.toThrow("could not be sized");
    expect(never).toHaveBeenCalledTimes(4);
  });
});

describe("the review of a payment the Shielded balance funds", () => {
  it("shows the amount, and as its fee what the move costs, the payment's fee and the room moved for it", () => {
    const move = { duffs: 7_348_094, quote: quoteOf("7348094000", 190) };
    const shown = fundedEstimate(INVOICE, short(12_345_904, 5_000_000), move, false);
    // The move: 275,001 duffs of fee (rounded up) and the 190 that never arrive; then 226, and 2,000.
    expect(shown.fee).toBe(275_001 + 190 + 226 + FEE_ROOM);
    expect(shown.totalSent).toBe(INVOICE);
    expect(shown.fundedBy).toEqual({ credits: "7348094000", arrives: 7_347_904, cost: 275_001 + 190, made: 0, grant: move.quote.grant });
    expect([shown.waitsForIncoming, shown.spendsFullyMixed, shown.change]).toEqual([false, false, null]);
  });

  it("counts all that lands beyond the payment in the fee, up to a small change", () => {
    // A move raised to the least one brings more than the payment lacks.
    const least = { duffs: INVOICE + FEE_ROOM + 1_190, quote: quoteOf(String((INVOICE + FEE_ROOM + 1_190) * 1000)) };
    expect(fundedEstimate(INVOICE, short(INVOICE, 0), least, false).fee).toBe(275_001 + FEE_ROOM + 1_190);
    // More Dash on its way than the payment takes: the rest is its fee, or comes back less a small change at most.
    const waiting = (beyond: number) => fundedEstimate(INVOICE, short(INVOICE, 0), null, false, INVOICE + beyond).fee;
    expect(waiting(SMALL_CHANGE)).toBe(SMALL_CHANGE);
    expect(waiting(90_000)).toBe(SMALL_CHANGE + FEE_ROOM);
  });

  it("shows a fee no choice of the coins that landed can pass", () => {
    // 900,000 and 40,000 held and 62,000 on its way: 900,000 + 62,000 pay a card of 955,000 with a fee of 7,000.
    expect(fundedEstimate(955_000, short(955_000, 940_000), null, false, 62_000).fee).toBeGreaterThanOrEqual(7_000);
    // A move in two parts, 900,000 and 3,000, beside a coin of 8,000: 900,000 + 8,000 pay 901,000.
    const parts = { duffs: 903_000, quote: { ...quoteOf("903000000"), transitions: 2 } };
    expect(fundedEstimate(901_000, short(901_000, 8_000), parts, false).fee - 275_001).toBeGreaterThanOrEqual(7_000);
  });

  it("moves the whole payment past a small coin the Dash wallet holds, and the fee leaves that coin out", async () => {
    const a = api({ shieldedMoveQuote: vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits)) });
    const shown = await estimateFunded(a, WALLET_A, spec(), appError("send.amount_exceeds_balance", { kind: "duffs", needed: null, available: 1_774 }), ORDER);
    expect(shown?.fundedBy?.arrives).toBe(INVOICE + FEE_ROOM);
    expect(shown?.fee).toBe(275_001 + FEE_ROOM);
  });

  it("is given where the Dash wallet is short and Shielded covers it, sized to what is missing", async () => {
    const shieldedMoveQuote = vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits, 190));
    const shown = await estimateFunded(api({ shieldedMoveQuote }), WALLET_A, spec(), feeShort(5_000_000), ORDER);
    expect(shieldedMoveQuote.mock.calls[0][2]).toBe(String((INVOICE + 226 - 5_000_000 + FEE_ROOM) * 1000));
    expect(shown?.fundedBy?.credits).toBe("7348094000");
    expect(shown?.totalSent).toBe(INVOICE);
  });

  it("is none for another refusal, a contact, a fee taken from the amount, or a Shielded balance that can't pay", async () => {
    const none = async (a: ReturnType<typeof api>, s: DraftSpec, refusal: unknown) => expect(await estimateFunded(a, WALLET_A, s, refusal, ORDER)).toBeNull();
    await none(api(), spec(), appError("send.dust_amount"));
    await none(api(), { ...spec(), recipient: { contact: "c", amount: INVOICE } as never }, noCoins);
    await none(api(), spec({ subtractFeeFromAmount: true }), noCoins);
    await none(api({ shieldedStatus: vi.fn(async () => null) }), spec(), noCoins);
    await none(api({ shieldedStatus: vi.fn(async () => status({ active: false })) }), spec(), noCoins);
    await none(api({ shieldedStatus: vi.fn(async () => status({ ready: false })) }), spec(), noCoins);
    await none(api({ shieldedStatus: vi.fn(async () => status({ spendsAvailable: false })) }), spec(), noCoins);
    await none(api({ shieldedStatus: vi.fn(async () => status({ balance: "12347677999" })) }), spec(), noCoins);
    await none(api({ shieldedStatus: vi.fn().mockRejectedValue(new Error("offline")) }), spec(), noCoins);
    const tooMany = appError(SHIELDED_CODES.tooManyNotes, { kind: "spendNotes", notes: 9, max: 6, most: "1000" });
    await none(api({ shieldedMoveQuote: vi.fn().mockRejectedValue(tooMany) }), spec(), noCoins);
    // A Dash wallet with coins whose mixing can't be read: the review could not say what it spends.
    await none(api({ coinjoinStatus: vi.fn().mockRejectedValue(new Error("offline")) }), spec(), feeShort(5_000_000));
    // No quote is asked of a balance that is not read as enough.
    const unasked = api({ shieldedStatus: vi.fn(async () => status({ balance: "1" })) });
    await none(unasked, spec(), noCoins);
    expect(unasked.shieldedMoveQuote).not.toHaveBeenCalled();
  });
});

describe("what a funded payment's review says of the Dash wallet's own coins", () => {
  it("says it spends fully mixed coins where the Dash wallet holds any: the payment takes all it can spend", async () => {
    const holds = api({ coinjoinStatus: vi.fn(async () => mixing(300_000)) });
    expect((await estimateFunded(holds, WALLET_A, spec(), feeShort(5_000_000), ORDER))?.spendsFullyMixed).toBe(true);
    expect((await estimateFunded(api(), WALLET_A, spec(), feeShort(5_000_000), ORDER))?.spendsFullyMixed).toBe(false);
  });

  it("asks nothing of a Dash wallet with nothing to spend", async () => {
    const a = api({ coinjoinStatus: vi.fn().mockRejectedValue(new Error("offline")) });
    expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.spendsFullyMixed).toBe(false);
    expect(a.coinjoinStatus).not.toHaveBeenCalled();
  });
});

describe("funding a payment", () => {
  const plan = { credits: "12347868000", arrives: 12_347_678, cost: 275_191, made: 0, grant: { maxDuffs: 0, maxCredits: "12622868500" } };
  const went = { estimate: paid, cost: 275_191 };
  const said = (e: unknown) => `refused: ${(e as { code?: string }).code ?? "?"}`;
  const noWait = () => Promise.resolve();

  it("moves once under the move's grant, then answers with the Dash wallet's own estimate once it can pay", async () => {
    const a = api();
    const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockRejectedValueOnce(feeShort(100)).mockResolvedValue(paid);
    const waits: number[] = [];
    await expect(runFunding(a, WALLET_A, estimate, spec(), plan, "move-grant", Date.now() + 600_000, said, ORDER, async (ms) => void waits.push(ms))).resolves.toEqual(went);
    expect(a.shieldedMove).toHaveBeenCalledExactlyOnceWith(WALLET_A, "core", "12347868000", "move-grant", false, undefined, ORDER);
    // Asked once before the move, then until it can pay.
    expect(estimate).toHaveBeenCalledTimes(4);
    expect(waits).toEqual([2_000, 2_000]);
  });

  it("waits for a move whose result is not known yet as for one that is done", async () => {
    const a = api({ shieldedMove: vi.fn(async () => moved("pending")) });
    const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockResolvedValue(paid);
    await expect(runFunding(a, WALLET_A, estimate, spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait)).resolves.toEqual(went);
  });

  it("says the move's refusal when nothing moved, and asks the Dash wallet nothing more", async () => {
    const refusal = appError(SHIELDED_CODES.poolTooSmall, { kind: "poolNotes", notes: 120, required: 250 });
    const estimate = vi.fn().mockRejectedValue(noCoins);
    const failed = runFunding(api({ shieldedMove: vi.fn().mockRejectedValue(refusal) }), WALLET_A, estimate, spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait);
    await expect(failed).rejects.toBeInstanceOf(PayFundingRefused);
    await expect(failed).rejects.toMatchObject({ text: "refused: shielded.pool_too_small" });
    expect(estimate).toHaveBeenCalledOnce();
    // A move that stopped before anything went is its refusal too.
    const stopped = runFunding(api({ shieldedMove: vi.fn(async () => moved("stopped")) }), WALLET_A, estimate, spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait);
    await expect(stopped).rejects.toMatchObject({ text: "refused: shielded.spend_refused" });
    // Nothing went, so nothing is on its way.
    expect(comingCovers(WALLET_A, short(INVOICE, 0))).toBe(false);
  });

  it("moves nothing where the Dash wallet can pay by now, or refuses the payment for another reason", async () => {
    const a = api();
    await expect(runFunding(a, WALLET_A, vi.fn().mockResolvedValue(paid), spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: 0 });
    const cancelled = appError("send.cancelled");
    await expect(runFunding(a, WALLET_A, vi.fn().mockRejectedValue(cancelled), spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait)).rejects.toBe(cancelled);
    expect(a.shieldedMove).not.toHaveBeenCalled();
  });

  it("gives up when the quote closes first, saying nothing was paid and where the Dash is", async () => {
    const estimate = vi.fn().mockRejectedValue(noCoins);
    const late = runFunding(api(), WALLET_A, estimate, spec(), plan, "g", Date.now() + 1_000, said, ORDER, noWait);
    await expect(late).rejects.toMatchObject({ text: "The payment could not be sent in time. Nothing was paid. The DASH for this card is in your Dash wallet now, or on its way there. Pay again to buy the card." });
    expect(estimate).toHaveBeenCalledTimes(2);
  });

  it("stops at a refusal that is no shortfall once the Dash moved, saying it and where the Dash is", async () => {
    const estimate = vi.fn().mockRejectedValueOnce(noCoins).mockRejectedValue(appError("send.cancelled"));
    const stopped = runFunding(api(), WALLET_A, estimate, spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait);
    await expect(stopped).rejects.toMatchObject({ text: expect.stringMatching(/^refused: send\.cancelled Nothing was paid\./) });
    expect(estimate).toHaveBeenCalledTimes(2);
  });

  it("stops once all of it is in and the Dash wallet is still short, and says the payment is confirmed again", async () => {
    // The fee came to more than the room moved for it.
    const feeAboveRoom = appError("send.amount_with_fee_exceeds_balance", { kind: "fee", fee: 2_500, available: 12_347_678 });
    const estimate = vi.fn().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockRejectedValue(feeAboveRoom);
    const waits: number[] = [];
    const stopped = runFunding(api(), WALLET_A, estimate, spec(), plan, "g", Date.now() + 600_000, said, ORDER, async (ms) => void waits.push(ms));
    await expect(stopped).rejects.toMatchObject({ text: "The DASH for this payment is in your Dash wallet now, and the payment needs to be confirmed again." });
    expect(waits).toEqual([2_000]);
  });

  it("counts what a move that stopped part way sent as on its way, and says what moved", async () => {
    const shieldedMoveQuote = vi.fn(async (_w: string, _to: string, credits: string) => quoteOf(credits));
    const a = api({ shieldedMove: vi.fn(async () => moved("stopped", "9000000000")), shieldedMoveQuote });
    const stopped = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait);
    await expect(stopped).rejects.toMatchObject({ text: expect.stringMatching(/Nothing was paid\. The DASH for this card is in your Dash wallet now, or on its way there/) });
    // 0.09 DASH is coming: the next payment takes the rest from Shielded, not all of it again.
    const next = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    expect(shieldedMoveQuote.mock.calls.map((c) => c[2])).toEqual([String((INVOICE + FEE_ROOM - 9_000_000) * 1000)]);
    expect(next?.fundedBy?.arrives).toBe(INVOICE + FEE_ROOM - 9_000_000);
  });

  it("counts a move handed off with no answer as on its way: the next payment moves nothing again", async () => {
    const a = api({ shieldedMove: vi.fn().mockRejectedValue(appError("platform.broadcast_unknown")) });
    const unknown = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), plan, "g", Date.now() + 600_000, said, ORDER, noWait);
    await expect(unknown).rejects.toMatchObject({ text: expect.stringMatching(/^refused: platform\.broadcast_unknown Nothing was paid\./) });
    expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBeNull();
  });

  describe("after a payment that did not wait its Dash out", () => {
    const leftWaiting = async (a = api()) => {
      await expect(runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), plan, "g", Date.now() + 1_000, said, ORDER, noWait)).rejects.toBeInstanceOf(PayFundingRefused);
      return a;
    };

    it("the next one waits for that Dash and moves nothing again: no move's cost in its fee, no move's grant", async () => {
      const a = await leftWaiting();
      const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
      expect(again?.fundedBy).toEqual({ credits: null, arrives: 0, cost: 0, made: 0, grant: null });
      expect(again?.fee).toBe(FEE_ROOM);
      expect(a.shieldedMoveQuote).not.toHaveBeenCalled();
      expect(comingCovers(WALLET_A, short(INVOICE, 0))).toBe(true);
      const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockResolvedValue(paid);
      await expect(runFunding(a, WALLET_A, estimate, spec(), again!.fundedBy!, null, Date.now() + 600_000, said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: 0 });
      expect(a.shieldedMove).toHaveBeenCalledOnce();
      // It arrived: a later shortfall is Shielded's to pay again.
      expect(comingCovers(WALLET_A, short(INVOICE, 0))).toBe(false);
      expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBe("12347868000");
    });

    it("a review made before that move does not move again either", async () => {
      // The plan of an estimate still in the cache names a move; the Dash on its way covers what is lacking.
      const a = await leftWaiting();
      const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockResolvedValue(paid);
      await expect(runFunding(a, WALLET_A, estimate, spec(), plan, "another-grant", Date.now() + 600_000, said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: 0 });
      expect(a.shieldedMove).toHaveBeenCalledOnce();
    });

    it("a payment that needs more than is on its way moves the rest alone", async () => {
      const a = await leftWaiting();
      const more = { ...spec(), recipient: { ...spec().recipient, amount: 2 * INVOICE } } as DraftSpec;
      // 2 × the invoice and the room, less the 12,347,678 coming; the quote loses 190 on the way.
      expect((await estimateFunded(a, WALLET_A, more, noCoins, ORDER))?.fundedBy?.credits).toBe(String((2 * INVOICE + FEE_ROOM - 12_347_678 + 190) * 1000));
    });

    it("what the Dash wallet can spend beyond what it had has arrived, and a quarter of an hour on nothing is coming", async () => {
      const a = await leftWaiting();
      // 5,000,000 of it are in: 7,347,678 are still coming.
      expect(comingCovers(WALLET_A, short(12_345_678, 5_000_000))).toBe(true);
      expect(comingCovers(WALLET_A, short(12_345_679, 5_000_000))).toBe(false);
      // All of it is in.
      expect(comingCovers(WALLET_A, short(12_347_679, 12_347_678))).toBe(false);
      vi.useFakeTimers({ now: Date.now() + 14 * 60_000 });
      expect(comingCovers(WALLET_A, short(INVOICE, 0))).toBe(true);
      vi.setSystemTime(Date.now() + 60_000);
      expect(comingCovers(WALLET_A, short(INVOICE, 0))).toBe(false);
      expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBe("12347868000");
    });
  });
});

describe("a payment whose app closed while its Dash moved", () => {
  const plan = { credits: "12347868000", arrives: 12_347_678, cost: 275_191, made: 0, grant: { maxDuffs: 0, maxCredits: "12622868500" } };
  const said = (e: unknown) => `refused: ${(e as { code?: string }).code ?? "?"}`;
  const noWait = () => Promise.resolve();
  const soon = () => Date.now() + 600_000;
  /** The engine: it keeps each move with its order, whatever the app does. `arriving`: whether the Dash wallet still waits for them. */
  const engine = () => {
    const kept: (PurchaseMove & Pick<PurchaseIntent, "provider" | "order">)[] = [];
    const a = api({
      shieldedMove: vi.fn(async (_w: string, _to: string, credits: string, _g: string, _c: boolean, _p?: number, purchase?: PurchaseIntent) => {
        if (purchase) kept.push({ ...purchase, brings: Number(BigInt(credits) / 1000n) - 190, arriving: true });
        return moved("done");
      }) as never,
      purchaseMoves: vi.fn(async (_w: string, provider: string, order: string) => kept.filter((m) => m.provider === provider && m.order === order).map(({ duffs, brings, arriving }) => ({ duffs, brings, arriving }))),
    });
    return { a, kept };
  };
  /** The move is made, the app closes before its Dash arrives, and opens again. */
  const closedOnItsMove = async () => {
    const e = engine();
    await expect(runFunding(e.a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), plan, "g", Date.now() + 1_000, said, ORDER, noWait)).rejects.toBeInstanceOf(PayFundingRefused);
    expect(e.a.shieldedMove).toHaveBeenCalledOnce();
    resetFunding();
    return e;
  };

  it("goes on with the move it made: nothing leaves Shielded again, at the review or at Send", async () => {
    const { a } = await closedOnItsMove();
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    expect(again?.fundedBy).toEqual({ credits: null, arrives: 0, cost: 0, made: 12_347_678, grant: null });
    const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockResolvedValue(paid);
    await expect(runFunding(a, WALLET_A, estimate, spec(), again!.fundedBy!, null, soon(), said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: 0 });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
  });

  it("moves nothing at Send where the review was made before the move was known", async () => {
    const { a } = await closedOnItsMove();
    const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(noCoins).mockResolvedValue(paid);
    await expect(runFunding(a, WALLET_A, estimate, spec(), plan, "g2", soon(), said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: 0 });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
  });

  it("is still found once a quarter of an hour passed", async () => {
    const { a } = await closedOnItsMove();
    vi.useFakeTimers({ now: Date.now() + 60 * 60_000 });
    expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBeNull();
  });

  it("takes no other purchase's move: not another order's or seller's of the same amount, nor this order's at another price", async () => {
    const { a } = await closedOnItsMove();
    for (const other of [{ ...ORDER, order: "43" }, { ...ORDER, provider: "ctx" }, { ...ORDER, duffs: INVOICE - 1 }])
      expect((await estimateFunded(a, WALLET_A, spec(), noCoins, other))?.fundedBy?.credits).toBe("12347868000");
  });

  it("moves only the rest where the move was cut off part way", async () => {
    const { a, kept } = await closedOnItsMove();
    kept[0].brings = 9_000_000;
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    expect(again?.fundedBy?.arrives).toBe(INVOICE + FEE_ROOM - 9_000_000);
    const estimate = vi.fn<(s: DraftSpec) => Promise<TxEstimate>>().mockRejectedValueOnce(noCoins).mockRejectedValueOnce(feeShort(9_000_000)).mockResolvedValue(paid);
    // What came first is not all of it: the payment waits for the rest too.
    await expect(runFunding(a, WALLET_A, estimate, spec(), again!.fundedBy!, "g2", soon(), said, ORDER, noWait)).resolves.toEqual({ estimate: paid, cost: again!.fundedBy!.cost });
    expect(a.shieldedMove).toHaveBeenCalledTimes(2);
    // The cut off move's own finish is given up before its rest is moved here.
    expect(a.stopPurchaseMoves).toHaveBeenLastCalledWith(WALLET_A, "piggy", "42");
    expect(vi.mocked(a.stopPurchaseMoves).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(a.shieldedMove).mock.invocationCallOrder[1]);
  });

  it("asks for a new review where the cut off move was finished on its own meanwhile", async () => {
    const { a, kept } = await closedOnItsMove();
    kept[0].brings = 9_000_000;
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    vi.mocked(a.stopPurchaseMoves).mockImplementationOnce(async () => (kept.push({ ...ORDER, brings: 3_347_678, arriving: true }), null));
    const finished = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), again!.fundedBy!, "g2", Date.now() + 1_000, said, ORDER, noWait);
    await expect(finished).rejects.toMatchObject({ text: "The payment changed. Review it again." });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
    expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBeNull();
  });

  it.each([
    ["its first part lands during the wait", [{ ...ORDER, brings: 9_000_000, arriving: false }]],
    ["its first part was refused for good", []],
  ])("asks for a new review where %s and the second was made on its own meanwhile", async (_, first) => {
    const { a, kept } = await closedOnItsMove();
    kept[0].brings = 9_000_000;
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    expect(again?.fundedBy?.credits).toBe(String((INVOICE + FEE_ROOM - 9_000_000 + 190) * 1000));
    vi.mocked(a.stopPurchaseMoves).mockImplementationOnce(async () => (kept.splice(0, 1, ...first, { ...ORDER, brings: 3_347_678, arriving: true }), null));
    const finished = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), again!.fundedBy!, "g2", Date.now() + 1_000, said, ORDER, noWait);
    await expect(finished).rejects.toMatchObject({ text: "The payment changed. Review it again." });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
  });

  it("asks for a new review where another part of the cut off move was made after the review, and a third is still missing", async () => {
    const { a, kept } = await closedOnItsMove();
    kept[0].brings = 5_000_000;
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    kept.push({ ...ORDER, brings: 4_000_000, arriving: true });
    const stale = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), again!.fundedBy!, "g2", Date.now() + 1_000, said, ORDER, noWait);
    await expect(stale).rejects.toMatchObject({ text: "The payment changed. Review it again." });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
    expect((await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.arrives).toBe(INVOICE + FEE_ROOM - 9_000_000);
  });

  it("moves again once Platform refused the move for good, or its Dash was spent elsewhere", async () => {
    const refused = await closedOnItsMove();
    refused.kept.length = 0;
    expect((await estimateFunded(refused.a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBe("12347868000");
    const spent = await closedOnItsMove();
    spent.kept[0].arriving = false;
    expect((await estimateFunded(spent.a, WALLET_A, spec(), noCoins, ORDER))?.fundedBy?.credits).toBe("12347868000");
  });

  it("asks for a new review where the move the review counted on was refused since", async () => {
    const { a, kept } = await closedOnItsMove();
    const again = await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER);
    expect(again?.fundedBy?.credits).toBeNull();
    kept.length = 0;
    const gone = runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), again!.fundedBy!, null, soon(), said, ORDER, noWait);
    await expect(gone).rejects.toMatchObject({ text: "The payment changed. Review it again." });
    expect(a.shieldedMove).toHaveBeenCalledOnce();
  });

  it("moves nothing while the engine's moves can't be read", async () => {
    const a = api({ purchaseMoves: vi.fn().mockRejectedValue(new Error("offline")) });
    expect(await estimateFunded(a, WALLET_A, spec(), noCoins, ORDER)).toBeNull();
    await expect(runFunding(a, WALLET_A, vi.fn().mockRejectedValue(noCoins), spec(), plan, "g", soon(), said, ORDER, noWait)).rejects.toThrow("offline");
    expect(a.shieldedMove).not.toHaveBeenCalled();
  });
});
