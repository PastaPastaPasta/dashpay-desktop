import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Backend } from "../api/backend";
import type { DeviceUnlockStatus } from "../api/generated/types";
import { BackendContext } from "../api/queries";
import { device, installDeviceBridge, webDeviceInfo } from "./device";
import { usePinAvailable, usePinOffer } from "./useDeviceUnlock";

// Whether a new PIN is offered: only once the engine has answered, and only where it can be kept.
// Every render is recorded, so no frame may offer a PIN before the answer.

type Frame = { available: boolean; offer: boolean | "waiting" };
let frames: Frame[] = [];
let root: Root;
let client: QueryClient;
const desktop = device.info;

const STATUS: DeviceUnlockStatus = {
  available: true,
  reason: null,
  biometrics: false,
  protected: false,
  keyLost: false,
  biometricUnlock: false,
  pin: false,
  pinWaitSecs: null,
  pinAttemptsLeft: null,
};

function held() {
  let answer!: (status: DeviceUnlockStatus) => void;
  const promise = new Promise<DeviceUnlockStatus>((resolve) => (answer = resolve));
  return { promise, answer };
}

function backend(status: (() => Promise<DeviceUnlockStatus>) | undefined, pinSupported = true): Backend {
  return {
    pinSupported,
    lockStatus: async () => ({ state: "unlocked", encrypted: true, walletsWithSecrets: [] }),
    deviceUnlockStatus: status,
  } as unknown as Backend;
}

function Probe() {
  frames.push({ available: usePinAvailable(), offer: usePinOffer() });
  return null;
}

const mount = (b: Backend) =>
  act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: b }, createElement(Probe)))));

/** Lets an answer already given reach the render. */
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
/** Until the last render no longer waits (an answer given has reached it), at most 50 turns. */
async function answered() {
  for (let i = 0; i < 50 && frames.at(-1)?.offer === "waiting"; i++) await settled();
}

const phone = () => installDeviceBridge({ info: webDeviceInfo("", "?device=android") });

beforeEach(() => {
  frames = [];
  const noop = () => {};
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = { addEventListener: noop, removeEventListener: noop };
  root = createRoot({ nodeType: 1, tagName: "DIV", textContent: "", ownerDocument: doc, addEventListener: noop, removeEventListener: noop } as unknown as Element);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  installDeviceBridge({ info: desktop });
  vi.unstubAllGlobals();
});

it("a phone whose status has not answered offers no PIN and waits; once it answers that it can, the PIN is offered", async () => {
  phone();
  const status = held();
  await mount(backend(() => status.promise));
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((f) => !f.available && f.offer === "waiting")).toBe(true);
  const before = frames.length;
  await act(async () => status.answer(STATUS));
  await answered();
  expect(frames.length).toBeGreaterThan(before);
  expect(frames.at(-1)).toEqual({ available: true, offer: true });
});

it("a phone that answers it can't keep a PIN never offers one, before or after the answer", async () => {
  phone();
  const status = held();
  await mount(backend(() => status.promise));
  await act(async () => status.answer({ ...STATUS, available: false, reason: "noHardware", pinReason: "noHardware" }));
  await answered();
  expect(frames.some((f) => f.available || f.offer === true)).toBe(false);
  expect(frames.at(-1)).toEqual({ available: false, offer: false });
});

it("a computer offers no PIN and never waits", async () => {
  await mount(backend(undefined));
  await settled();
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every((f) => !f.available && f.offer === false)).toBe(true);
});

it("a build that makes no PIN wallets offers none on a phone that could keep one", async () => {
  phone();
  await mount(backend(async () => STATUS, false));
  await answered();
  expect(frames.at(-1)).toEqual({ available: false, offer: false });
});
