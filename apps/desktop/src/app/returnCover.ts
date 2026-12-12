// A phone's shell lays a cover over the app as it stops (Android: tauri-plugin-dw-device
// Privacy.kt) and keeps it until the renderer has drawn the return, so the wallet as it was before
// leaving never shows again. The shell decides Auto-Lock before it says `front` (dw-app
// shell/mobile.rs), so the lock status read then is the one to draw: locked, the cover goes once the
// wallet gate has closed (the wallet's views are gone, the lock screen is up); otherwise at once.

import { useEffect } from "react";
import type { Backend } from "../api/backend";
import { subscribeWalletGate, walletGateClosed } from "../api/lockGate";
import { device } from "./device";

type Gate = { closed(): boolean; subscribe(listener: () => void): () => void };

/** Calls `uncover` once per return, when its frame holds nothing of the wallet that should not show. */
export function watchReturnCover(backend: Pick<Backend, "onShellEvent" | "lockStatus">, gate: Gate, uncover: () => void): () => void {
  // After a `front`: whether the gate must be closed first; `null`, no return waits.
  let lockFirst: boolean | null = null;
  let live = true;
  const check = () => {
    if (!live || lockFirst === null || (lockFirst && !gate.closed())) return;
    lockFirst = null;
    uncover();
  };
  const unsubscribe = gate.subscribe(check);
  const off = backend.onShellEvent((event) => {
    if (event.kind !== "presence" || event.state !== "front") return;
    // Unread, it is taken as locked: the shell uncovers a live page that never says so itself.
    void backend.lockStatus().then(
      (status) => {
        lockFirst = status.state === "locked";
        check();
      },
      () => {
        lockFirst = true;
        check();
      },
    );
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
    return watchReturnCover(backend, { closed: walletGateClosed, subscribe: subscribeWalletGate }, () => afterCommit(() => device.uncover()));
  }, [backend]);
}
