// A message moved to a new key keeps its translations: where a locale translated the key a message
// used to live under, it translates the new key too, so its speakers never see English for it.

import { describe, expect, it } from "vitest";
import { SHIPPED_LOCALES } from "./locales";

/** `new key: the key its message used before`. The catalog keeps no record of a key a message left (the old key
 * may stay, with a new meaning, as here), so the moves can't be derived: add a row whenever a translated message
 * moves. */
const MOVED: Record<string, string> = {
  // Shielded → Platform's success title was the Platform top-up's "Moved to Platform"; it is "Unshielded" now.
  "transfer.shielded.done.toPlatform.title": "transfer.outcome.movedToPlatform",
};

describe("a moved message keeps its translations (the moves listed by hand in MOVED)", () => {
  for (const [moved, was] of Object.entries(MOVED))
    it(`${moved} is translated wherever ${was} is`, () => {
      const missing = SHIPPED_LOCALES.filter((l) => l.overrides[was] !== undefined && l.overrides[moved] === undefined).map((l) => l.tag);
      expect(missing).toEqual([]);
    });
});
