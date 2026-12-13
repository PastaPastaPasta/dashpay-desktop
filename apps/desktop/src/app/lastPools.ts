import { useEffect, useMemo } from "react";
import type { PoolReading } from "../format/homeBalance";

/** Shielded's and Platform's last figures on this install, per network and wallet: Home counts them
 * while a cold start reads the pools again (the engine has no figure until its account is open),
 * with a syncing mark, and the fresh figure replaces them in place. */
const PREFIX = "dashpay.last-pools:";

type LastPools = { shielded?: number; platform?: number };
type Pool = keyof LastPools;

const key = (network: string, walletId: string) => `${PREFIX}${network}:${walletId}`;

export function readLastPools(network: string, walletId: string): LastPools {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(network, walletId)) ?? "{}");
    if (!value || typeof value !== "object") return {};
    const out: LastPools = {};
    for (const pool of ["shielded", "platform"] as const) {
      const n = (value as Record<string, unknown>)[pool];
      if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) out[pool] = n;
    }
    return out;
  } catch {
    return {};
  }
}

/** Keeps each pool's fresh figure, and drops one the wallet no longer has. */
export function rememberPools(network: string, walletId: string, readings: Record<Pool, PoolReading>): void {
  const last = readLastPools(network, walletId);
  const next: LastPools = { ...last };
  for (const pool of ["shielded", "platform"] as const) {
    const r = readings[pool];
    if (typeof r === "number") next[pool] = r;
    else if (r === "absent") delete next[pool];
  }
  if (next.shielded === last.shielded && next.platform === last.platform) return;
  try {
    if (next.shielded === undefined && next.platform === undefined) localStorage.removeItem(key(network, walletId));
    else localStorage.setItem(key(network, walletId), JSON.stringify(next));
  } catch {
    return;
  }
}

/** Forgets `walletId`'s figures on every network (the wallet was removed or wiped). */
export function forgetLastPools(walletId: string, keys: readonly string[]): void {
  try {
    for (const k of keys) if (k.startsWith(PREFIX) && k.endsWith(`:${walletId}`)) localStorage.removeItem(k);
  } catch {
    return;
  }
}

export interface ShownPools {
  shielded: PoolReading;
  platform: PoolReading;
  /** The pool shows its last figure from an earlier session while it is read again. */
  lastKnown: Record<Pool, boolean>;
}

/** The pools as Home counts them: a pool still loading shows its last figure from an earlier session
 * where there is one; every fresh figure is kept for the next start. */
export function useShownPools(network: string, walletId: string, shielded: PoolReading, platform: PoolReading): ShownPools {
  const last = useMemo(() => readLastPools(network, walletId), [network, walletId]);
  useEffect(() => rememberPools(network, walletId, { shielded, platform }), [network, walletId, shielded, platform]);
  const shown = (pool: Pool, r: PoolReading): PoolReading => (r === "loading" && last[pool] !== undefined ? last[pool] : r);
  return {
    shielded: shown("shielded", shielded),
    platform: shown("platform", platform),
    lastKnown: { shielded: shielded === "loading" && last.shielded !== undefined, platform: platform === "loading" && last.platform !== undefined },
  };
}
