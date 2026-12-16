import { describe, expect, it } from "vitest";
import { fittedSize, keyed, stepDown } from "./AmountInput";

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
