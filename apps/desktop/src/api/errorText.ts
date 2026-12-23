// What the app says for a failed call: its own words for the error's code. The engine's `message` is English for
// the log and never shown.
import { t } from "../i18n";
import { failureText } from "../onboarding/model";
import { isAppError } from "./backend";

/** An error the app raises itself, `message` its own words in the user's language: shown as it is. */
export class Said extends Error {}

/** Refusals that share the code `invalid_argument` and say why only in the engine's words: money that may have
 * gone, a card's price far over its worth, and coins a payment that must arrive soon can't take. */
export const DETAILS = [
  [/A payment was already started for this/, "pay.error.orderStarted"],
  [/This swap was already sent\. Its deposit address must not be paid again/, "pay.error.swapSent"],
  [/asks for far more DASH than this card is worth/, "pay.error.farOver"],
  [/has to arrive within minutes\. Choose coins that are not waiting/, "pay.error.waitsForIncoming"],
] as const;

const detail = (e: unknown) => (isAppError(e) && e.code === "invalid_argument" ? DETAILS.find(([words]) => words.test(e.message))?.[1] : undefined);

/** An order or a swap refused because a payment for it already went, or may have: it must not be paid again. */
export const alreadyPaid = (e: unknown): boolean => ["pay.error.orderStarted", "pay.error.swapSent"].some((key) => key === detail(e));

/** Whether `errorMessage` says more of `e` than that it went wrong. */
export const saysWhy = (e: unknown): boolean =>
  e instanceof Said || (isAppError(e) && (detail(e) !== undefined || failureText(e) !== t("onboarding.error.withCode", { code: e.code })));

/** The sentence for anything a call or a query may throw, never the engine's own words. */
export function errorMessage(e: unknown): string {
  if (e instanceof Said) return e.message;
  const key = detail(e);
  return key ? t(key) : failureText(e);
}
