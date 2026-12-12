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
/** Where the shell can see a return still being decided: it never uncovers a page that says so. */
type Mark = (pending: boolean) => void;

// Clearing removes only this page's own mark: the shell's "away" (it covered the app) stays.
const markRoot: Mark = (pending) => {
  const root = document.documentElement.dataset;
  if (pending) root.dwReturn = "pending";
  else if (root.dwReturn === "pending") delete root.dwReturn;
};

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
    mark(false);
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
      if (was) mark(false);
      return;
    }
    mark(true);
    void backend.lockStatus().then(
      (status) => {
        if (mine !== generation) return;
        lockFirst = status.state === "locked";
        check();
      },
      // Unread, it is taken as locked; no longer pending, so the shell uncovers a live page after
      // its wait if the gate never closes.
      () => {
        if (mine !== generation) return;
        lockFirst = true;
        mark(false);
        check();
      },
    );
  });
  return () => {
    live = false;
    if (waiting) mark(false);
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
