import { describe, expect, test } from "vitest";
import { startsAWord } from "./words";

describe("startsAWord", () => {
  test("a prefix of a word, or a whole word, can still become one", () => {
    expect(startsAWord("bo")).toBe(true);
    expect(startsAWord("zoo")).toBe(true);
    expect(startsAWord("ABAN")).toBe(true);
  });

  test("a prefix no word starts with is wrong already", () => {
    expect(startsAWord("zzzz")).toBe(false);
    expect(startsAWord("xq")).toBe(false);
  });
});
