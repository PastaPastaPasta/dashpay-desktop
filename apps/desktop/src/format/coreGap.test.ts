import { describe, expect, it } from "vitest";
import type { Balances, CoinJoinStatus, Utxo } from "../api/generated/types";
import { coreGap, coreGapText } from "./spendable";

const balance = (unconfirmed = 0) => ({ confirmed: 0, unconfirmed, restoreHeld: 0 }) as unknown as Balances;
const status = (poolBalance: number) => ({ balances: { poolBalance } }) as unknown as CoinJoinStatus;
const coin = (amount: number, reserved: boolean, denominated = false) => ({ amount, reserved, userLocked: false, coinjoinDenominated: denominated }) as unknown as Utxo;

describe("coreGap", () => {
  it("names what Home's figure holds that the offer leaves out, in order, summing to the difference", () => {
    // Home 5.75 = offer 3.52 + 0.01 confirming + 2.22 in CoinJoin.
    expect(coreGap(575_000_000, 352_000_000, { balance: balance(1_000_000), status: status(222_000_000), coins: [] })).toEqual({ confirming: 1_000_000, coinjoin: 222_000_000, reserved: 0, other: 0 });
  });
  it("leaves out what Home shows in its own Mixed or Mixing row", () => {
    expect(coreGap(400, 300, { balance: balance(0), status: status(500), coins: [], elsewhere: 450 })).toEqual({ confirming: 0, coinjoin: 50, reserved: 0, other: 50 });
  });
  it("counts coins a prepared payment reserves, and never more than the difference", () => {
    expect(coreGap(1_000, 900, { balance: balance(30), status: undefined, coins: [coin(50, true), coin(500, true, true)] })).toEqual({ confirming: 30, coinjoin: 0, reserved: 50, other: 20 });
    expect(coreGap(1_000, 990, { balance: balance(500), status: status(500), coins: [] })).toEqual({ confirming: 10, coinjoin: 0, reserved: 0, other: 0 });
  });
  it("names no CoinJoin part when the offer already holds CoinJoin's coins; reads the balance's bucket while the status is unread", () => {
    expect(coreGap(1_000, 900, { balance: balance(0), status: status(500), coins: [coin(100, true)], coinjoinOffered: true })).toEqual({ confirming: 0, coinjoin: 0, reserved: 100, other: 0 });
    const withBucket = { ...balance(0), coinjoin: 60 } as Balances;
    expect(coreGap(1_000, 900, { balance: withBucket, status: undefined, coins: [] })).toEqual({ confirming: 0, coinjoin: 60, reserved: 0, other: 40 });
  });
  it("does not count a reserved coin that is also locked: it is in the locked bucket, not Home's figure", () => {
    expect(coreGap(1_000, 900, { balance: balance(0), status: undefined, coins: [{ ...coin(100, true), userLocked: true } as Utxo] })).toEqual({ confirming: 0, coinjoin: 0, reserved: 0, other: 100 });
  });
  it("is nothing when the offer is Home's figure or more, or a figure is unread", () => {
    expect(coreGap(1_000, 1_000, { balance: balance(5), status: undefined, coins: [] })).toBeNull();
    expect(coreGap(undefined, 1_000, { balance: balance(5), status: undefined, coins: [] })).toBeNull();
    expect(coreGap(1_000, null, { balance: balance(5), status: undefined, coins: [] })).toBeNull();
    expect(coreGap(1_000, 900, { balance: undefined, status: undefined, coins: [] })).toBeNull();
  });
});

describe("coreGapText", () => {
  it("says the parts in the fewest words, joined as Home joins them", () => {
    const f = (d: number) => (d / 1e8).toFixed(2);
    expect(coreGapText({ confirming: 200_000_000, coinjoin: 222_000_000, reserved: 0, other: 0 }, f)).toBe("2.00 confirming · 2.22 in CoinJoin");
    expect(coreGapText({ confirming: 0, coinjoin: 0, reserved: 1_000_000, other: 2_000_000 }, f)).toBe("0.01 reserved · 0.02 not usable here");
    expect(coreGapText(null, f)).toBeNull();
    // A part too small for the amounts shown is not said; a masked one is.
    expect(coreGapText({ confirming: 200_000_000, coinjoin: 0, reserved: 0, other: 3 }, f)).toBe("2.00 confirming");
    expect(coreGapText({ confirming: 3, coinjoin: 0, reserved: 0, other: 0 }, f)).toBeNull();
    expect(coreGapText({ confirming: 3, coinjoin: 0, reserved: 0, other: 0 }, () => "•••")).toBe("••• confirming");
  });
});
