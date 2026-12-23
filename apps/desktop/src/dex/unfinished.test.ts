import { describe, expect, it } from "vitest";
import type { DexOrder, DexOrderStatus } from "../api/generated/types";
import { swapDetails, swapUnfinished } from "./unfinished";

const NOW = 1_700_000_000;
const order = (over: Partial<DexOrder>): DexOrder => ({
  id: "ab".repeat(32), direction: "sell", provider: "maya", assetId: "BTC.BTC", symbol: "BTC", chain: "BTC",
  fromAmount: "1.5", expectedToAmount: "0.00051", actualToAmount: null, toAddress: "bc1qdest", refundAddress: "Xrefund",
  depositAddress: "Xdeposit", depositMemo: "=:b:bc1qdest:49000/1/0", dashTxid: "ab".repeat(32), outboundTxHash: null,
  explorerUrl: "https://www.mayascan.org/tx/AB", refundReason: null, status: "pending", createdAt: NOW, expiresAt: NOW + 60, updatedAt: NOW, ...over,
});

describe("unfinished swaps", () => {
  it("counts a swap until the provider said it is over, however long ago that was asked", () => {
    const open = (direction: DexOrder["direction"], over: Partial<DexOrder> = {}) =>
      (["awaitingDeposit", "pending", "swapping", "incomplete", "expired", "completed", "refunded", "failed"] satisfies DexOrderStatus[])
        .filter((status) => swapUnfinished(order({ direction, status, ...over }), NOW));
    expect(open("sell")).toEqual(["awaitingDeposit", "pending", "swapping", "incomplete", "expired", "failed"]);
    expect(open("buy")).toEqual(["awaitingDeposit", "pending", "swapping", "incomplete", "failed"]);
    expect(open("buy", { expiresAt: NOW - 14 * 86_400 }), "a purchase past its window may have been paid").toContain("awaitingDeposit");
    expect(open("sell", { updatedAt: NOW - 31 * 86_400 }), "a failure from long ago is not asked about").not.toContain("failed");
  });

  it("copies what following the swap, or asking about it, takes, and leaves out what it doesn't have", () => {
    expect(swapDetails(order({})).split("\n")).toEqual([
      "Swap: 1.5 DASH → 0.00051 BTC",
      "Date: 2023-11-14 22:13 UTC",
      "Swapped by: Maya Protocol",
      "Deposit address: Xdeposit",
      "Memo: =:b:bc1qdest:49000/1/0",
      `Dash transaction: ${"ab".repeat(32)}`,
      "Destination: bc1qdest",
      "Refund address: Xrefund",
      "View on explorer: https://www.mayascan.org/tx/AB",
    ]);
    expect(swapDetails(order({ provider: "near", depositMemo: null, refundAddress: null }))).not.toMatch(/Memo|Refund|Destination transaction|null/);
    const paid = swapDetails(order({ direction: "buy", symbol: "USDC", chain: "ETH", fromAmount: "25", outboundTxHash: "cd".repeat(32) }));
    expect(paid, "which network the coin is on").toContain("Swap: 25 USDC (ETH) → 0.00051 DASH");
    expect(paid).toContain(`Destination transaction: ${"cd".repeat(32)}`);
  });
});
