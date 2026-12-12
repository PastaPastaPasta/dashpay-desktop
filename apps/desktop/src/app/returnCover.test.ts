import { describe, expect, it, vi } from "vitest";
import type { ShellEvent } from "../api/generated/commands";
import type { LockStatus } from "../api/generated/types";
import { watchReturnCover } from "./returnCover";

function setup(state: LockStatus["state"] | "fails") {
  let listener: (event: ShellEvent) => void = () => {};
  let closed = false;
  const gateListeners = new Set<() => void>();
  const backend = {
    onShellEvent: (l: (event: ShellEvent) => void) => {
      listener = l;
      return Promise.resolve(() => {});
    },
    lockStatus: () => (state === "fails" ? Promise.reject(new Error("no")) : Promise.resolve({ state } as LockStatus)),
  };
  const gate = {
    closed: () => closed,
    subscribe: (l: () => void) => {
      gateListeners.add(l);
      return () => gateListeners.delete(l);
    },
  };
  const uncover = vi.fn();
  const marks: boolean[] = [];
  const stop = watchReturnCover(backend, gate, uncover, (pending) => marks.push(pending));
  return {
    uncover,
    marks,
    stop,
    send: (event: ShellEvent) => listener(event),
    closeGate: () => {
      closed = true;
      gateListeners.forEach((l) => l());
    },
  };
}

const front = { kind: "presence", state: "front", awayMs: 90_000 } as ShellEvent;
const flush = () => new Promise((r) => setTimeout(r));

describe("watchReturnCover", () => {
  it("uncovers a return to an unlocked wallet at once", async () => {
    const t = setup("unlocked");
    t.send(front);
    await flush();
    expect(t.uncover).toHaveBeenCalledTimes(1);
  });

  it("keeps the cover after an Auto-Lock until the wallet gate has closed", async () => {
    const t = setup("locked");
    t.send(front);
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
    expect(t.marks).toEqual([true]);
    t.closeGate();
    expect(t.uncover).toHaveBeenCalledTimes(1);
    expect(t.marks).toEqual([true, false]);
  });

  it("says a return is pending while its lock status is still being read", async () => {
    let answer: (s: LockStatus) => void = () => {};
    const t = setup("unlocked");
    const slow = new Promise<LockStatus>((r) => (answer = r));
    let listener: (event: ShellEvent) => void = () => {};
    const uncover = vi.fn();
    const marks: boolean[] = [];
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => slow },
      { closed: () => false, subscribe: () => () => {} },
      uncover,
      (p) => marks.push(p),
    );
    listener(front);
    await flush();
    expect(marks).toEqual([true]);
    expect(uncover).not.toHaveBeenCalled();
    answer({ state: "unlocked" } as LockStatus);
    await flush();
    expect(marks).toEqual([true, false]);
    expect(uncover).toHaveBeenCalledTimes(1);
    t.stop();
  });

  it("takes an unread lock status as locked, and no longer says it is pending", async () => {
    const t = setup("fails");
    t.send(front);
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
    expect(t.marks).toEqual([true, false]);
    t.closeGate();
    expect(t.uncover).toHaveBeenCalledTimes(1);
  });

  it("answers only a return: away, covered and other events leave the cover alone", async () => {
    const t = setup("unlocked");
    t.send({ kind: "presence", state: "away" } as ShellEvent);
    t.send({ kind: "presence", state: "covered" } as ShellEvent);
    t.send({ kind: "linksPending" } as ShellEvent);
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
  });

  it("does nothing once stopped", async () => {
    const t = setup("unlocked");
    t.send(front);
    t.stop();
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
  });
});
