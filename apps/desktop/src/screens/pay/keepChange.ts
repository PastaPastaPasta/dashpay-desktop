// Coin control: Dash Core's "Keep custom change address" preference (QT-073, #1418).
// Kept per-device in localStorage (the boolean preference globally, the remembered address per
// wallet and network so switching wallets or networks never crosses addresses).

import { useSyncExternalStore } from "react";
import type { AddressClass } from "../../api/generated/types";
import { DEFAULT_ADVANCED, type Advanced } from "./model";

export const KEEP_CHANGE_KEY = "dashpay.pay.keepChangeAddress";
export const CUSTOM_CHANGE_PREFIX = "dashpay.pay.customChangeAddress:";

const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

function storageKeys(): string[] {
  if (typeof localStorage === "undefined") return [];
  if (typeof localStorage.length === "number" && typeof localStorage.key === "function") {
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null) out.push(k);
    }
    return out;
  }
  return Object.keys(localStorage);
}

export function customChangeKey(walletId: string, network: string): string {
  return `${CUSTOM_CHANGE_PREFIX}${walletId}:${network}`;
}

export function readKeepChangeAddress(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEEP_CHANGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearAllCustomChangeAddresses(): void {
  try {
    if (typeof localStorage === "undefined") return;
    for (const k of storageKeys()) {
      if (k.startsWith(CUSTOM_CHANGE_PREFIX)) localStorage.removeItem(k);
    }
  } catch {
    // Ignore restricted storage contexts.
  }
}

export function writeKeepChangeAddress(keep: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      if (keep) localStorage.setItem(KEEP_CHANGE_KEY, "1");
      else {
        localStorage.removeItem(KEEP_CHANGE_KEY);
        clearAllCustomChangeAddresses();
      }
    }
  } catch {
    // Ignore restricted storage contexts.
  }
  notify();
}

export function readCustomChangeAddress(walletId: string, network: string): string | null {
  if (!readKeepChangeAddress()) return null;
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(customChangeKey(walletId, network));
    const trimmed = raw?.trim() ?? "";
    return trimmed === "" ? null : trimmed;
  } catch {
    return null;
  }
}

export function writeCustomChangeAddress(walletId: string, network: string, address: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    const key = customChangeKey(walletId, network);
    const trimmed = address?.trim() ?? "";
    if (readKeepChangeAddress() && trimmed !== "") localStorage.setItem(key, trimmed);
    else localStorage.removeItem(key);
  } catch {
    // Ignore restricted storage contexts.
  }
  notify();
}

/** Persists `address` only after active-network address validation accepts it as a Core address
 * and no newer edit has superseded this check. Clearing/empty removes any stored address at once. */
export async function persistValidatedChangeAddress(
  classify: (network: string, text: string) => Promise<AddressClass>,
  walletId: string,
  network: string,
  address: string | null,
  isCurrent: () => boolean,
): Promise<boolean> {
  const trimmed = address?.trim() ?? "";
  if (trimmed === "") {
    writeCustomChangeAddress(walletId, network, null);
    return false;
  }
  if (!readKeepChangeAddress()) return false;
  let cls: AddressClass;
  try {
    cls = await classify(network, trimmed);
  } catch {
    return false;
  }
  if (!isCurrent() || !readKeepChangeAddress()) return false;
  if (cls.kind !== "core") return false;
  writeCustomChangeAddress(walletId, network, trimmed);
  return true;
}

export function forgetWalletCustomChangeAddress(walletId: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    const prefix = `${CUSTOM_CHANGE_PREFIX}${walletId}:`;
    for (const k of storageKeys()) {
      if (k.startsWith(prefix)) localStorage.removeItem(k);
    }
  } catch {
    // Ignore restricted storage contexts.
  }
}

export function resetKeepChangeSettings(): void {
  writeKeepChangeAddress(false);
}

/** Initial Coin Control state for a fresh payment form, pre-filling the remembered custom change
 * address when the preference is enabled. */
export function initialAdvanced(walletId: string, network: string, over?: Partial<Advanced>): Advanced {
  return {
    ...DEFAULT_ADVANCED,
    changeAddress: readCustomChangeAddress(walletId, network),
    ...over,
  };
}

export function subscribeKeepChangeAddress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeepChangeAddress(): boolean {
  return useSyncExternalStore(subscribeKeepChangeAddress, readKeepChangeAddress, () => false);
}
