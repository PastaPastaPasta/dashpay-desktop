import { describe, expect, it } from "vitest";
import type { PaymentSyncName } from "../../api/generated/types";
import { appError } from "../../onboarding/testWorld";
import { paymentSyncText, syncRefusalText } from "./paymentSync";

describe("why a payment that moves Dash first can't start", () => {
  it("is the same sentence in the review and in the engine's refusal, one for each state", () => {
    const states: Record<Exclude<PaymentSyncName, "ready">, string> = {
      starting: "still starting",
      checking: "checking its stored blocks",
      stopped: "Syncing has stopped",
      rescanning: "The wallet is still syncing. Try again once it has finished.",
      rescanInterrupted: "The last check was interrupted",
      rescanFirst: "held until a check finishes",
    };
    for (const [state, words] of Object.entries(states)) {
      const refusal = appError("platform.sync_not_ready", { kind: "reason", reason: state });
      expect(paymentSyncText(state as PaymentSyncName)).toContain(words);
      expect(syncRefusalText(refusal)).toBe(paymentSyncText(state as PaymentSyncName));
    }
    expect(paymentSyncText("ready")).toBeNull();
  });
});
