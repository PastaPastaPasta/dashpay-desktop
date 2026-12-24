import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../api/backend";
import { BackendContext } from "../../api/queries";
import type { PaySourceRow, PrivacyStep } from "../../dashpay/payWith";
import { ARRIVING_MS, forgetShieldMoves, shieldSending } from "../../shielded/arrivals";
import { useShieldArriving } from "../../transfer/shieldArriving";
import { usePreselect } from "./Registration";

let root: Root;
beforeEach(() => {
  const noop = () => {};
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: { addEventListener: noop, removeEventListener: noop }, addEventListener: noop, removeEventListener: noop } as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  forgetShieldMoves();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useShieldArriving on an open page", () => {
  it("is drawn again when the wait ends by time alone", async () => {
    vi.useFakeTimers();
    let seen: number | null = null;
    const Probe = () => ((seen = useShieldArriving("w")), null);
    const backend = { listWallets: async () => [], shieldedStatus: async () => null } as unknown as Backend;
    const client = new QueryClient();
    shieldSending("w", 4_990_000)({ txid: "a".repeat(64), state: { kind: "applied", balance: "0" } });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: backend }, createElement(Probe)))));
    expect(seen).toBe(4_990_000);
    await act(async () => vi.advanceTimersByTimeAsync(ARRIVING_MS - 1_000));
    expect(seen).toBe(4_990_000);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(seen).toBeNull();
    client.clear();
  });
});

describe("usePreselect: a public payment is never selected by itself on an open step", () => {
  const row = (source: PaySourceRow["source"]): PaySourceRow => ({ source, label: source, balance: null, reason: null });
  const sources = (preselect: "platform" | "shielded" | null): PrivacyStep => ({ kind: "sources", rows: [row(preselect ?? "core")], preselect, platform: null });
  const LOADING: PrivacyStep = { kind: "loading", platform: null };
  const SHORT: PrivacyStep = { kind: "short", platform: null };

  const steps = async (...all: [PrivacyStep, ("reading" | "read")?][]) => {
    let got: ReturnType<typeof usePreselect> = null;
    const Probe = ({ step, core }: { step: PrivacyStep; core: "reading" | "read" }) => ((got = usePreselect(step, core)), null);
    for (const [step, core = "read"] of all) await act(async () => root.render(createElement(Probe, { step, core })));
    return got;
  };

  it("open on Shielded, which then falls short", async () => {
    expect(await steps([sources("shielded")])).toBe("shielded");
    expect(await steps([sources("shielded")], [sources("platform")])).toBeNull();
  });
  it("open with nothing that could pay", async () => {
    expect(await steps([SHORT], [sources("platform")])).toBeNull();
  });
  it("opened on Platform, also once its reads are in", async () => {
    expect(await steps([LOADING], [sources(null), "reading"], [sources("platform")])).toBe("platform");
  });
  it("opened on Platform, then on Shielded, then neither", async () => {
    expect(await steps([sources("platform")], [sources("shielded")])).toBe("shielded");
    expect(await steps([sources("platform")], [sources("shielded")], [sources("platform")])).toBeNull();
  });
});
