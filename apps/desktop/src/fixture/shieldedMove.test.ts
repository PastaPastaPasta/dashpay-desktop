// A move out of Shielded of several transitions in the fixture, through IpcBackend as Transfer calls
// it: the plan's quote, one grant for the whole, the stop and the finish, the move's view.

import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHIELDED_CODES } from "../api/pending";
import { IpcBackend } from "../api/tauri";
import { installFixture, type FixtureHandle } from "./index";
import { FIXTURE_PASSPHRASE, FIXTURE_WALLET_ID as W } from "./scenarios";
import { protocolBaseFee, WITHDRAWAL_DOCUMENT_FEE_CREDITS } from "./shielded";

let fixture: FixtureHandle;
let backend: IpcBackend;
function start(scenario: "shielded-nine-notes" | "shielded-nine-notes-stops" | "shielded-many-notes" | "shielded-tip-mixed" | "shielded-tip-mixed-many") {
  fixture = installFixture({ scenario });
  backend = new IpcBackend("fixture");
}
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
const opGrant = (maxCredits: string) => backend.authorize({ kind: "platformOp", maxDuffs: 0, maxCredits }, W, passphrase);
const fee = (n: number) => protocolBaseFee(n) + WITHDRAWAL_DOCUMENT_FEE_CREDITS;
const WHOLE = 750_000_000_000n - fee(6) - fee(3);

describe("fixture move out of Shielded", () => {
  it("quotes every note less each transition's fee, and refuses more with the figures that give it", async () => {
    start("shielded-nine-notes");
    const q = await backend.shieldedMoveQuote(W, "core", String(WHOLE));
    expect(q).toMatchObject({ credits: String(WHOLE), feeCredits: String(fee(6) + fee(3)), totalCredits: "750000000000" });
    const most = await backend.shieldedMost(W, "core");
    expect(most).toMatchObject({ one: String(600_000_000_000n - fee(6)), oneEvery: false, whole: String(WHOLE), wholeEvery: true });
    const refused = await backend.shieldedMoveQuote(W, "core", "750000000000").catch((e) => e);
    expect(refused).toMatchObject({ code: SHIELDED_CODES.insufficientFunds });
    expect(BigInt(refused.data.available) - (BigInt(refused.data.needed) - 750_000_000_000n)).toBe(WHOLE);
    // At the one-transition cap: the ordinary quote, one fee.
    const one = await backend.shieldedMoveQuote(W, "core", String(600_000_000_000n - fee(6)));
    expect(one.feeCredits).toBe(String(fee(6)));
  });

  it("moves every note under one grant of the reviewed total; a grant short of it is refused", async () => {
    start("shielded-nine-notes");
    await expect(backend.shieldedMove(W, "core", String(WHOLE), (await opGrant("700000000000")).id, false)).rejects.toMatchObject({ code: "platform.grant_exceeded" });
    const o = await backend.shieldedMove(W, "core", String(WHOLE), (await opGrant("750000000000")).id, false);
    expect(o.view).toMatchObject({ state: "done", transitions: 2, doneTransitions: 2, movedCredits: String(WHOLE) });
    expect(fixture.world.pending.shielded!.balance).toBe("0");
    expect(await backend.shieldedMoves(W)).toMatchObject([{ state: "done", steps: [String(600_000_000_000n - fee(6)), String(150_000_000_000n - fee(3))] }]);
    // The move names its own transitions' rows, which History groups as one.
    const rows = (await backend.shieldedHistory(W, 0, 50))!.filter((a) => a.kind === "withdrawal");
    const [view] = (await backend.shieldedMoves(W))!;
    expect([...view.activities].sort()).toEqual(rows.map((a) => a.id).sort());
    expect(view.activities).toHaveLength(2);
  });

  it("a stop after the first transition is unfinished; its finish takes a grant of exactly what is left", async () => {
    start("shielded-nine-notes-stops");
    const o = await backend.shieldedMove(W, "core", String(WHOLE), (await opGrant("750000000000")).id, false);
    expect(o.view).toMatchObject({ state: "unfinished", movedCredits: String(600_000_000_000n - fee(6)), remainingCredits: "150000000000" });
    const id = o.view.id!;
    await expect(backend.shieldedMoveFinish(W, id, (await opGrant("149999999999")).id)).rejects.toMatchObject({ code: "platform.grant_exceeded" });
    const done = await backend.shieldedMoveFinish(W, id, (await opGrant("150000000000")).id);
    expect(done.view).toMatchObject({ state: "done", movedCredits: String(WHOLE) });
  });

  it("with a tip account, Max is every note of both less each transition's fee; account 0's transition runs first", async () => {
    start("shielded-tip-mixed");
    const whole = 1_050_000_000_000n - fee(3) - fee(6) - fee(3);
    expect(await backend.shieldedMost(W, "core")).toMatchObject({ one: String(600_000_000_000n - fee(6)), whole: String(whole), wholeEvery: true });
    const q = await backend.shieldedMoveQuote(W, "core", String(whole));
    expect(q).toMatchObject({ feeCredits: String(fee(3) + fee(6) + fee(3)), totalCredits: "1050000000000" });
    const o = await backend.shieldedMove(W, "core", String(whole), (await opGrant("1050000000000")).id, false);
    expect(o.view).toMatchObject({ state: "done", transitions: 3, steps: [String(300_000_000_000n - fee(3)), String(600_000_000_000n - fee(6)), String(150_000_000_000n - fee(3))] });
    expect(fixture.world.pending.shielded!).toMatchObject({ balance: "0", notes: [], tipNotes: [] });
  });

  it("with a tip account and more notes than eight transitions take, Max is the eight that move the most", async () => {
    start("shielded-tip-mixed-many");
    const most = await backend.shieldedMost(W, "core");
    expect(most).toMatchObject({ whole: String(300_000_000_000n - fee(3) + 7n * (150_000_000_000n - fee(6))), wholeEvery: false });
  });

  it("over more notes than eight transitions take, Max is eight transitions' worth", async () => {
    start("shielded-many-notes");
    const most = await backend.shieldedMost(W, "core");
    expect(most).toMatchObject({ whole: String(8n * (60_000_000_000n - fee(6))), wholeEvery: false });
  });
});
