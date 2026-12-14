// An unfinished move out of Shielded finishes by itself, quietly; where the vault would ask, Home
// offers Finish; a stop says what moved once.

import { describe, expect, it, vi } from "vitest";
import type { ShieldedMoveOutcome } from "../api/generated/types";
import { moveView } from "../shielded/testNotes";
import type { QuietFinish } from "../shielded/flow";
import { MoveFinisher } from "./moveFinish";
import { MAX_TRIES, RETRY_MS } from "./pendingFinish";

const unfinished = moveView({ id: "m1", credits: "749000000000", movedCredits: "599000000000", leftCredits: "150000300000", remainingCredits: "150000300000", transitions: 2, doneTransitions: 1, state: "unfinished", canFinish: true, address: "yOwnReceive" });
const outcome = (state: "done" | "unfinished" | "stopped", left = "150000300000"): ShieldedMoveOutcome => ({ view: { ...unfinished, state, movedCredits: state === "done" ? "749000000000" : "599000000000", leftCredits: state === "done" ? "0" : left }, balance: "0", stopped: null, unresolved: null, pendingReason: null, record: null });

function setup(answers: QuietFinish<ShieldedMoveOutcome>[]) {
  let now = 1_000_000;
  const flow = { quietBlocked: false, finishMove: vi.fn(async (_id: string, _rest: string, _quiet: boolean) => answers.shift() ?? { kind: "busy" as const }), dismissMove: vi.fn(async (_id: string) => null) };
  const f = new MoveFinisher(flow, () => now);
  return { f, flow, tick: (ms: number) => (now += ms) };
}

describe("MoveFinisher", () => {
  it("finishes an unfinished move quietly, for exactly what is left", async () => {
    const { f, flow } = setup([{ kind: "ran", outcome: outcome("done") }]);
    f.update([unfinished], true);
    await vi.waitFor(() => expect(flow.finishMove).toHaveBeenCalledWith("m1", "150000300000", true, "yOwnReceive"));
    expect(f.lines).toEqual([]);
  });

  it("waits while Shielded is not ready", () => {
    const { f, flow } = setup([]);
    f.update([unfinished], false);
    expect(flow.finishMove).not.toHaveBeenCalled();
  });

  it("where the vault would ask, Home's Finish asks", async () => {
    const { f, flow } = setup([{ kind: "needsUser" }, { kind: "ran", outcome: outcome("done") }]);
    f.update([unfinished], true);
    await vi.waitFor(() => expect(f.lines).toMatchObject([{ id: "m1", kind: "needsUser", moved: "599000000000", left: "150000300000", address: "yOwnReceive" }]));
    await f.byUser("m1");
    expect(flow.finishMove).toHaveBeenLastCalledWith("m1", "150000300000", false, "yOwnReceive");
  });

  it("while a payment of unknown outcome lost its record: no finish, no prompt, a line that says why", async () => {
    const { f, flow } = setup([{ kind: "ran", outcome: outcome("done") }]);
    f.update([unfinished], true, true);
    expect(f.lines).toMatchObject([{ id: "m1", kind: "waiting" }]);
    await f.byUser("m1");
    expect(flow.finishMove).not.toHaveBeenCalled();
    f.update([unfinished], true, false);
    await vi.waitFor(() => expect(flow.finishMove).toHaveBeenCalledWith("m1", "150000300000", true, "yOwnReceive"));
  });

  it("a stop says what moved once, until seen", async () => {
    const { f } = setup([{ kind: "ran", outcome: outcome("stopped") }]);
    f.update([unfinished], true);
    await vi.waitFor(() => expect(f.lines).toMatchObject([{ id: "m1", kind: "stopped" }]));
    f.seen("m1");
    f.update([{ ...unfinished, state: "stopped" }], true);
    expect(f.lines).toEqual([]);
  });

  it("while a received note takes the next transition's notes' place: the line says what moved and what stays, with no Finish, and nothing runs it", async () => {
    const { f, flow } = setup([{ kind: "ran", outcome: outcome("done") }]);
    const stalled = { ...unfinished, canFinish: false };
    f.update([stalled], true);
    expect(f.lines).toMatchObject([{ id: "m1", kind: "stalled", moved: "599000000000", left: "150000300000" }]);
    await f.byUser("m1");
    expect(flow.finishMove).not.toHaveBeenCalled();
    // Once the pick is its own again, it finishes by itself.
    f.update([unfinished], true);
    await vi.waitFor(() => expect(flow.finishMove).toHaveBeenCalledWith("m1", "150000300000", true, "yOwnReceive"));
  });

  it("a move waiting for its address to resolve reads as syncing, one waiting on a received note does not; neither runs", async () => {
    const { f, flow } = setup([]);
    f.update([{ ...unfinished, canFinish: false, resolving: true }], true);
    expect(f.lines).toMatchObject([{ id: "m1", kind: "stalled", syncing: true }]);
    f.update([{ ...unfinished, canFinish: false }], true);
    expect(f.lines).toMatchObject([{ id: "m1", kind: "stalled", syncing: false }]);
    expect(flow.finishMove).not.toHaveBeenCalled();
  });

  it("a move with nothing left in Shielded has no line, whether it waits or stopped", async () => {
    const { f } = setup([{ kind: "needsUser" }, { kind: "ran", outcome: outcome("stopped", "0") }]);
    const empty = { ...unfinished, leftCredits: "0" };
    f.update([empty], true);
    await vi.waitFor(() => expect(f.lines).toEqual([]));
    await f.byUser("m1");
    expect(f.lines).toEqual([]);
  });

  it("× stops the move: the engine is told and the line goes", async () => {
    const { f, flow } = setup([{ kind: "needsUser" }]);
    f.update([unfinished], true);
    await vi.waitFor(() => expect(f.lines).toMatchObject([{ id: "m1", kind: "needsUser" }]));
    await f.dismiss("m1");
    expect(flow.dismissMove).toHaveBeenCalledWith("m1");
    expect(f.lines).toEqual([]);
  });

  it("a record of another version is named, never run, and × leaves it", async () => {
    const { f, flow } = setup([]);
    f.update([moveView({ id: "m9", state: "unreadable", transitions: 0, steps: [] })], true);
    expect(f.lines).toMatchObject([{ id: "m9", kind: "unreadable" }]);
    expect(flow.finishMove).not.toHaveBeenCalled();
    await f.dismiss("m9");
    expect(flow.dismissMove).toHaveBeenCalledWith("m9");
    expect(f.lines).toEqual([]);
  });

  it("tries at most MAX_TRIES times a session, RETRY_MS apart", async () => {
    const refused = { kind: "refused" as const, error: new Error("x"), ran: true };
    const { f, flow, tick } = setup(Array(MAX_TRIES + 2).fill(refused));
    for (let i = 0; i < MAX_TRIES + 2; i++) {
      f.update([unfinished], true);
      await vi.waitFor(() => expect(flow.finishMove.mock.calls.length).toBe(Math.min(i + 1, MAX_TRIES)));
      tick(RETRY_MS);
    }
    expect(flow.finishMove).toHaveBeenCalledTimes(MAX_TRIES);
    await vi.waitFor(() => expect(f.lines).toMatchObject([{ id: "m1", kind: "needsUser", left: "150000300000" }]));
  });

  it("once the quiet tries are spent, Home's Finish runs it, and asks", async () => {
    const refused = { kind: "refused" as const, error: new Error("x"), ran: true };
    const { f, flow, tick } = setup([...Array(MAX_TRIES).fill(refused), { kind: "ran", outcome: outcome("done") }]);
    for (let i = 0; i < MAX_TRIES; i++) {
      expect(f.lines).toEqual([]);
      f.update([unfinished], true);
      await vi.waitFor(() => expect(flow.finishMove.mock.calls.length).toBe(i + 1));
      tick(RETRY_MS);
    }
    f.update([unfinished], true);
    await vi.waitFor(() => expect(f.lines).toMatchObject([{ id: "m1", kind: "needsUser" }]));
    await f.byUser("m1");
    expect(flow.finishMove).toHaveBeenLastCalledWith("m1", "150000300000", false, "yOwnReceive");
  });
});
