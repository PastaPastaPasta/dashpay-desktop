// Join invitation QR read races (#1947): Back while saving does not open the invitation, and
// an invalid refusal from a superseded read is dropped.

import { describe, expect, it } from "vitest";
import { readInvitationQr } from "./Claim";

describe("readInvitationQr (#1947)", () => {
  it("cancels if Back is pressed while stashInvitation is still saving", async () => {
    let latest = true;
    let resolveStash!: (id: string) => void;
    const promise = readInvitationQr(
      async () => ["dashpay://invite?code=abc"],
      () => new Promise<string>((resolve) => { resolveStash = resolve; }),
      () => latest,
    );
    await Promise.resolve();
    latest = false;
    resolveStash("link-123");
    expect(await promise).toEqual({ kind: "cancelled" });
  });

  it("drops the invalid refusal when a newer read or cancel supersedes it", async () => {
    let latest = true;
    let rejectStash!: (e: Error) => void;
    const promise = readInvitationQr(
      async () => ["not-an-invite"],
      () => new Promise<string>((_, reject) => { rejectStash = reject; }),
      () => latest,
    );
    await Promise.resolve();
    latest = false;
    rejectStash(new Error("invitation.invalid"));
    expect(await promise).toEqual({ kind: "cancelled" });
  });

  it("returns saved for a valid code and invalid when all codes fail while still latest", async () => {
    expect(
      await readInvitationQr(
        async () => ["bad", "dashpay://invite?code=ok"],
        async (text) => {
          if (text === "bad") throw new Error("nope");
          return "link-ok";
        },
        () => true,
      ),
    ).toEqual({ kind: "saved", linkId: "link-ok" });

    expect(
      await readInvitationQr(
        async () => ["bad"],
        async () => {
          throw new Error("nope");
        },
        () => true,
      ),
    ).toEqual({ kind: "invalid" });
  });
});
