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
import { keep, notKept, putOwnBack, readUnowned, unownedKinds, type UnownedAddresses } from "./ownAddresses";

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
    expect(await read()).toEqual({ found: [], unread: false });
    publish([]);
    expect(await read()).toEqual({ found: [], unread: false });
  });

  it("are replaced by the wallet's own in one update", async () => {
    publish(["core", "platform"]);
    const [found] = (await read()).found;
    expect(found).toMatchObject({ identity: IDENTITY.alice, username: "alice" });
    expect(unownedKinds(found.addresses)).toEqual(["core", "platform"]);

    const grants = new GrantModel(backend);
    const replace = vi.spyOn(backend, "dashpayReplaceTipAddresses");
    const done = putOwnBack(backend, grants, FIXTURE_WALLET_ID, found);
    void done.catch(() => null);
    await vi.waitFor(() => expect(grants.pending !== null || replace.mock.calls.length > 0).toBe(true));
    if (grants.pending) expect(await grants.submit("demo")).toBe(true);
    expect(await done).toBe("all");
    expect(replace).toHaveBeenCalledOnce();
    const now = fixture.world.dashpay!.tips![IDENTITY.alice];
    expect(now.revision).toBe("4");
    expect([now.core, now.platform]).not.toContain(OTHER.core);
    expect(now.platform).not.toBe(OTHER.platform);
    expect(await read()).toEqual({ found: [], unread: false });
  });

  async function putBack(found: UnownedAddresses, how: "some" | "all" = "all") {
    const grants = new GrantModel(backend);
    const replace = vi.spyOn(backend, "dashpayReplaceTipAddresses");
    const done = putOwnBack(backend, grants, FIXTURE_WALLET_ID, found);
    void done.catch(() => null);
    await vi.waitFor(() => expect(grants.pending !== null || replace.mock.calls.length > 0).toBe(true));
    if (grants.pending) await grants.submit("demo");
    expect(await done).toBe(how);
    return replace.mock.calls[0][2];
  }

  it("come off the profile where the wallet has no address of that kind ready", async () => {
    publish(["core", "platform"]);
    const [found] = (await read()).found;
    const preview = backend.dashpayPreviewTipAddress;
    vi.spyOn(backend, "dashpayPreviewTipAddress").mockImplementation((w, i, kind) => (kind === "platform" ? Promise.reject(new Error("not ready")) : preview(w, i, kind)));
    const changes = await putBack(found);
    expect(changes.map((c) => [c.kind, c.address === null])).toEqual([["core", false], ["platform", true]]);

  });

  it("stay for the next try where Platform didn't answer, and hold back no other", async () => {
    publish(["core", "platform"]);
    const [found] = (await read()).found;
    const preview = backend.dashpayPreviewTipAddress;
    const timeout = { code: "platform.timeout", message: "", data: null };
    vi.spyOn(backend, "dashpayPreviewTipAddress").mockImplementation((w, i, kind) => (kind === "platform" ? Promise.reject(timeout) : preview(w, i, kind)));
    expect((await putBack(found, "some")).map((c) => c.kind)).toEqual(["core"]);
    expect(fixture.world.dashpay!.tips![IDENTITY.alice].platform).toBe(OTHER.platform);

    vi.spyOn(backend, "dashpayPreviewTipAddress").mockRejectedValue(timeout);
    await expect(putOwnBack(backend, new GrantModel(backend), FIXTURE_WALLET_ID, found)).rejects.toBe(timeout);
    // Nor is every address taken off when none of the wallet's own is ready, for whatever reason.
    const locked = new Error("not ready");
    vi.spyOn(backend, "dashpayPreviewTipAddress").mockRejectedValue(locked);
    await expect(putOwnBack(backend, new GrantModel(backend), FIXTURE_WALLET_ID, found)).rejects.toBe(locked);
    expect(fixture.world.dashpay!.tips![IDENTITY.alice].platform).toBe(OTHER.platform);
  });

  it("are found for one identity when another can't be read, which keeps what was found before", async () => {
    const none: TipAddresses = { revision: "", core: null, platform: null, shielded: null };
    const two = [{ identity: "a", mainName: "alice" }, { identity: "b", mainName: null }];
    let down = "";
    const api = { dashpayUnownedTipAddresses: async (_: string, id: string) => {
      if (id === down) throw new Error("offline");
      return id === "a" ? OTHER : { ...none, core: "yb" };
    } };
    const first = await readUnowned(api, "w", two);
    expect([first.found.length, first.unread]).toEqual([2, false]);
    down = "a";
    expect(await readUnowned(api, "w", two, first)).toEqual({ found: [first.found[1], first.found[0]].sort((x, y) => x.identity.localeCompare(y.identity)), unread: true });
    expect((await readUnowned(api, "w", two)).found.map((u) => u.identity)).toEqual(["b"]);
  });

  it("stay kept one by one, for that wallet and identity", async () => {
    const found = { identity: "id", username: null, addresses: OTHER };
    expect(notKept("w", found)).toEqual(found);
    keep("w", found);
    expect(notKept("w", found)).toBeNull();
    // Only some of them can be judged now.
    expect(notKept("w", { ...found, addresses: { ...OTHER, core: null } })).toBeNull();
    expect(notKept("other wallet", found)).toEqual(found);
    expect(notKept("w", { ...found, identity: "another" })).not.toBeNull();
    // A kept one is neither named nor replaced with a new one.
    const later = notKept("w", { ...found, addresses: { ...OTHER, core: "yanother" } })!;
    expect(unownedKinds(later.addresses)).toEqual(["core"]);
  });
});
