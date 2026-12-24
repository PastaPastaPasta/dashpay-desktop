import { describe, expect, it } from "vitest";
import { typedDecimal } from "./typedDecimal";

describe("a typed decimal", () => {
  it("takes a comma for the point where it can be nothing else", () => {
    for (const [typed, read] of [["12", "12"], ["12.5", "12.5"], ["12,5", "12.5"], [" 12,50 ", "12.50"], ["0,001", "0.001"], ["1234,567", "1234.567"], ["1,2345", "1.2345"], [",5", ".5"], ["1.234", "1.234"]]) expect(typedDecimal(typed), typed).toBe(read);
  });

  it("refuses what could be two numbers, or is none", () => {
    for (const typed of ["1,234", "12,345", "123,456", "1,000", "1.234,50", "1,234.50", "1,234,567", "1.234.567", "1 234,5", "-1", "1e3", "12,5a"]) expect(typedDecimal(typed), typed).toBeNull();
  });

  it("refuses a point that may group too, beside numbers grouped so", () => {
    expect([typedDecimal("1.234", true), typedDecimal("12.5", true), typedDecimal("0.125", true), typedDecimal("1.2345", true)]).toEqual([null, "12.5", "0.125", "1.2345"]);
  });
});
