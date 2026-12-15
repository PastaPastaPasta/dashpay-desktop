// The app PIN's names for the screens, from the native lane's contract (app/deviceUnlock.ts,
// docs/design/MOBILE-UNLOCK.md "App PIN (contract)").

import type { DeviceUnlockStatus } from "../api/generated/types";
import type { Translate } from "../i18n";

export { isPinCredential, isWellFormedPin, PIN_LENGTH, pinCredential } from "./deviceUnlock";

/** The open (or locked) wallet is protected by an app PIN. */
/** From this many tries left, the line says what the last one does (U4). */
export const FEW_PIN_TRIES = 3;

/** The tries left before the PIN goes, as one short line: the count, and for the last few what
 * the last one does. */
export function triesLeftText(t: Translate, left: number): string {
  return t(left <= FEW_PIN_TRIES ? "lock.pin.lastTries" : "lock.pin.triesLeft", { count: left });
}

/** A wrong PIN's one line: "Wrong PIN" alone, with the count once only a few tries remain
 * ("Wrong PIN · 3 tries left" … "Wrong PIN · 1 try left"). */
export function wrongPinText(t: Translate, left: number): string {
  return left <= FEW_PIN_TRIES ? t("components.pin.wrongLeft", { left: t("lock.pin.triesLeft", { count: left }) }) : t("components.pin.wrong");
}

export const isPinWallet = (status: DeviceUnlockStatus | null | undefined): boolean => status?.pin === true;
