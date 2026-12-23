import { describe, expect, it } from "vitest";
import { FEE_ROOM } from "../giftCards/funding";
import { fundsRows, payFunds, type FundsChoice } from "./payFunds";

const DASH = 100_000_000;
const funds = (choice: FundsChoice, own: number | undefined, reach: number | null | undefined, joined = true) => payFunds({ choice, own, reach, offered: true, joined });

describe("which balance pays", () => {
  it("left to the wallet: Shielded where it pays all of it, else the Dash wallet, else both", () => {
    const f = funds("auto", 3 * DASH, 2 * DASH);
    expect(f.available).toBe(5 * DASH);
    expect(f.from(DASH)).toBe("shielded");
    expect(f.from(2 * DASH - FEE_ROOM)).toBe("shielded");
    expect(f.from(2 * DASH)).toBe("core");
    expect(f.from(4 * DASH)).toBe("both");
    expect(f.from(5 * DASH + 1)).toBeNull();
    expect([f.short(5 * DASH), f.short(5 * DASH + 1)]).toEqual([false, true]);
  });

  it("picked: that balance alone", () => {
    const shielded = funds("shielded", 3 * DASH, 2 * DASH);
    expect([shielded.available, shielded.from(DASH), shielded.from(2.5 * DASH), shielded.short(2.5 * DASH)]).toEqual([2 * DASH, "shielded", null, true]);
    const core = funds("core", 3 * DASH, 2 * DASH);
    expect([core.available, core.from(DASH), core.from(4 * DASH), core.short(4 * DASH)]).toEqual([3 * DASH, "core", null, true]);
  });

  it("while CoinJoin runs, one balance or the other, never both", () => {
    const f = funds("auto", 3 * DASH, 2 * DASH, false);
    expect([f.available, f.from(DASH), f.from(2.5 * DASH), f.from(4 * DASH), f.short(4 * DASH)]).toEqual([3 * DASH, "shielded", "core", null, true]);
  });

  it("refuses and names nothing while a balance it needs is unread", () => {
    const unread = funds("auto", DASH, undefined);
    expect([unread.short(2 * DASH), unread.from(0.5 * DASH)]).toEqual([false, null]);
    expect(funds("core", DASH, undefined).from(0.5 * DASH)).toBe("core");
    expect(funds("shielded", DASH, undefined).available).toBeUndefined();
    expect(funds("auto", undefined, DASH).available).toBeUndefined();
  });

  it("counts Dash an earlier move brought", () => {
    const f = payFunds({ choice: "shielded", own: 0, reach: 0, offered: true }, { alone: (duffs) => duffs <= DASH, joined: () => false });
    expect([f.short(DASH), f.from(DASH), f.short(DASH + 1)]).toEqual([false, "shielded", true]);
    const joined = { alone: () => false, joined: (duffs: number) => duffs <= DASH };
    const both = payFunds({ choice: "auto", own: 0, reach: 0, offered: true }, joined);
    expect([both.short(DASH), both.from(DASH)]).toEqual([false, "both"]);
    const shielded = payFunds({ choice: "shielded", own: 0, reach: 0, offered: true }, joined);
    expect([shielded.short(DASH), shielded.from(DASH)]).toEqual([true, null]);
  });
});

describe("From's tiles", () => {
  const core = { label: "Dash wallet", balance: "3", reason: null };
  const amount = (duffs: number) => String(duffs / DASH);

  it("are the choice left to the wallet, Shielded and the Dash wallet, the first saying what pays", () => {
    const rows = fundsRows(funds("auto", 3 * DASH, 2 * DASH), core, amount, DASH);
    expect(rows.map((r) => [r.source, r.label, r.balance, r.detail])).toEqual([
      ["auto", "Any balance", "5", "Comes from your Shielded balance."],
      ["shielded", "Shielded balance", "2", undefined],
      ["core", "Dash wallet", "3", undefined],
    ]);
    expect(fundsRows(funds("auto", 3 * DASH, 2 * DASH), core, amount, 4 * DASH)[0].detail).toBe("Comes from your Shielded balance and Dash wallet.");
    expect(fundsRows(funds("auto", 3 * DASH, 2 * DASH), core, amount, null)[0].detail).toBeUndefined();
  });

  it("give the first one what it would pay while CoinJoin runs, whatever is picked", () => {
    for (const choice of ["auto", "shielded", "core"] as const) expect(fundsRows(funds(choice, 3 * DASH, 2 * DASH, false), core, amount, DASH)[0].balance).toBe("3");
  });

  it("say what the first one would take, whatever is picked", () => {
    for (const choice of ["auto", "shielded", "core"] as const) expect(fundsRows(funds(choice, 3 * DASH, 2 * DASH), core, amount, DASH)[0].detail).toBe("Comes from your Shielded balance.");
  });

  it("keep the first one's figure whatever is picked, and say why an empty Shielded can't pay", () => {
    const rows = fundsRows(funds("core", 3 * DASH, null), core, amount, DASH);
    expect(rows[0].balance).toBe("3");
    expect(rows[1].reason).not.toBeNull();
  });

  it("are the Dash wallet's alone where Shielded is not offered", () => {
    expect(fundsRows({ ...funds("auto", DASH, null), offered: false }, core, amount, DASH)).toEqual([{ ...core, source: "core" }]);
  });
});
