// After an unlock the lock screen stays drawn, its controls off, while the wallet's views mount under
// it unseen, until Home shows its figures (another page: once the wallet is read) or
// `UNLOCK_COVER_MS` has passed (app/App.tsx). It begins only once the engine said the vault opened.

import { useEffect, useSyncExternalStore } from "react";

export const UNLOCK_COVER_MS = 1_500;

let figuresAt = -1;
const listeners = new Set<() => void>();

/** Home's total says when it shows figures. */
export function useHomeFigures(shown: boolean) {
  useEffect(() => {
    if (!shown) return;
    figuresAt = performance.now();
    listeners.forEach((l) => l());
  }, [shown]);
}

/** When Home's total last began to show figures, on `performance.now()`'s clock. */
export function useHomeFiguresAt(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => figuresAt,
  );
}
