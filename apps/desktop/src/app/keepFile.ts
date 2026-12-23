// The wallets whose "keep the file" line someone has read and closed. Such a wallet comes back only from
// the file or keys it was added with (`cameWithoutPhrase`): the page that ends its import says so, and Home
// says it until then. What is kept is that it was read, never that it is owed, so an app that ended or
// locked in the middle of an import owes it too, and a store that loses this says it once more.

import { useSyncExternalStore } from "react";
import type { WalletSummary } from "../api/generated/types";

const STORAGE_KEY = "dashwallet.keep-file-read";

const listeners = new Set<() => void>();
let read: readonly string[] | null = null;

function readIds(): readonly string[] {
  if (read) return read;
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = value ? JSON.parse(value) : [];
    read = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    read = [];
  }
  return read;
}

function write(ids: readonly string[]) {
  read = ids;
  try {
    if (ids.length > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // A store that refuses writes: this page still remembers until it closes.
  }
  for (const listener of listeners) listener();
}

/** Someone closed the line about these wallets. */
export function noteKeepFileRead(walletIds: readonly string[]) {
  const ids = readIds();
  const added = walletIds.filter((id) => !ids.includes(id));
  if (added.length > 0) write([...ids, ...added]);
}

/** The wallet was removed: one added again under its id is told of again. */
export function forgetKeepFileRead(walletId: string) {
  const ids = readIds();
  if (ids.includes(walletId)) write(ids.filter((id) => id !== walletId));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && e.key !== STORAGE_KEY) return;
    read = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The wallets whose line was read, kept current. */
export const useKeepFileRead = (): readonly string[] => useSyncExternalStore(subscribe, readIds, () => []);

/** Its recovery phrase does not bring all of this wallet back: it has none, or a file gave it more. */
export const cameWithoutPhrase = (w: Pick<WalletSummary, "watchOnly" | "hasMnemonic" | "legacyIssued">): boolean => !w.watchOnly && !(w.hasMnemonic && !w.legacyIssued);

/** Tests: drop this page's copy. */
export function resetKeepFileCache() {
  read = null;
}
