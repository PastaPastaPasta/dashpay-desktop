// The masternode credential on a phone (screens/masternodes/credential.tsx): no passphrase field while
// the phone has not said whether the wallet is device-protected, and the status read again when the
// engine answers that the wallet unlocks with the phone.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "../../api/backend";
import { BackendContext } from "../../api/queries";
import { device, installDeviceBridge, webDeviceInfo } from "../../app/device";
import { useCredential, type Credential } from "./credential";

let calls: string[];
let deviceAnswer: Promise<unknown> | null;
let authorizeAnswer: Promise<unknown> | null;
const backend = new Proxy({} as Backend, {
  get: (_, name: string) => () => {
    calls.push(name);
    if (name === "lockStatus") return Promise.resolve({ encrypted: true, locked: false, retryAfterSecs: null });
    if (name === "paymentAuthentication") return Promise.resolve(true);
    if (name === "deviceUnlockStatus" && deviceAnswer) return deviceAnswer;
    if (name === "authorize" && authorizeAnswer) return authorizeAnswer;
    return Promise.resolve(null);
  },
});
let root: Root;
let client: QueryClient;
let seen: Credential | null;
function Probe({ active }: { active: boolean }) {
  seen = useCredential("w", "ask", 1000, active);
  return null;
}
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
const show = (active: boolean) =>
  act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: backend }, createElement(Probe, { active }))));
  });

describe("masternode credential on a phone", () => {
  const desktop = device.info;
  const status = { available: true, reason: null, biometrics: true, protected: true, pin: false, biometricUnlock: false };
  beforeEach(() => {
    const noop = () => {};
    calls = [];
    deviceAnswer = null;
    authorizeAnswer = null;
    seen = null;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.stubGlobal("window", { HTMLIFrameElement: class {}, setInterval, clearInterval });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const doc = { addEventListener: noop, removeEventListener: noop };
    root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    installDeviceBridge({ info: desktop });
  });

  it("is never ready (no passphrase field) while the device status is unknown", async () => {
    installDeviceBridge({ info: webDeviceInfo("", "?device=android") });
    let answer: (v: unknown) => void = () => {};
    deviceAnswer = new Promise((r) => (answer = r));
    await show(true);
    await tick();
    expect(seen?.device).toBe(false);
    expect(seen?.prompt).toBe("passphrase");
    expect(seen?.ready).toBe(false);
    await act(async () => answer(status));
    await tick();
    expect(seen?.device).toBe(true);
  });

  it("reads the device status again when the engine says the wallet unlocks with the device", async () => {
    installDeviceBridge({ info: webDeviceInfo("", "?device=android") });
    deviceAnswer = Promise.resolve({ ...status, protected: false });
    authorizeAnswer = Promise.reject({ code: "app.device_unlock_required", message: "this wallet unlocks with the device lock", data: null });
    authorizeAnswer.catch(() => {});
    await show(true);
    await tick();
    const reads = calls.filter((c) => c === "deviceUnlockStatus").length;
    await act(async () => seen!.setPassphrase("typed"));
    await act(async () => {
      await seen!.authorize({ kind: "spend" } as never);
    });
    await tick();
    expect(calls).toContain("authorize");
    expect(calls.filter((c) => c === "deviceUnlockStatus").length).toBeGreaterThan(reads);
  });

  it.each([
    ["device-protected", { ...status, protected: true, pin: false }],
    ["PIN", { ...status, protected: false, pin: true }],
  ])("clears a typed passphrase once the phone reports a %s wallet (#2431)", async (_, answerStatus) => {
    installDeviceBridge({ info: webDeviceInfo("", "?device=android") });
    let answer: (v: unknown) => void = () => {};
    deviceAnswer = new Promise((r) => (answer = r));
    await show(true);
    await tick();
    await act(async () => seen!.setPassphrase("secret-pass"));
    expect(seen?.passphrase).toBe("secret-pass");
    await act(async () => answer(answerStatus));
    await tick();
    await tick();
    expect(seen?.passphrase).toBe("");
  });
});
