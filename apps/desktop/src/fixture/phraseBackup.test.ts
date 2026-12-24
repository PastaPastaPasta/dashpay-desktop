import { expect, it } from "vitest";
import { recordPhraseBackup } from "./handlers";
import { restarted } from "./registration";
import type { World } from "./scenarios";

/** dw-app keeps in memory what a full disk did not take (`phrase_backup::UNSAVED`). */
it("a phrase backup that was not saved counts until the restart, unless a later one took it along", () => {
  for (const later of [false, true]) {
    const world = { phone: { recordFull: true }, phraseBackups: { a: "pending", b: "pending" }, lock: { encrypted: false }, coinjoin: {}, dashpay: {} } as unknown as World;
    recordPhraseBackup(world, "a", "verified");
    expect(world.phraseBackups).toEqual({ a: "verified", b: "pending" });
    if (later) {
      world.phone!.recordFull = false;
      recordPhraseBackup(world, "b", "verified");
    }
    expect(restarted(world).phraseBackups).toEqual(later ? { a: "verified", b: "verified" } : { a: "pending", b: "pending" });
  }
});
