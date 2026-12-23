import { describe, expect, it } from "vitest";
import { swapFunds } from "./funds";

const nothing = () => false;

describe("what a swap can spend", () => {
  it("is the Dash wallet and what Shielded brings", () => {
    const both = swapFunds(5_000_000, 7_000_000, nothing);
    expect([both.available, both.shielded]).toEqual([12_000_000, true]);
    expect([both.short(12_000_000), both.short(12_000_001)]).toEqual([false, true]);
  });

  it("is the Dash wallet alone where Shielded can't pay", () => {
    const own = swapFunds(5_000_000, null, nothing);
    expect([own.available, own.shielded]).toEqual([5_000_000, false]);
    expect([own.short(5_000_000), own.short(5_000_001)]).toEqual([false, true]);
  });

  it("refuses no amount while either balance is unread", () => {
    expect(swapFunds(5_000_000, undefined, nothing).short(6_000_000)).toBe(false);
    const unread = swapFunds(undefined, 7_000_000, nothing);
    expect([unread.available, unread.short(1)]).toEqual([undefined, false]);
  });

  it("refuses no amount that Dash on its way from Shielded covers", () => {
    expect(swapFunds(0, null, (duffs) => duffs <= 3_000_000).short(3_000_000)).toBe(false);
    expect(swapFunds(0, null, (duffs) => duffs <= 3_000_000).short(3_000_001)).toBe(true);
  });
});
