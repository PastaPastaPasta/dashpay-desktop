import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { holdsSecret, SENSITIVE_COMMANDS } from "../tools/console";

const SRC = join(import.meta.dirname, "..");
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes("test"));

/** Fields that are protected as a whole (`useSecretScreen`) or by their flow's step. */
const BY_THEIR_VIEW = new Set([
  "components/phrase.tsx", // the recovery phrase's own fields, in views that hold `useSecretScreen`
  "screens/Onboarding.tsx", // `SecretStep` around every step with a passphrase
]);

describe("screens that take a credential keep captures out", () => {
  it("every password field sits beside a capture guard", () => {
    const fields = files.filter((f) => /type="password"|"password"\}/.test(readFileSync(join(SRC, f), "utf8")));
    expect(fields.length).toBeGreaterThan(8);
    const open = fields.filter((f) => !BY_THEIR_VIEW.has(f) && !/<CaptureGuard/.test(readFileSync(join(SRC, f), "utf8")));
    expect(open).toEqual([]);
  });

  it("the shared PIN keys hold one themselves, and no other view draws PIN keys", () => {
    expect(readFileSync(join(SRC, "components/PinPad.tsx"), "utf8")).toMatch(/export function PinKeys[\s\S]{0,400}useCaptureGuard\(\)/);
    expect(files.filter((f) => /className="pin-key/.test(readFileSync(join(SRC, f), "utf8")))).toEqual(["components/PinPad.tsx"]);
  });
});

describe("the console's line", () => {
  it("knows the commands dw-console redacts", () => {
    const rust = readFileSync(join(SRC, "../../../rust/crates/dw-console/src/lib.rs"), "utf8");
    const listed = rust.slice(rust.indexOf("pub const SENSITIVE")).split("];")[0]!.match(/"[a-z]+"/g)!.map((n) => n.slice(1, -1));
    expect(listed.sort()).toEqual([...SENSITIVE_COMMANDS].sort());
  });

  it("holds a secret once a sensitive command's arguments begin, nested or in any case", () => {
    for (const line of ["walletpassphrase s", "WalletPassphrase(", "getblock(upgradetohd(", "  signmessagewithprivkey abc", "walletpassphrase "]) expect(holdsSecret(line), line).toBe(true);
    for (const line of ["", "getbalance", "walletpassphrase", "walletlock ", "getblockhash 1"]) expect(holdsSecret(line), line).toBe(false);
  });
});
