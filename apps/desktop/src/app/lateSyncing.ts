import { useEffect, useRef, useState } from "react";
import { rawSync, watchSync } from "../api/syncDisplay";

const SYNCING_AFTER_MS = 1_000;

/** That the chip showed a wallet's syncing form and its sync has not ended since: a bare flag, for the
 * Home an unlock draws again, which then shows the form at once instead of waiting a second. Nothing of
 * the wallet is kept. The engine's readings, which come while the wallet is locked too, clear it when
 * the sync stops, or when the network sync it was showing for reaches the tip; Home clears it once it
 * shows no sync, and another wallet's Home clears it. */
let carried: { owner: object; walletId: string; stop: () => void } | null = null;

function forget() {
  carried?.stop();
  carried = null;
}

const carries = (owner: object, walletId: string) => carried !== null && carried.owner === owner && carried.walletId === walletId;

function carry(owner: object, walletId: string) {
  if (carries(owner, walletId)) return;
  forget();
  let behind = rawSync(owner)?.caughtUp === false;
  const stop = watchSync(owner, () => {
    const raw = rawSync(owner);
    if (!raw) return;
    if (!raw.running || (behind && raw.caughtUp)) forget();
    else if (!raw.caughtUp) behind = true;
  });
  carried = { owner, walletId, stop };
}

/** Home's sync line for its chip: while `syncing` (the line is a syncing one), it shows once syncing
 * has lasted a second (from the chip's start too), the line before it staying meanwhile; any other
 * line shows at once. A Home drawn again while the same sync goes on (an unlock) shows it at once. */
export function useLateSyncing(line: string, syncing: boolean, owner: object, walletId: string): string {
  const before = useRef(syncing ? "" : line);
  if (!syncing) before.current = line;
  const [late, setLate] = useState(() => syncing && carries(owner, walletId));
  useEffect(() => {
    if (carried && carried.walletId !== walletId) forget();
    if (!syncing) {
      setLate(false);
      if (carries(owner, walletId)) forget();
      return;
    }
    if (carries(owner, walletId)) {
      setLate(true);
      return;
    }
    setLate(false);
    const t = window.setTimeout(() => {
      setLate(true);
      carry(owner, walletId);
    }, SYNCING_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [syncing, owner, walletId]);
  return !syncing || late ? line : before.current;
}

/** Tests: forget the flag. */
export function resetLateSyncing() {
  forget();
}
