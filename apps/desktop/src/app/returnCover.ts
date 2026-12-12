// A phone's shell lays a cover over the app as it stops (tauri-plugin-dw-device: Android
// Privacy.kt, iOS Cover.swift) and keeps it until the renderer has drawn the return, so the wallet
// as it was before leaving never shows again. The shell decides Auto-Lock before it says `front`
// (dw-app shell/mobile.rs), so the lock status read then is the one to draw: locked, the cover goes
// once the wallet gate has closed (the wallet's views are gone, the lock screen is up); otherwise
// at once.

import { useEffect } from "react";
import type { Backend } from "../api/backend";
import { subscribeWalletGate, walletGateClosed } from "../api/lockGate";
import { device } from "./device";

type Gate = { closed(): boolean; subscribe(listener: () => void): () => void };
/**
 * Where the shell can read how far a return got (the root's `data-dw-return`): the shell writes
 * `away` as it covers the app; `pending` once the shell's `front` came and the return is being
 * decided; `drawn` once it is drawn. Android's shell lifts its cover on its own only from a page
 * that reads `drawn` after it sent that return's `front`; iOS's Cover.swift still has its own
 * timed fallbacks.
 */
type Mark = (state: "pending" | "drawn" | "away") => void;

/** Only a pending return moves on: the shell's `away` written after it (a new stop) stays. */
export const markOn =
  (root: { dwReturn?: string }): Mark =>
  (state) => {
    if (state === "pending") root.dwReturn = "pending";
    else if (root.dwReturn === "pending") root.dwReturn = state;
  };

const markRoot: Mark = (state) => markOn(document.documentElement.dataset)(state);

/** An unread lock status is taken as locked, and asked again, each wait longer, up to the last. */
const STATUS_RETRY_MS = 300;
const STATUS_RETRY_MAX_MS = 5_000;

/** Calls `uncover` once per return, when its frame holds nothing of the wallet that should not show;
 * `current()` says, when the frame is drawn, whether that return is still the latest. */
export function watchReturnCover(
  backend: Pick<Backend, "onShellEvent" | "lockStatus">,
  gate: Gate,
  uncover: (current: () => boolean) => void,
  mark: Mark = markRoot,
): () => void {
  // After a `front`: whether the gate must be closed first; `null` while the status is read.
  let lockFirst: boolean | null = null;
  let waiting = false;
  let live = true;
  // Each presence event starts over: an answer or a frame for an earlier return is dropped.
  let generation = 0;
  const check = () => {
    if (!live || !waiting || lockFirst === null || (lockFirst && !gate.closed())) return;
    waiting = false;
    lockFirst = null;
    mark("drawn");
    const mine = generation;
    uncover(() => live && mine === generation);
  };
  const unsubscribe = gate.subscribe(check);
  const off = backend.onShellEvent((event) => {
    if (event.kind !== "presence") return;
    const mine = ++generation;
    const was = waiting;
    waiting = event.state === "front";
    lockFirst = null;
    if (!waiting) {
      if (was) mark("away");
      return;
    }
    mark("pending");
    const read = (wait: number): void =>
      void backend.lockStatus().then(
        (status) => {
          if (mine !== generation) return;
          lockFirst = status.state === "locked";
          check();
        },
        () => {
          if (mine !== generation) return;
          // Unread, it is taken as locked: a closed gate lifts the cover now; else ask again.
          lockFirst = true;
          check();
          if (!waiting) return;
          setTimeout(() => {
            if (live && mine === generation && waiting) read(Math.min(wait * 2, STATUS_RETRY_MAX_MS));
          }, wait);
        },
      );
    read(STATUS_RETRY_MS);
  });
  return () => {
    live = false;
    unsubscribe();
    void off.then((f) => f(), () => undefined);
  };
}

/** After React has committed the change the gate announced; the shell then waits for its frame. */
const afterCommit = (f: () => void) => requestAnimationFrame(() => setTimeout(f));

export function useReturnCover(backend: Pick<Backend, "onShellEvent" | "lockStatus">) {
  useEffect(() => {
    if (!device.coversReturns) return;
    return watchReturnCover(backend, { closed: walletGateClosed, subscribe: subscribeWalletGate }, (current) =>
      afterCommit(() => {
        if (current()) device.uncover();
      }),
    );
  }, [backend]);
}
