import { describe, expect, it } from "vitest";
import { AMOUNT_FIT_FLOOR, fittedPx, fittedSize, keyed, scalable, scaleDown, stepDown } from "./AmountInput";

describe("the amount keypad", () => {
  it("types digits and one decimal point", () => {
    expect(keyed("", "5", false)).toBe("5");
    expect(keyed("12", "3", false)).toBe("123");
    expect(keyed("", ".", false)).toBe("0.");
    expect(keyed("1.", ".", false)).toBe("1.");
    expect(keyed("1.2", ".", false)).toBe("1.2");
  });

  it("drops a lone leading zero", () => {
    expect(keyed("0", "5", false)).toBe("5");
    expect(keyed("0.", "5", false)).toBe("0.5");
  });

  it("deletes the last character, or a whole selection", () => {
    expect(keyed("1.25", "delete", false)).toBe("1.2");
    expect(keyed("", "delete", false)).toBe("");
    expect(keyed("1.25", "delete", true)).toBe("");
  });

  it("replaces a whole selection with the key", () => {
    expect(keyed("1.25", "7", true)).toBe("7");
    expect(keyed("1.25", ".", true)).toBe("0.");
  });
});

describe("an amount that runs past its room after the unit", () => {
  const fits = { scrollWidth: 80, clientWidth: 100 };
  const over = { scrollWidth: 120, clientWidth: 100 };
  it("takes the next size, and the one after, never past the smallest", () => {
    expect(stepDown("l", over, fits)).toBe("s");
    expect(stepDown("s", over, fits)).toBe("xs");
    expect(stepDown("xs", over, over)).toBeNull();
    expect(stepDown("l", fits, fits)).toBeNull();
  });

  it("takes a step for a cut placeholder, which only the sizer's copy reports", () => {
    expect(stepDown("s", fits, { scrollWidth: 101, clientWidth: 100 })).toBe("xs");
    expect(stepDown("s", fits, { scrollWidth: 100.5, clientWidth: 100 })).toBeNull();
  });

  it("keeps a step for its own text and unit only: a new text or unit starts from its count's size", () => {
    const fit = { text: "3019698287", unit: "tduffs", size: "xs" } as const;
    expect(fittedSize("s", fit, "3019698287", "tduffs")).toBe("xs");
    expect(fittedSize("s", fit, "301969828", "tduffs")).toBe("s");
    expect(fittedSize("s", fit, "3019698287", "mtDASH")).toBe("s");
    expect(fittedSize("xs", { ...fit, size: "s" }, "3019698287", "tduffs")).toBe("xs");
    expect(fittedSize("l", null, "12", null)).toBe("l");
  });
});

describe("an amount that runs past its room at the smallest size", () => {
  it("scales its digits' type to the room, to a quarter px, always smaller", () => {
    expect(scaleDown(19, { scrollWidth: 191, clientWidth: 167 }, { scrollWidth: 191, clientWidth: 167 })).toBe(16.5);
    expect(scaleDown(19, { scrollWidth: 168, clientWidth: 167 }, { scrollWidth: 168, clientWidth: 167 })).toBe(18.75);
  });

  it("goes no lower than the floor, and leaves a text that fits alone", () => {
    expect(scaleDown(19, { scrollWidth: 400, clientWidth: 100 }, { scrollWidth: 400, clientWidth: 100 })).toBe(AMOUNT_FIT_FLOOR);
    expect(scaleDown(AMOUNT_FIT_FLOOR, { scrollWidth: 400, clientWidth: 100 }, { scrollWidth: 400, clientWidth: 100 })).toBeNull();
    expect(scaleDown(19, { scrollWidth: 100, clientWidth: 100 }, { scrollWidth: 100, clientWidth: 100 })).toBeNull();
  });

  it("keeps the scaled type for its own text and unit only", () => {
    const fit = { text: "2099999999999999", unit: "tduffs", size: "xs", px: 16.5 } as const;
    expect(fittedPx(fit, "2099999999999999", "tduffs")).toBe(16.5);
    expect(fittedPx(fit, "209999999999999", "tduffs")).toBeNull();
    expect(fittedPx(fit, "2099999999999999", "mtDASH")).toBeNull();
    expect(fittedPx(null, "1", null)).toBeNull();
  });
});

describe("which texts scale past the smallest size", () => {
  it("every valid amount, group separators aside; never a longer text", () => {
    for (const text of ["20999999.99999999", "20999999999.99999", "20999999999999.99", "2099999999999999", "20 999 999 999.99999"]) expect(scalable(text), text).toBe(true);
    expect(scalable("123456789012345678901234")).toBe(false);
    expect(scalable("209999999.99999999")).toBe(false);
  });
});
