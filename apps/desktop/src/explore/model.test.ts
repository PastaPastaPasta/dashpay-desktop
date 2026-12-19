import { describe, expect, it } from "vitest";
import { DEFAULT_SPEND_FILTERS, defaultSpendScope, filtersChanged } from "./model";

describe("defaultSpendScope", () => {
  it("defaults to all on desktop and nearby on mobile", () => {
    expect(defaultSpendScope(false)).toBe("all");
    expect(defaultSpendScope(true)).toBe("nearby");
  });
});

describe("filtersChanged", () => {
  it("omits radius and territory while map bounds override them", () => {
    const withRadius = { ...DEFAULT_SPEND_FILTERS, radiusStep: 0 };
    expect(filtersChanged(withRadius, "nearby", false)).toBe(1);
    expect(filtersChanged(withRadius, "nearby", true)).toBe(0);

    const withRegion = { ...DEFAULT_SPEND_FILTERS, territory: "New York", payment: "giftCard" as const };
    expect(filtersChanged(withRegion, "all", false)).toBe(2);
    expect(filtersChanged(withRegion, "all", true)).toBe(1);
  });
});
