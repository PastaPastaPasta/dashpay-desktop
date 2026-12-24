import { describe, expect, it } from "vitest";
import { splitLastWords } from "./sheetTitle";

describe("splitLastWords", () => {
  it("sets the last two words of a title of three or more apart", () => {
    expect(splitLastWords("Target balance (DASH)")).toEqual(["Target ", "balance (DASH)"]);
    expect(splitLastWords("Pay without confirming up to")).toEqual(["Pay without confirming ", "up to"]);
    // A no-break space holds a word and its mark together: they are one.
    expect(splitLastWords("Conserver moins de sauvegardes automatiques\u00a0?")).toEqual(["Conserver moins de ", "sauvegardes automatiques\u00a0?"]);
  });
  it("leaves one or two words, and a text without spaces, as they are", () => {
    for (const title of ["Recovery phrase", "Language", "", "自動バックアップを減らしますか？"]) expect(splitLastWords(title)).toEqual([title, ""]);
  });
  it("cuts no direction isolate in two", () => {
    expect(splitLastWords("\u2066Target balance (DASH)\u2069")).toEqual(["\u2066Target balance (DASH)\u2069", ""]);
    expect(splitLastWords("إرسال إلى \u2066@bob\u2069 الآن")).toEqual(["إرسال إلى ", "\u2066@bob\u2069 الآن"]);
    expect(splitLastWords("\u2066DASH\u2069 إلى محفظة أخرى")).toEqual(["\u2066DASH\u2069 إلى ", "محفظة أخرى"]);
  });
  it("cuts no Latin name in two in a right-to-left title", () => {
    expect(splitLastWords("تصدير إلى Dash Core الآن")).toEqual(["تصدير إلى Dash Core الآن", ""]);
    expect(splitLastWords("تصدير إلى Dash Core")).toEqual(["تصدير إلى ", "Dash Core"]);
  });
  it("loses nothing, a trailing space included", () => {
    for (const title of ["Show your phrase ", "a  b  c", "Keep fewer automatic backups?"]) expect(splitLastWords(title).join("")).toBe(title);
  });
});
