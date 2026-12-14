// The device-unlock facts for screens (app/deviceUnlock.ts, docs/design/MOBILE-UNLOCK.md).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import type { DeviceUnlockStatus } from "../api/generated/types";
import { keys, useBackend, useLockStatus } from "../api/queries";
import { useT } from "../i18n";
import { device, type DeviceInfo } from "./device";
import { monotonicMs } from "./monotonic";

/** The device-unlock status query. Read again whenever the vault's state changes; nothing is read
 * while `enabled` is false (a held sheet). */
export function useDeviceUnlockQuery(enabled = true) {
  const backend = useBackend();
  const lock = useLockStatus(enabled).data;
  return useQuery({
    queryKey: [keys.deviceUnlock[0], lock?.state ?? null, lock?.encrypted ?? null, lock?.walletsWithSecrets?.length ?? 0],
    queryFn: async (): Promise<DeviceUnlockStatus | null> => (backend.deviceUnlockStatus ? await backend.deviceUnlockStatus() : null),
    staleTime: 0,
    // Back in the app the PIN's wait is read again: the time away counted there, not here.
    refetchOnWindowFocus: "always",
    enabled,
  });
}

/** A phone has not yet said whether the open wallet is device-protected. A credential prompt
 * waits for it, so it never draws a passphrase field and then swaps it for the device button. */
export function useDeviceProtectedUnknown(): boolean {
  return useDeviceUnlockQuery().isPending && device.info.mobile;
}

/** What the phone offers and whether the open wallet is device-protected; `null` on the desktop
 * and before the engine answers. */
export function useDeviceUnlock(enabled = true): DeviceUnlockStatus | null {
  return useDeviceUnlockQuery(enabled).data ?? null;
}

/** A new app PIN can be asked for: the build makes PIN wallets, and this device can keep one. The
 * engine says why not (`pinReason`, e.g. no secure hardware on the Android emulator) before any PIN
 * pad shows, so nobody types a PIN twice to learn it was never possible. */
export function usePinAvailable(): boolean {
  const supported = useBackend().pinSupported === true;
  const status = useDeviceUnlock();
  // Only an answer offers a PIN: a status not yet read is not one this device can keep.
  return supported && status !== null && status.pinReason == null;
}

/** On a phone, whether a new PIN is offered, or `"waiting"` until the engine has said: a screen that
 * offers one waits, as onboarding's step does, never showing a PIN pad and then taking it back. A
 * computer offers none and never waits. */
export function usePinOffer(): boolean | "waiting" {
  const available = usePinAvailable();
  const pending = useDeviceUnlockPending();
  if (!device.info.mobile) return false;
  return pending ? "waiting" : available;
}

/** When a PIN wallet's wait (`pinWaitSecs`) ends, on [`monotonicMs`] (never the wall clock), timed
 * from the status read that reported it: every read (each refusal, each return to the app) starts
 * it afresh. `null`: no wait, or one an older read reported that is over by now. */
export function usePinWaitUntil(enabled = true): number | null {
  const query = useDeviceUnlockQuery(enabled);
  const secs = query.data?.pin ? (query.data.pinWaitSecs ?? 0) : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the reading's own moment
  const readAt = useMemo(() => monotonicMs(), [query.dataUpdatedAt]);
  const end = secs > 0 ? readAt + secs * 1000 : null;
  return end !== null && end > monotonicMs() ? end : null;
}

/** After a refused PIN: reads the status again (a wait it may have started, or the PIN gone);
 * `rechecking` holds the pad until the answer is in, so no key shows enabled that would be refused. */
export function usePinRecheck(): { rechecking: boolean; recheck: () => Promise<void> } {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(0);
  const recheck = useCallback(async () => {
    setPending((n) => n + 1);
    try {
      await queryClient.invalidateQueries({ queryKey: ["deviceUnlock"] });
    } finally {
      setPending((n) => n - 1);
    }
  }, [queryClient]);
  return { rechecking: pending > 0, recheck };
}

/** The engine has not yet answered for the vault's current state. */
export function useDeviceUnlockPending(): boolean {
  return useDeviceUnlockQuery().isPending;
}

/** Whether the open wallet is device-protected, and whether a phone has yet to hear it: until then
 * a passphrase field could be the wrong thing to show. */
export function useDeviceProtection(enabled = true): { isProtected: boolean; pending: boolean } {
  const query = useDeviceUnlockQuery(enabled);
  return { isProtected: query.data?.protected === true, pending: enabled && device.info.mobile && query.isPending };
}

/** The open wallet is device-protected: passphrase prompts become the device prompt. */
export function useDeviceProtected(enabled = true): boolean {
  return useDeviceUnlockQuery(enabled).data?.protected === true;
}

import { biometricMethod, type UnlockMethod } from "./deviceUnlock";

export { biometricIcon, biometricMethod, type UnlockMethod } from "./deviceUnlock";

export function unlockMethod(status: DeviceUnlockStatus | null, info: DeviceInfo = device.info): UnlockMethod {
  const biometric = status ? status.biometrics : info.capabilities.biometrics;
  if (!biometric) return info.os === "ios" ? "passcode" : "screenLock";
  return biometricMethod(info);
}

/** The open wallet's unlock method, named for a sentence ("Face ID", "passcode"). */
export function useUnlockMethodName(): string {
  const t = useT();
  return t(`lock.method.${unlockMethod(useDeviceUnlock())}`);
}
