// A phone mixes only after a press on Mix that names an amount, and only up to it. The guard
// keeps that true across a stop, a lock, a failed or killed start, a restart and a wallet restored
// from a desktop: a run that reached its target is stopped, and CoinJoin that is on with nothing
// running is turned off. The coins stay where they are; only the on setting changes.

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Backend } from "../api/backend";
import type { CoinJoinSettings, CoinJoinStatus } from "../api/generated/types";
import { keys, useBackend } from "../api/queries";
import { device } from "../app/device";
import { phoneStartedAt } from "./mixAmount";

/** How long after a Mix press turned CoinJoin on the guard leaves it on with nothing running yet. */
export const PHONE_START_GRACE_MS = 30_000;

export type PhoneGuardApi = Pick<Backend, "coinjoinSettings" | "setCoinjoinSettings" | "coinjoinStatus" | "stopMixing" | "listWallets">;

/** The run reached the target its Mix press set: what is fully mixed covers it. */
export const reachedTarget = (s: CoinJoinStatus) => s.state === "mixing" && s.amountAndRounds.amount > 0 && s.balances.fullyMixed >= s.amountAndRounds.amount;

const settled = (s: CoinJoinStatus) => s.state === "idle" && s.sessions.length === 0;

export interface PhoneGuardWork {
  /** Wallets whose run reached its target. */
  stop: string[];
  /** CoinJoin is on and nothing runs once those stop. */
  turnOff: boolean;
  /** When a Mix press's grace ends, while it holds a turn-off back. */
  heldUntil: number | null;
}

export function phoneGuardWork(settings: CoinJoinSettings, statuses: CoinJoinStatus[], now: number, startedAt = phoneStartedAt()): PhoneGuardWork {
  const stop = statuses.filter(reachedTarget).map((s) => s.walletId);
  const quiet = settings.enabled && statuses.every((s) => settled(s) || stop.includes(s.walletId));
  const held = stop.length === 0 && now - startedAt < PHONE_START_GRACE_MS;
  return { stop, turnOff: quiet && !held, heldUntil: quiet && held ? startedAt + PHONE_START_GRACE_MS : null };
}

/** Turns CoinJoin off on a fresh read, keeping every other value, unless a wallet still mixes. */
export async function turnOffWhenQuiet(api: Pick<PhoneGuardApi, "coinjoinSettings" | "setCoinjoinSettings" | "coinjoinStatus" | "listWallets">, stopped: readonly string[] = []): Promise<void> {
  const now = await api.coinjoinSettings();
  if (!now.enabled) return;
  const wallets = (await api.listWallets()).filter((w) => !w.watchOnly && !stopped.includes(w.walletId));
  const states = await Promise.all(wallets.map((w) => api.coinjoinStatus(w.walletId)));
  if (states.some((s) => s.state === "mixing")) return;
  await api.setCoinjoinSettings({ ...now, enabled: false });
}

/** One pass on fresh reads: stop what reached its target, then turn off what is quiet. Best effort:
 * a failure waits for the next read. */
export async function runPhoneGuard(api: PhoneGuardApi, now = Date.now()): Promise<void> {
  const settings = await api.coinjoinSettings();
  const wallets = (await api.listWallets()).filter((w) => !w.watchOnly);
  const statuses = await Promise.all(wallets.map((w) => api.coinjoinStatus(w.walletId)));
  const work = phoneGuardWork(settings, statuses, now);
  for (const id of work.stop) await api.stopMixing(id).catch(() => null);
  if (work.turnOff) await turnOffWhenQuiet(api, work.stop);
}

/** Runs the guard on a phone whenever a wallet's mixer or the settings read changes. */
export function usePhoneMixingGuard(walletIds: readonly string[]) {
  const phone = device.info.mobile;
  const b = useBackend();
  const client = useQueryClient();
  const settings = useQuery({ queryKey: keys.coinjoinSettings, queryFn: () => b.coinjoinSettings(), enabled: phone });
  const statuses = useQueries({ queries: walletIds.map((id) => ({ queryKey: keys.coinjoinStatus(id), queryFn: () => b.coinjoinStatus(id), enabled: phone })) });
  const [, tick] = useState(0);
  const running = useRef(false);
  const read = statuses.map((q) => q.data);
  const ready = phone && settings.data !== undefined && read.every((s) => s !== undefined);
  const work = ready ? phoneGuardWork(settings.data, read as CoinJoinStatus[], Date.now()) : null;
  const due = work !== null && (work.stop.length > 0 || work.turnOff);
  const signature = due ? `${work.stop.join(",")}:${work.turnOff}:${read.map((s) => s?.state).join(",")}` : null;
  useEffect(() => {
    if (signature === null || running.current) return;
    running.current = true;
    void runPhoneGuard(b)
      .catch(() => null)
      .finally(() => {
        running.current = false;
        void client.invalidateQueries({ queryKey: keys.coinjoinAll });
      });
  }, [signature, b, client]);
  const heldUntil = work?.heldUntil ?? null;
  useEffect(() => {
    if (heldUntil === null) return;
    const t = window.setTimeout(() => tick((n) => n + 1), Math.max(0, heldUntil - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [heldUntil]);
}
