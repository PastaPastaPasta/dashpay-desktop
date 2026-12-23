// Moving a username from an identity the wallet doesn't hold, with one of that identity's private
// keys: what the check's answers and the move's refusals say.

import { hasCode } from "../api/backend";
import type { OldIdentityCheck } from "../api/generated/types";
import { t } from "../i18n";

export type FoundOldIdentity = Extract<OldIdentityCheck, { kind: "ready" }>;

/** Why a key can't move a username. */
export function refusalText(check: Exclude<OldIdentityCheck, FoundOldIdentity>): string {
  return t(`dashpay.oldIdentity.problem.${check.kind}`);
}

export function checkErrorText(e: unknown): string {
  return hasCode(e, "platform.timeout") ? t("common.tookTooLong") : t("dashpay.oldIdentity.problem.unavailable");
}

/** A move's failure. It says that nothing moved only when Platform refused it or it was never sent. */
export function moveErrorText(e: unknown): string {
  if (hasCode(e, "platform.insufficient_credits")) return t("dashpay.oldIdentity.problem.credits");
  if (hasCode(e, "platform.unavailable")) return t("dashpay.oldIdentity.problem.unavailable");
  if (hasCode(e, "invalid_argument") || hasCode(e, "internal")) return t("dashpay.oldIdentity.problem.failed");
  return t("dashpay.oldIdentity.problem.unsure");
}
