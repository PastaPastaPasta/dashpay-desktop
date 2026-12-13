import { describe, expect, it } from "vitest";
import type { Balances, Utxo } from "../api/generated/types";
import type { CoinJoinMoney } from "../payments/coinJoinMoney";
import { coreGap, coreGapParts, coreGapText } from "./spendable";

const COIN = 100_000_000;
const balance = (unconfirmed = 0) => ({ confirmed: 0, unconfirmed, restoreHeld: 0 }) as unknown as Balances;
const cj = (duffs: number, inHomeDash = true): CoinJoinMoney => ({ duffs, free: 0, held: duffs, inHomeDash });
const coin = (amount: number, reserved: boolean, denominated = false) => ({ amount, reserved, userLocked: false, coinjoinDenominated: denominated }) as unknown as Utxo;
const fmt = (d: number) => (d / COIN).toFixed(d < COIN / 100 ? 4 : 2);

describe("coreGap", () => {
  it("names where Home's Dash money the offer leaves out is: confirming, then in CoinJoin", () => {
    // The judge's wallet: Home 7.91 = Send 5.68 + 0.01 confirming + 2.22 in CoinJoin.
    expect(coreGap(791_000_000, 568_000_000, { balance: balance(1_000_000), coins: [], coinjoin: cj(222_000_000) })).toEqual({ confirming: 1_000_000, coinjoin: 222_000_000, reserved: 0 });
  });
  it("says no CoinJoin part where Home shows CoinJoin's money in its own rows (mixing, or a window)", () => {
    expect(coreGap(5 * COIN, 4 * COIN, { balance: balance(0), coins: [], coinjoin: cj(2 * COIN, false) })).toBeNull();
  });
  it("says CoinJoin's one full figure, even where the offer spends part of it (a pointer, not a subtraction)", () => {
    // Send takes the CoinJoin account's denominations while mixing is idle: Home 7.91, Send 6.65; CoinJoin holds 3.19.
    expect(coreGap(791_000_000, 665_000_000, { balance: balance(0), coins: [], coinjoin: cj(319_000_000) })).toEqual({ confirming: 0, coinjoin: 319_000_000, reserved: 0 });
  });
  it("says a reserve beside the CoinJoin pointer, which takes nothing from it", () => {
    // Home 7.91, Send 6.65, CoinJoin 3.19, 0.50 reserved: both said.
    expect(coreGap(791_000_000, 665_000_000, { balance: balance(0), coins: [coin(50_000_000, true)], coinjoin: cj(319_000_000) })).toEqual({ confirming: 0, coinjoin: 319_000_000, reserved: 50_000_000 });
  });
  it("says nothing of CoinJoin when the offer is Home's Dash but for what is confirming", () => {
    expect(coreGap(791_000_000, 790_000_000, { balance: balance(1_000_000), coins: [], coinjoin: cj(319_000_000) })).toEqual({ confirming: 1_000_000, coinjoin: 0, reserved: 0 });
  });
  it("says a reserve only when it would show in the figure's own last digit", () => {
    // 0.0004 under a 30.19 figure (two decimals): not said; the figure and Max already hold it.
    expect(coreGap(3_020_000_000, 3_019_000_000, { balance: balance(0), coins: [coin(40_000, true)], coinjoin: null })).toBeNull();
    expect(coreGap(3_020_000_000, 3_018_000_000, { balance: balance(0), coins: [coin(2_000_000, true)], coinjoin: null })).toEqual({ confirming: 0, coinjoin: 0, reserved: 2_000_000 });
    // Under a figure below one coin (four decimals) the same 0.0004 shows.
    expect(coreGap(50_000_000, 49_960_000, { balance: balance(0), coins: [coin(40_000, true)], coinjoin: null })).toEqual({ confirming: 0, coinjoin: 0, reserved: 40_000 });
  });
  it("says nothing of what no reported bucket accounts for", () => {
    expect(coreGap(5 * COIN, 3 * COIN, { balance: balance(0), coins: [], coinjoin: null })).toBeNull();
    expect(coreGap(5 * COIN, 3 * COIN, { balance: balance(COIN), coins: [], coinjoin: null })).toEqual({ confirming: COIN, coinjoin: 0, reserved: 0 });
  });
  it("is null when the offer is Home's whole figure or a figure is unread", () => {
    expect(coreGap(5, 5, { balance: balance(0), coins: [], coinjoin: null })).toBeNull();
    expect(coreGap(undefined, 5, { balance: balance(0), coins: [], coinjoin: null })).toBeNull();
    expect(coreGap(5, null, { balance: balance(0), coins: [], coinjoin: null })).toBeNull();
  });
});

describe("coreGapParts and coreGapText", () => {
  it("name each part, in Home's amounts, never \"not usable here\"", () => {
    const gap = { confirming: 20_000_000, coinjoin: 222_000_000, reserved: 0 };
    expect(coreGapParts(gap, fmt)).toEqual([
      { kind: "confirming", text: "0.20 confirming" },
      { kind: "coinjoin", text: "2.22 in CoinJoin" },
    ]);
    expect(coreGapText(gap, fmt)).toBe("0.20 confirming · 2.22 in CoinJoin");
  });
  it("drop a part that reads as zero, keep a masked one", () => {
    expect(coreGapText({ confirming: 1, coinjoin: 0, reserved: 0 }, () => "0.00")).toBeNull();
    expect(coreGapText({ confirming: 1, coinjoin: 0, reserved: 0 }, () => "•••")).toBe("••• confirming");
  });
});
