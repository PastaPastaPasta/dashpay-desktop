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
  const stop = watchReturnCover(backend, gate, uncover);
  return {
    uncover,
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
    t.closeGate();
    expect(t.uncover).toHaveBeenCalledTimes(1);
  });

  it("takes an unread lock status as locked", async () => {
    const t = setup("fails");
    t.send(front);
    await flush();
    expect(t.uncover).not.toHaveBeenCalled();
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
