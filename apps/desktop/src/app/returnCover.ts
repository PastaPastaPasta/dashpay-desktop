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
 * decided; `drawn` once it is drawn. The shell lifts its cover on its own only from a page that
 * reads `drawn`: never before `front`.
 */
type Mark = (state: "pending" | "drawn" | "away") => void;

// Only a pending return moves on: the shell's "away" written after it (a new stop) stays.
const markRoot: Mark = (state) => {
  const root = document.documentElement.dataset;
  if (state === "pending") root.dwReturn = "pending";
  else if (root.dwReturn === "pending") root.dwReturn = state;
};

/** How often an unread lock status is asked again before the return waits for the gate. */
const STATUS_TRIES = 3;
const STATUS_RETRY_MS = 300;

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
    const read = (tries: number): void =>
      void backend.lockStatus().then(
        (status) => {
          if (mine !== generation) return;
          lockFirst = status.state === "locked";
          check();
        },
        () => {
          if (mine !== generation) return;
          if (tries > 1) {
            setTimeout(() => read(tries - 1), STATUS_RETRY_MS);
            return;
          }
          // Unread, it is taken as locked: the cover stays until the gate closes.
          lockFirst = true;
          check();
        },
      );
    read(STATUS_TRIES);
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
