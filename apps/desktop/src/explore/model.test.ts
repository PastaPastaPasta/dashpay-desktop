import { describe, expect, it } from "vitest";
import { defaultSpendScope } from "./model";

describe("defaultSpendScope", () => {
  it("defaults to all on desktop and nearby on mobile", () => {
    expect(defaultSpendScope(false)).toBe("all");
    expect(defaultSpendScope(true)).toBe("nearby");
  });
});
