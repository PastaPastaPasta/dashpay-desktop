// The two-step payment in the fixture, through IpcBackend as Pay calls it: the quote's fee sides,
// step 1 under its grant, one open route at a time, finish only once ready, cancel and dismiss.

import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { ENGINE_EVENT, type AppEvent } from "../api/generated/commands";
import { IpcBackend } from "../api/tauri";
import { installFixture, type FixtureHandle } from "./index";
import { FIXTURE_PASSPHRASE, FIXTURE_WALLET_ID as W, type ScenarioName } from "./scenarios";
import { ROUTE_STEP2_FEE } from "./sendRoute";

const PAYEE = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";

let fixture: FixtureHandle;
let backend: IpcBackend;
const install = (scenario: ScenarioName) => {
  fixture = installFixture({ scenario });
  backend = new IpcBackend("fixture");
};
beforeEach(() => {
  vi.stubGlobal("window", globalThis);
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

const passphrase = { kind: "passphrase" as const, passphrase: FIXTURE_PASSPHRASE };
const refusal = (reason: string) => expect.objectContaining({ code: "send.route_refused", data: { kind: "reason", reason } });

describe("fixture two-step payment", () => {
  it("pays a started payment a moment later as the engine does, with its history event, and leaves a seeded one as it is", async () => {
    vi.useFakeTimers();
    try {
      install("funded");
      const events: string[] = [];
      await listen<AppEvent>(ENGINE_EVENT, (e) => events.push(e.payload.kind));
      const q = await backend.sendRouteQuote(W, "shielded", PAYEE, 10_000_000);
      const grant = await backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits: q.grant.maxCredits }, W, passphrase);
      const approval = await backend.authorize({ kind: "spend", maxDuffs: 10_000_000 + ROUTE_STEP2_FEE }, W, passphrase);
      const started = await backend.sendRouteStart(W, "shielded", PAYEE, 10_000_000, q.step1Credits, approval.id, grant.id, false);
      expect(started).toMatchObject({ state: { kind: "moving" }, auto: { kind: "armed" } });
      const first = (await backend.sendRoutes(W))![0];
      expect(first.state.kind).toBe("moving");
      await vi.advanceTimersByTimeAsync(5_000);
      const paid = (await backend.sendRoutes(W))![0];
      expect(paid).toMatchObject({ id: started.id, state: { kind: "sent" }, auto: { kind: "off" } });
      // A read handed out earlier keeps saying what it said.
      expect(first.state.kind).toBe("moving");
      expect(events).toContain("historyChanged");
      expect(fixture.payRoute(started.id)).toBe(false);

      install("two-step-moving");
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await backend.sendRoutes(W))![0].state.kind).toBe("moving");
      expect(fixture.payRoute("route-1")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a started payment on its way until it is paid by hand when the scenario says so", async () => {
    vi.useFakeTimers();
    try {
      install("funded");
      fixture.world.sendRoutePaysAfterMs = null;
      const q = await backend.sendRouteQuote(W, "platform", PAYEE, 10_000_000);
      const grant = await backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits: q.grant.maxCredits }, W, passphrase);
      const approval = await backend.authorize({ kind: "spend", maxDuffs: 10_000_000 + ROUTE_STEP2_FEE }, W, passphrase);
      const started = await backend.sendRouteStart(W, "platform", PAYEE, 10_000_000, q.step1Credits, approval.id, grant.id, false);
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await backend.sendRoutes(W))![0].state.kind).toBe("moving");
      expect(fixture.payRoute(started.id)).toBe(true);
      expect((await backend.sendRoutes(W))![0].state.kind).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  });

  it("quotes step 1 to cover the amount and step 2's fee, the recipient getting exactly the amount", async () => {
    install("funded");
    const q = await backend.sendRouteQuote(W, "platform", PAYEE, 10_000_000);
    expect(q).toMatchObject({ source: "platform", recipient: PAYEE, amountDuffs: 10_000_000, step2FeeDuffs: ROUTE_STEP2_FEE, grant: { maxDuffs: 0, maxCredits: q.step1Credits } });
    expect(q.step1ExpectedDuffs).toBeGreaterThanOrEqual(10_000_000 + ROUTE_STEP2_FEE);
    expect(q.leftOverDuffs).toBe(q.step1ExpectedDuffs - 10_000_000 - ROUTE_STEP2_FEE);
  });

  it("starts step 1 under a platformOp grant, then holds a second route while it is open", async () => {
    install("funded");
    const before = fixture.world.pending.platform!.activity.length;
    const q = await backend.sendRouteQuote(W, "platform", PAYEE, 10_000_000);
    const grant = await backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits: q.grant.maxCredits }, W, passphrase);
    const approval = await backend.authorize({ kind: "spend", maxDuffs: 10_000_000 + ROUTE_STEP2_FEE }, W, passphrase);
    const v = await backend.sendRouteStart(W, "platform", PAYEE, 10_000_000, q.step1Credits, approval.id, grant.id, false);
    expect(v).toMatchObject({ recipient: PAYEE, amountDuffs: 10_000_000, state: { kind: "moving" } });
    expect(fixture.world.pending.platform!.activity.length).toBe(before + 1);
    expect(await backend.sendRoutes(W)).toEqual([v]);
    const again = await backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits: q.grant.maxCredits }, W, passphrase);
    await expect(backend.sendRouteStart(W, "platform", PAYEE, 10_000_000, q.step1Credits, approval.id, again.id, false)).rejects.toEqual(refusal("open"));
    // Step 2 waits for step 1's funds.
    const spend = await backend.authorize({ kind: "spend", maxDuffs: 20_000_000 }, W, passphrase);
    await expect(backend.sendRouteFinish(W, v.id, spend.id)).rejects.toEqual(refusal("moving"));
  });

  it("refuses a start whose step 1 now costs more than was confirmed", async () => {
    install("funded");
    const q = await backend.sendRouteQuote(W, "platform", PAYEE, 10_000_000);
    const grant = await backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits: q.grant.maxCredits }, W, passphrase);
    const less = String(BigInt(q.step1Credits) - 1n);
    await expect(backend.sendRouteStart(W, "platform", PAYEE, 10_000_000, less, "unused", grant.id, false)).rejects.toEqual(refusal("changed"));
    expect(await backend.sendRoutes(W)).toEqual([]);
  });

  it("finishes a ready route once, then lets it be dismissed", async () => {
    install("two-step-ready");
    const [v] = (await backend.sendRoutes(W))!;
    expect(v.state).toEqual({ kind: "ready" });
    await expect(backend.sendRouteDismiss(W, v.id)).rejects.toEqual(refusal("open"));
    const spend = await backend.authorize({ kind: "spend", maxDuffs: v.amountDuffs + 10_000 }, W, passphrase);
    const sent = await backend.sendRouteFinish(W, v.id, spend.id);
    expect(sent.state.kind).toBe("sent");
    const second = await backend.authorize({ kind: "spend", maxDuffs: v.amountDuffs + 10_000 }, W, passphrase);
    await expect(backend.sendRouteFinish(W, v.id, second.id)).rejects.toEqual(refusal("sent"));
    await expect(backend.sendRouteCancel(W, v.id)).rejects.toEqual(refusal("sent"));
    await backend.sendRouteDismiss(W, v.id);
    expect(await backend.sendRoutes(W)).toEqual([]);
  });

  it("cancels a route whose funds moved: they stay in the Dash wallet", async () => {
    install("two-step-moving");
    const [v] = (await backend.sendRoutes(W))!;
    expect(await backend.sendRouteCancel(W, v.id)).toMatchObject({ state: { kind: "cancelled", moved: true } });
  });
});
