import { describe, expect, it } from "vitest";
import { kindFrom, publishedKinds, startKind, tipName, type Published } from "./tips";

const all: Published = { core: "yCore", platform: "tdash1platform", shielded: "tdash1zshielded" };
const none: Published = { core: null, platform: null, shielded: null };

describe("which published address a payment to a username pays", () => {
  it("each balance pays the address of its own kind, Mixed the Dash one", () => {
    expect(kindFrom("core", all)).toBe("core");
    expect(kindFrom("mixed", all)).toBe("core");
    expect(kindFrom("shielded", all)).toBe("shielded");
    expect(kindFrom("platform", all)).toBe("platform");
  });

  it("a balance whose kind is not published pays none", () => {
    const shieldedOnly = { ...none, shielded: all.shielded };
    expect(kindFrom("mixed", shieldedOnly)).toBeNull();
    expect(kindFrom("platform", shieldedOnly)).toBeNull();
    expect(kindFrom("shielded", shieldedOnly)).toBe("shielded");
  });

  it("the Dash wallet pays their Shielded address when they publish no Dash one", () => {
    expect(kindFrom("core", { ...none, shielded: all.shielded })).toBe("shielded");
    expect(kindFrom("core", { ...none, shielded: all.shielded, platform: all.platform })).toBe("shielded");
    expect(kindFrom("core", { ...none, platform: all.platform })).toBeNull();
  });

  it("starts on Shielded while its balance holds funds", () => {
    expect(startKind(all, { core: 5, shielded: 1, platform: 9 })).toBe("shielded");
  });

  it("starts on the first published address whose balance holds funds", () => {
    expect(startKind(all, { core: 5, shielded: 0, platform: 9 })).toBe("core");
    expect(startKind(all, { core: 0, shielded: 0, platform: 9 })).toBe("platform");
    expect(startKind({ ...all, core: null }, { core: 5, shielded: 0, platform: 9 })).toBe("platform");
  });

  it("with no funded balance starts on the first published address, Shielded first", () => {
    expect(startKind(all, { core: 0, shielded: 0, platform: 0 })).toBe("shielded");
    expect(startKind({ ...none, shielded: all.shielded }, { core: 5, shielded: 0, platform: 0 })).toBe("shielded");
    expect(startKind({ ...all, shielded: null }, { core: 0, shielded: 7, platform: 0 })).toBe("core");
  });

  it("waits for a balance that could decide", () => {
    expect(startKind(all, { core: 5, shielded: undefined, platform: 9 })).toBeUndefined();
    expect(startKind(all, { core: undefined, shielded: 0, platform: 9 })).toBeUndefined();
    expect(startKind({ ...all, shielded: null }, { core: 5, shielded: undefined, platform: undefined })).toBe("core");
  });

  it("nothing published is no payment by username", () => {
    expect(startKind(none, { core: 5, shielded: 5, platform: 5 })).toBeNull();
    expect(publishedKinds(none)).toEqual([]);
  });

  it("names the payee by the verified username, or the identity's short form", () => {
    expect(tipName({ identity: "MALLoRyCRFtBn7r9fqD4ZcVaxu3Rx1oEkJ38EN6Hbnm", username: "mallory" })).toBe("@mallory");
    expect(tipName({ identity: "MALLoRyCRFtBn7r9fqD4ZcVaxu3Rx1oEkJ38EN6Hbnm", username: null })).not.toContain("@");
  });
});
