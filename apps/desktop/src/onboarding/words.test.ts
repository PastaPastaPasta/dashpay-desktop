import { describe, expect, test } from "vitest";
import { deadEndWord } from "./words";

describe("deadEndWord", () => {
  test("a word still being typed that can become an English word is not judged", () => {
    expect(deadEndWord("address army metal bo")).toBe(false);
    expect(deadEndWord("address army zoo")).toBe(false);
    expect(deadEndWord("ABAN")).toBe(false);
    expect(deadEndWord("address army ")).toBe(false);
    expect(deadEndWord("")).toBe(false);
  });

  test("a last word no English word starts with, after English words, is wrong already", () => {
    expect(deadEndWord("address army metal zzzz")).toBe(true);
    expect(deadEndWord("address xq")).toBe(true);
  });

  test("the first word is never judged while it is typed: the phrase's language is not known yet", () => {
    expect(deadEndWord("xq")).toBe(false);
    expect(deadEndWord("ábaco")).toBe(false);
  });

  test("another language's phrase is never judged while a word is typed", () => {
    expect(deadEndWord("ábaco abdomen ab")).toBe(false);
    expect(deadEndWord("ábaco abdomen zz")).toBe(false);
  });
});
