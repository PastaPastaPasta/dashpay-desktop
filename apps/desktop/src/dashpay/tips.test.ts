import { describe, expect, it } from "vitest";
import { earlierPayment, earlierUsed, kindFrom, openPaymentTo, publishedKinds, startKind, tipName, TipChanged, TipPending, verifyNoEarlier, type Published } from "./tips";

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

  it("starts on an address the balance picked already pays at once, whenever they publish one", () => {
    const kinds = ["core", "shielded", "platform"] as const;
    const pays = { core: ["core", "shielded"], mixed: ["core"], shielded: ["shielded"], platform: ["platform"] } as const;
    for (const published of [1, 2, 3, 4, 5, 6, 7])
      for (const funded of [0, 1, 2, 3, 4, 5, 6, 7])
        for (const picked of ["core", "mixed", "shielded", "platform"] as const) {
          const p = Object.fromEntries(kinds.map((k, i) => [k, published & (1 << i) ? all[k] : null])) as unknown as Published;
          const funds = Object.fromEntries(kinds.map((k, i) => [k, funded & (1 << i) ? 5 : 0])) as Record<(typeof kinds)[number], number>;
          const kind = startKind(p, funds, picked)!;
          expect(p[kind], `${published} ${funded} ${picked}`).toBeTruthy();
          const can = publishedKinds(p).some((k) => (pays[picked] as readonly string[]).includes(k));
          expect((pays[picked] as readonly string[]).includes(kind), `${published} ${funded} ${picked}`).toBe(can);
          // Where the picked balance pays it anyway, nothing else changes.
          const before = startKind(p, funds)!;
          if ((pays[picked] as readonly string[]).includes(before)) expect(kind).toBe(before);
        }
  });

  it("with a balance picked waits only for one that could change the address", () => {
    const kinds = ["core", "shielded", "platform"] as const;
    for (const published of [1, 2, 3, 4, 5, 6, 7])
      for (const picked of ["core", "mixed", "shielded", "platform"] as const)
        for (let read = 0; read < 27; read++) {
          const p = Object.fromEntries(kinds.map((k, i) => [k, published & (1 << i) ? all[k] : null])) as unknown as Published;
          const seen = kinds.map((_, i) => [0, 5, undefined][Math.floor(read / 3 ** i) % 3]);
          const ends = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((funded) => startKind(p, Object.fromEntries(kinds.map((k, i) => [k, seen[i] ?? (funded & (1 << i) ? 5 : 0)])) as Record<(typeof kinds)[number], number>, picked)));
          const kind = startKind(p, Object.fromEntries(kinds.map((k, i) => [k, seen[i]])) as Record<(typeof kinds)[number], number | undefined>, picked);
          expect(kind, `${published} ${picked} ${seen}`).toBe(ends.size === 1 ? [...ends][0] : undefined);
        }
    // Chosen coins pay the Shielded address whatever the Platform balance holds.
    expect(startKind({ ...all, core: null }, { core: 1, shielded: 0, platform: undefined }, "core")).toBe("shielded");
    // Their Dash address is public: it is not taken before the Shielded balance is read.
    expect(startKind(all, { core: 1, shielded: undefined, platform: 0 }, "core")).toBeUndefined();
    expect(startKind(all, { core: 1, shielded: 5, platform: undefined }, "core")).toBe("shielded");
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

describe("an earlier payment that may still go through", () => {
  const to = "tdash1zalice";
  const none = { active: true, held: "0", unresolvedSpends: [], unrecordedSpends: [], pendingShields: [] };
  const lock = { txid: "ab".repeat(32), duffs: 1000, proved: false, consumptionUnknown: true };
  const cases = {
    "a held Shielded spend": { ...none, held: "5" },
    "an unresolved Shielded spend": { ...none, unresolvedSpends: [{ activityId: "a", transition: "b", attempts: 1 }] },
    "a Shielded spend whose record was lost": { ...none, unrecordedSpends: [{ activityId: "a", since: 1 }] },
    "a Dash wallet payment to that address of unknown result": { ...none, pendingShields: [{ ...lock, recipient: to }] },
    "an open Dash wallet payment whose recipient cannot be read": { ...none, pendingShields: [{ ...lock, recipientUnavailable: true }] },
  };

  it("holds a payment to that address", () => {
    for (const status of Object.values(cases)) expect(earlierPayment(status, to)).toBe(true);
  });

  it("does not hold it for nothing pending, an add to this wallet's own Shielded balance or a payment to someone else", () => {
    expect(earlierPayment(none, to)).toBe(false);
    expect(earlierPayment({ ...none, pendingShields: [lock] }, to)).toBe(false);
    expect(earlierPayment({ ...none, pendingShields: [{ ...lock, recipient: "tdash1zbob" }] }, to)).toBe(false);
  });

  it("holds a payment from the Shielded balance only for an open Dash wallet payment: its own spends are the engine's to refuse", async () => {
    const read = (status: unknown) => ({ shieldedStatus: async () => status as never });
    for (const [name, status] of Object.entries(cases)) {
      const open = name.includes("Dash wallet");
      expect(openPaymentTo(status, to)).toBe(open);
      const checked = verifyNoEarlier(read(status), "wallet", to, openPaymentTo);
      if (open) await expect(checked).rejects.toBeInstanceOf(TipPending);
      else await expect(checked).resolves.toBeUndefined();
    }
  });

  it("is checked on the status as it reads now, and a status that cannot be read refuses", async () => {
    const read = (status: unknown) => ({ shieldedStatus: async () => status as never });
    await expect(verifyNoEarlier(read(none), "wallet", to)).resolves.toBeUndefined();
    for (const status of Object.values(cases)) await expect(verifyNoEarlier(read(status), "wallet", to)).rejects.toBeInstanceOf(TipPending);
    await expect(verifyNoEarlier(read(null), "wallet", to)).rejects.toBeInstanceOf(TipChanged);
    await expect(verifyNoEarlier(read({ ...none, active: false }), "wallet", to)).rejects.toBeInstanceOf(TipChanged);
    await expect(verifyNoEarlier({ shieldedStatus: async () => Promise.reject(new Error("offline")) }, "wallet", to)).rejects.toBeInstanceOf(TipChanged);
    await expect(verifyNoEarlier({}, "wallet", to)).rejects.toBeInstanceOf(TipChanged);
  });

  it("says a payment can no longer go through only when that holds for each one that waits", async () => {
    const used = { ...lock, recipient: to, used: true };
    const other = { ...lock, recipient: "tdash1zbob" };
    const thrown = (status: unknown) => verifyNoEarlier({ shieldedStatus: async () => status as never }, "wallet", to).then(() => null, (e: unknown) => (e as TipPending).used);
    for (const pendingShields of [[used], [used, used], [used, other, lock]]) {
      expect(earlierPayment({ ...none, pendingShields }, to)).toBe(true);
      expect(earlierUsed({ ...none, pendingShields }, to)).toBe(true);
      expect(await thrown({ ...none, pendingShields })).toBe(true);
    }
    for (const [name, status] of Object.entries(cases)) {
      const both = { ...status, pendingShields: [used, ...status.pendingShields] };
      expect(earlierUsed(both, to), name).toBe(false);
      expect(await thrown(both), name).toBe(false);
    }
    expect(earlierUsed(none, to)).toBe(false);
  });
});
