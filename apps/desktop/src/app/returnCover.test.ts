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
  const marks: string[] = [];
  const stop = watchReturnCover(backend, gate, uncover, (state) => marks.push(state));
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
    expect(t.marks).toEqual(["pending"]);
    t.closeGate();
    expect(t.uncover).toHaveBeenCalledTimes(1);
    expect(t.marks).toEqual(["pending", "drawn"]);
  });

  it("says a return is pending while its lock status is still being read", async () => {
    let answer: (s: LockStatus) => void = () => {};
    const t = setup("unlocked");
    const slow = new Promise<LockStatus>((r) => (answer = r));
    let listener: (event: ShellEvent) => void = () => {};
    const uncover = vi.fn();
    const marks: string[] = [];
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => slow },
      { closed: () => false, subscribe: () => () => {} },
      uncover,
      (state) => marks.push(state),
    );
    listener(front);
    await flush();
    expect(marks).toEqual(["pending"]);
    expect(uncover).not.toHaveBeenCalled();
    answer({ state: "unlocked" } as LockStatus);
    await flush();
    expect(marks).toEqual(["pending", "drawn"]);
    expect(uncover).toHaveBeenCalledTimes(1);
    t.stop();
  });

  it("asks an unread lock status again, then takes it as locked and stays pending until the gate closes", async () => {
    let asked = 0;
    let listener: (event: ShellEvent) => void = () => {};
    let closed = false;
    const gateListeners = new Set<() => void>();
    const uncover = vi.fn();
    const marks: string[] = [];
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => (asked++, Promise.reject(new Error("busy"))) },
      { closed: () => closed, subscribe: (l) => (gateListeners.add(l), () => gateListeners.delete(l)) },
      uncover,
      (state) => marks.push(state),
    );
    listener(front);
    await new Promise((r) => setTimeout(r, 800));
    expect(asked).toBe(3);
    expect(uncover).not.toHaveBeenCalled();
    expect(marks).toEqual(["pending"]);
    closed = true;
    gateListeners.forEach((l) => l());
    expect(uncover).toHaveBeenCalledTimes(1);
    expect(marks).toEqual(["pending", "drawn"]);
  });

  it("puts a pending return back to away when it is left for a prompt or another app", async () => {
    let listener: (event: ShellEvent) => void = () => {};
    const marks: string[] = [];
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => new Promise<LockStatus>(() => {}) },
      { closed: () => false, subscribe: () => () => {} },
      vi.fn(),
      (state) => marks.push(state),
    );
    listener(front);
    listener({ kind: "presence", state: "covered" } as ShellEvent);
    expect(marks).toEqual(["pending", "away"]);
  });

  it("answers only a return: away, covered and other events leave the cover alone", async () => {
    const t = setup("unlocked");
    t.send({ kind: "presence", state: "away" } as ShellEvent);
    t.send({ kind: "presence", state: "covered" } as ShellEvent);
    t.send({ kind: "linksPending" } as ShellEvent);
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
  });

  it("drops a return the user left again before its status came", async () => {
    let answer: (s: LockStatus) => void = () => {};
    let listener: (event: ShellEvent) => void = () => {};
    const uncover = vi.fn();
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => new Promise<LockStatus>((r) => (answer = r)) },
      { closed: () => false, subscribe: () => () => {} },
      uncover,
      () => {},
    );
    listener(front);
    listener({ kind: "presence", state: "away" } as ShellEvent);
    answer({ state: "unlocked" } as LockStatus);
    await flush();
    expect(uncover).not.toHaveBeenCalled();
  });

  it("answers each return with its own lock status, not an earlier one's", async () => {
    const answers: ((s: LockStatus) => void)[] = [];
    let listener: (event: ShellEvent) => void = () => {};
    const uncover = vi.fn();
    watchReturnCover(
      { onShellEvent: (l) => ((listener = l), Promise.resolve(() => {})), lockStatus: () => new Promise<LockStatus>((r) => answers.push(r)) },
      { closed: () => false, subscribe: () => () => {} },
      uncover,
      () => {},
    );
    listener(front);
    listener(front);
    answers[0]!({ state: "unlocked" } as LockStatus);
    await flush();
    expect(uncover).not.toHaveBeenCalled();
    answers[1]!({ state: "unlocked" } as LockStatus);
    await flush();
    expect(uncover).toHaveBeenCalledTimes(1);
  });

  it("says a drawn return is stale once the user has left again", async () => {
    const t = setup("unlocked");
    t.send(front);
    await flush();
    const current = t.uncover.mock.calls[0]![0] as () => boolean;
    expect(current()).toBe(true);
    t.send({ kind: "presence", state: "away" } as ShellEvent);
    expect(current()).toBe(false);
  });

  it("does nothing once stopped", async () => {
    const t = setup("unlocked");
    t.send(front);
    t.stop();
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
  });
});
