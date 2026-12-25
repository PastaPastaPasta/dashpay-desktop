import { afterEach, describe, expect, it } from "vitest";
import { forgetScanned, readScanned, walletScanned } from "./walletScanned";

const sync = (caughtUp: boolean, tipHeight: number | null) => ({ caughtUp, tipHeight });

describe("whether a wallet's scan has reached the tip", () => {
  afterEach(() => forgetScanned());

  it("only once the network is caught up and this wallet's own scan is there too", () => {
    expect(walletScanned("a", undefined, 100)).toBe(false);
    expect(walletScanned("a", sync(true, null), 100)).toBe(false);
    expect(walletScanned("a", sync(true, 100), null)).toBe(false);
    // Headers that have only begun: the tip is no higher than where a restored wallet starts.
    expect(walletScanned("a", sync(false, 100), 100)).toBe(false);
    expect(walletScanned("a", sync(true, 2_100), 100)).toBe(false);
    expect(walletScanned("a", sync(true, 100), 100)).toBe(true);
  });

  it("stays so for a new block, a sync that stops, and another wallet's long scan", () => {
    walletScanned("a", sync(true, 100), 100);
    expect(walletScanned("a", sync(false, 101), 100)).toBe(true);
    expect(walletScanned("a", sync(false, 140), 100)).toBe(true);
    expect(walletScanned("a", undefined, 100)).toBe(true);
    expect(walletScanned("b", sync(false, 140), 100)).toBe(false);
  });

  it("ends where the wallet is scanned again from further back, until that is done", () => {
    walletScanned("a", sync(true, 5_000), 5_000);
    expect(walletScanned("a", sync(true, 5_000), 1_000)).toBe(false);
    expect(walletScanned("a", sync(false, 5_000), 4_000)).toBe(false);
    expect(walletScanned("a", sync(true, 5_001), 5_001)).toBe(true);
  });

  it("is not known while either read fails", async () => {
    const reads = (status: () => Promise<unknown>, height: () => Promise<number | null>) => ({ syncStatus: status, walletScanHeight: height }) as never;
    const offline = () => Promise.reject(new Error("offline"));
    expect(await readScanned(reads(offline, async () => 100), "a")).toBe(false);
    expect(await readScanned(reads(async () => sync(true, 100), offline), "a")).toBe(false);
    expect(await readScanned(reads(async () => sync(true, 100), async () => 100), "a")).toBe(true);
  });
});
