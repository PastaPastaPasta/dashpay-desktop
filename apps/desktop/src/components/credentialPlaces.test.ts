import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { expect, it } from "vitest";
import { CREDENTIAL_PLACES } from "../../e2e/mobile/credentialPlaces";

const SRC = join(__dirname, "..");
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .map((f) => f.split(sep).join("/"))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith("fixture/") && !f.startsWith("api/generated/"));
const code = (f: string) =>
  readFileSync(join(SRC, f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/^import [\s\S]*?;$/gm, "");

/** A prompt drawn, or a PIN's, the biometric's or the phone lock's marker handed on. */
const ASKS = /<(?:PassphrasePrompt|PinPrompt|PinGone|DeviceConfirmNote)\b|\b(?:DEVICE_CREDENTIAL|BIOMETRIC_CREDENTIAL)\b(?!\s*=)|(?<!const )\bpinCredential\(/g;
const DEFINES = new Set(["app/deviceUnlock.ts", "app/pin.ts"]);

it("names every place that asks for the wallet's credential, for the walk to a new PIN (new-pin-places.spec.ts)", () => {
  const found = Object.fromEntries(
    files
      .filter((f) => !DEFINES.has(f))
      .map((f) => [f, code(f).match(ASKS)?.length ?? 0] as const)
      .filter(([, n]) => n > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  const named = Object.fromEntries(
    Object.entries(CREDENTIAL_PLACES)
      .map(([f, p]) => [f, p.uses] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  expect(found, "a prompt was added or left: say in e2e/mobile/credentialPlaces.ts how the walk reaches it").toEqual(named);
});

it("a sheet that signs with a masternode's credential draws its field, which leads to the new PIN", () => {
  const signs = files.filter((f) => f !== "screens/masternodes/credential.tsx" && /\buseCredential\(/.test(code(f)));
  expect(signs.length).toBeGreaterThan(5);
  for (const f of signs) expect(code(f), relative(SRC, f)).toContain("<CredentialField");
});
