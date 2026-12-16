import { describe, expect, it } from "vitest";
import { isValidBlsPublicKey } from "./bls";

// Standard IETF BLS12-381 G1 generator (compressed, 48 bytes).
const G1_GENERATOR =
  "97f1d3a73197d7942695638c4fa9ac0fc3688c4f9774b905a14e3a3f171bac586c55e83ff97a1aeffb3af00adb22c6bb";
// 2 * G1 (valid G1 subgroup point).
const G1_DOUBLE =
  "a572cbea904d67468808c8eb50a9450c9721db309128012543902d0ac358a62ae28f75bb8f1c7c42c39a8c5529bf0f4e";

describe("BLS12-381 G1 public key validation (#455)", () => {
  it("accepts valid compressed G1 subgroup points", () => {
    expect(isValidBlsPublicKey(G1_GENERATOR)).toBe(true);
    expect(isValidBlsPublicKey(G1_GENERATOR.toUpperCase())).toBe(true);
    expect(isValidBlsPublicKey(G1_DOUBLE)).toBe(true);
  });

  it("refuses 'ab'.repeat(48), infinity, uncompressed, non-hex, and wrong lengths", () => {
    expect(isValidBlsPublicKey("ab".repeat(48))).toBe(false);
    expect(isValidBlsPublicKey("8".repeat(96))).toBe(false);
    expect(isValidBlsPublicKey("c0" + "00".repeat(47))).toBe(false); // infinity
    expect(isValidBlsPublicKey("00".repeat(48))).toBe(false); // compression flag unset
    expect(isValidBlsPublicKey("ab".repeat(32))).toBe(false); // 64 hex
    expect(isValidBlsPublicKey("xyz")).toBe(false);
  });
});
