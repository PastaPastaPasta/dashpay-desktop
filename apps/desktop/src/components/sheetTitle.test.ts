import { describe, expect, it } from "vitest";
import { keepLastWordsTogether } from "./sheetTitle";

describe("keepLastWordsTogether", () => {
  it("joins the last two words of a title of three or more", () => {
    expect(keepLastWordsTogether("Target balance (DASH)")).toBe("Target balance (DASH)");
    expect(keepLastWordsTogether("Pay without confirming up to")).toBe("Pay without confirming up to");
  });
  it("leaves one or two words free to wrap", () => {
    expect(keepLastWordsTogether("Recovery phrase")).toBe("Recovery phrase");
    expect(keepLastWordsTogether("Language")).toBe("Language");
  });
  it("keeps right-to-left isolates and a trailing space in place", () => {
    expect(keepLastWordsTogether("⁦Target balance (DASH)⁩")).toBe("⁦Target balance (DASH)⁩");
    expect(keepLastWordsTogether("Show your phrase ")).toBe("Show your phrase ");
  });
});
