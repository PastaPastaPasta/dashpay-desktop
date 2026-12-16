import { describe, expect, it } from "vitest";
import { placeDescription } from "./MerchantDetail";

describe("placeDescription (#2475)", () => {
  it("separates street and city with a pause and includes distance", () => {
    expect(placeDescription({ address: ["71 Carmine St"], city: "New York", territory: "NY" }, "Slice of Liberty", "0.3 mi", 0, 2)).toBe(
      "71 Carmine St, New York, NY, 0.3 mi",
    );
    expect(placeDescription({ address: ["71 Carmine St"], city: "New York", territory: null }, "Slice of Liberty", null, 0, 1)).toBe(
      "71 Carmine St, New York",
    );
  });

  it("distinguishes multiple places that have no address and no distance", () => {
    const empty = { address: [], city: null, territory: null };
    expect(placeDescription(empty, "Slice of Liberty", null, 0, 3)).toBe("Slice of Liberty, 1");
    expect(placeDescription(empty, "Slice of Liberty", null, 1, 3)).toBe("Slice of Liberty, 2");
    expect(placeDescription(empty, "Slice of Liberty", "1.2 mi", 0, 3)).toBe("Slice of Liberty, 1.2 mi");
    expect(placeDescription(empty, "Slice of Liberty", null, 0, 1)).toBe("Slice of Liberty");
  });
});
