import { describe, expect, it } from "vitest";
import { recoveryScanSummary } from "./CoinJoin";

describe("CoinJoin recovery scan summary (#1441)", () => {
  const fmt = (duffs: number) => `${(duffs / 1e8).toFixed(2)} DASH`;

  it("reports scanned addresses and balance when no new transactions are found", () => {
    const text = recoveryScanSummary(
      { coinjoinAddressesScanned: 20, bip44AddressesScanned: 1000, fullyMixed: 150_000_000, newTransactions: 0 },
      fmt,
    );
    expect(text).toContain("1,020");
    expect(text).toContain("No new transactions found");
    expect(text).toContain("1.50 DASH");
  });

  it("pluralizes newly found transactions accurately", () => {
    const one = recoveryScanSummary(
      { coinjoinAddressesScanned: 20, bip44AddressesScanned: 1000, fullyMixed: 200_000_000, newTransactions: 1 },
      fmt,
    );
    expect(one).toContain("1 new transaction;");
    expect(one).toContain("2.00 DASH");

    const many = recoveryScanSummary(
      { coinjoinAddressesScanned: 40, bip44AddressesScanned: 1000, fullyMixed: 500_000_000, newTransactions: 3 },
      fmt,
    );
    expect(many).toContain("3 new transactions;");
    expect(many).toContain("5.00 DASH");
  });
});
