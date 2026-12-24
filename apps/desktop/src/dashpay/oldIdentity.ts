// Moving a username from an identity the wallet doesn't hold, with one of that identity's private
// keys: what the check's answers and the move's refusals say.

import { hasCode } from "../api/backend";
import type { OldIdentityCheck } from "../api/generated/types";
import { platformHoldText } from "../api/platformHold";
import { t } from "../i18n";

export type FoundOldIdentity = Extract<OldIdentityCheck, { kind: "ready" }>;

/** Why a key can't move a username. */
export function refusalText(check: Exclude<OldIdentityCheck, FoundOldIdentity>): string {
  return t(`dashpay.oldIdentity.problem.${check.kind}`);
}

/** A failure from before anything is signed: a hold, or a read of Platform. */
function readErrorText(e: unknown, sending: boolean): string | null {
  const held = platformHoldText(e, sending);
  if (held) return held;
  if (hasCode(e, "platform.context_unavailable")) return t("dashpay.registration.startError.notSynced");
  if (hasCode(e, "platform.timeout")) return t("common.tookTooLong");
  if (hasCode(e, "platform.signer_unavailable")) return t("dashpay.join.watchOnly");
  if (hasCode(e, "platform.unavailable") || hasCode(e, "platform.trust_mismatch")) return t("dashpay.oldIdentity.problem.unavailable");
  return null;
}

export function checkErrorText(e: unknown): string {
  return readErrorText(e, false) ?? t("dashpay.oldIdentity.problem.unavailable");
}

/** Whether a failed move may have gone out all the same: no refusal, nor a read that failed first. */
export function mayHaveMoved(e: unknown): boolean {
  const refused = ["platform.insufficient_credits", "platform.signer_unavailable", "invalid_argument", "identity.not_found", "internal"] as const;
  return platformHoldText(e, true) === null && !refused.some((code) => hasCode(e, code));
}

/** A move's failure. A transition that went out unanswered is `platform.broadcast_unknown`; an
 * unknown code may be one too, so it never says that nothing moved. Nor does a refusal after an
 * earlier try at the same name that `mayHaveMoved`: the name may have changed hands by that try. */
export function moveErrorText(e: unknown, earlier = false): string {
  const early = readErrorText(e, true);
  if (early) return early;
  if (hasCode(e, "platform.insufficient_credits")) return t("dashpay.oldIdentity.problem.credits");
  if (!earlier && (["invalid_argument", "identity.not_found", "internal"] as const).some((code) => hasCode(e, code))) return t("dashpay.oldIdentity.problem.failed");
  return t("dashpay.oldIdentity.problem.unsure");
}
