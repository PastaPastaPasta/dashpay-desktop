// What Home's bar shows of the balance once the balance itself has scrolled under it: the total as
// Home draws it, and whether it is under the bar now. Overview writes it; the top bar reads it.

import { useSyncExternalStore } from "react";

export interface HomeTop {
  /** The total as the hero shows it (already masked in discreet mode); empty while there is none. */
  text: string;
  unit: string;
  /** The hero's total is under the bar. */
  mini: boolean;
}

let state: HomeTop = { text: "", unit: "", mini: false };
const listeners = new Set<() => void>();

function set(next: Partial<HomeTop>) {
  const merged = { ...state, ...next };
  if (merged.text === state.text && merged.unit === state.unit && merged.mini === state.mini) return;
  state = merged;
  for (const listener of listeners) listener();
}

export const setHomeTotal = (text: string, unit: string) => set({ text, unit });
export const setHomeMini = (mini: boolean) => set({ mini });

export function useHomeTop(): HomeTop {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
