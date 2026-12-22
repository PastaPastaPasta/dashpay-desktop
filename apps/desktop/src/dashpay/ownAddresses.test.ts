// The addresses an own profile publishes that aren't the wallet's: what the engine reports, one update
// that puts the wallet's own back, and a choice to keep them that holds for those addresses only.

import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IpcBackend } from "../api/tauri";
import type { TipAddresses, TipKindName } from "../api/generated/types";
import { IDENTITY } from "../fixture/dashpay";
import { installFixture } from "../fixture/index";
import { FIXTURE_WALLET_ID } from "../fixture/scenarios";
import { GrantModel } from "../tools/grant";
import { isKept, keep, putOwnBack, readUnowned, unownedKey, unownedKinds } from "./ownAddresses";

const OTHER: TipAddresses = { revision: "3", core: "y" + "x".repeat(33), platform: "tdash1" + "z".repeat(38), shielded: null };

describe("addresses in an own profile that aren't the wallet's", () => {
  let backend: IpcBackend;
  let fixture: ReturnType<typeof installFixture>;

  beforeEach(() => {
    vi.stubGlobal("window", globalThis);
    fixture = installFixture({ scenario: "dashpay-registered" });
    backend = new IpcBackend("fixture");
  });
  afterEach(() => {
    clearMocks();
    vi.unstubAllGlobals();
  });

  function publish(kinds: TipKindName[]) {
    const dp = fixture.world.dashpay!;
    dp.tips![IDENTITY.alice] = { ...OTHER };
    dp.unowned = { [IDENTITY.alice]: kinds };
  }

  const read = async () => readUnowned(backend, FIXTURE_WALLET_ID, await backend.identities(FIXTURE_WALLET_ID));

  it("are none while every published address is the wallet's", async () => {
    expect(await read()).toEqual([]);
    publish([]);
    expect(await read()).toEqual([]);
  });

  it("are replaced by the wallet's own in one update", async () => {
    publish(["core", "platform"]);
    const [found] = await read();
    expect(found).toMatchObject({ identity: IDENTITY.alice, username: "alice" });
    expect(unownedKinds(found.addresses)).toEqual(["core", "platform"]);

    const grants = new GrantModel(backend);
    const replace = vi.spyOn(backend, "dashpayReplaceTipAddresses");
    const done = putOwnBack(backend, grants, FIXTURE_WALLET_ID, found);
    void done.catch(() => null);
    await vi.waitFor(() => expect(grants.pending !== null || replace.mock.calls.length > 0).toBe(true));
    if (grants.pending) expect(await grants.submit("demo")).toBe(true);
    expect(await done).toBe(true);
    expect(replace).toHaveBeenCalledOnce();
    const now = fixture.world.dashpay!.tips![IDENTITY.alice];
    expect(now.revision).toBe("4");
    expect([now.core, now.platform]).not.toContain(OTHER.core);
    expect(now.platform).not.toBe(OTHER.platform);
    expect(await read()).toEqual([]);
  });

  it("stay kept for those addresses only", () => {
    const found = { identity: "id", username: null, addresses: OTHER };
    expect(isKept("w", unownedKey(found))).toBe(false);
    keep("w", unownedKey(found));
    expect(isKept("w", unownedKey(found))).toBe(true);
    expect(isKept("other wallet", unownedKey(found))).toBe(false);
    expect(isKept("w", unownedKey({ ...found, addresses: { ...OTHER, core: "yanother" } }))).toBe(false);
  });
});
