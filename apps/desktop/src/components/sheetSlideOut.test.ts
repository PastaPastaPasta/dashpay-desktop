import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// A sheet slides out on a phone only when its call site opts in (`<Sheet … slideOut>`, sheetExit.ts). The
// copy that slides is a clone of its DOM, so every opted-in sheet is listed here after a read that it holds
// no secret, no bearer value (an invitation or saved link, a gift-card code) and no text the user typed or
// pasted. A new opt-in fails this test until it is added, with its reason, in the pull request's table.

const SRC = resolve(import.meta.dirname, "..");

/** Where each opted-in sheet is, by its test id ("{testId}" when the caller passes it). */
const OPTED_IN: Record<string, string> = {
  "components/adaptive.tsx": "{testId}", // ChoiceSheet: every picker's options
  "components/compactShell.tsx": "money-sheet",
  "screens/Overview.tsx": "balance-info-sheet",
  "screens/ShellDialogs.tsx": "about",
  "screens/coinjoin/CoinJoinExplainer.tsx": "coinjoin-explainer",
  "screens/dashpay/AboutDashPay.tsx": "dashpay-faq",
  "screens/SyncSheet.tsx": "sync-sheet",
};

/** What an opted-in sheet's file must not hold: free text, a password, a PIN pad, a phrase, a secret view
 * (one that asks for capture protection), a camera. */
const NEVER = [/<textarea\b/, /type="password"/, /useSecretScreen\(/, /<PinPad\b|<PinDots\b|usePinEntry\(/, /<PhraseGrid\b|<PhraseInput\b|<Bip39Field\b/, /<video\b|CameraScanSheet/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

/** Every `<Sheet …>` opening tag in `text` that opts in, with the test id it names. A tag that spreads
 * props (`{...props}`) could opt in unseen: it counts as one, named "spread". */
function optIns(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<Sheet\b((?:[^>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)>/g)) {
    if (/\{\s*\.\.\./.test(m[1])) {
      out.push("spread");
      continue;
    }
    if (!/\sslideOut(?=[\s=>])/.test(m[1])) continue;
    const id = /testId=(?:"([^"]+)"|\{([^}]+)\})/.exec(m[1]);
    out.push(id ? (id[1] ?? `{${id[2]}}`) : "?");
  }
  return out;
}

describe("sheets that slide out on a phone", () => {
  const found = files(SRC).flatMap((path) => optIns(readFileSync(path, "utf8")).map((id) => [relative(SRC, path).replace(/\\/g, "/"), id] as const));

  it("are exactly the listed ones", () => {
    expect(Object.fromEntries(found)).toEqual(OPTED_IN);
    expect(found).toHaveLength(Object.keys(OPTED_IN).length);
  });

  it("hold no free text, password, PIN, phrase, secret view or camera", () => {
    for (const [path] of found) {
      const text = readFileSync(join(SRC, path), "utf8");
      for (const never of NEVER) expect(never.test(text), `${path} opts in and matches ${never}`).toBe(false);
    }
  });

  it("finds an opt-in and a forbidden field when a file has them", () => {
    expect(optIns('<Sheet title="x" testId="a" slideOut onClose={() => f({ a: 1 })}>')).toEqual(["a"]);
    expect(optIns('<Sheet title="x" testId={testId} onClose={close}>')).toEqual([]);
    expect(optIns("<Sheet {...rest} title=\"x\" testId=\"b\" onClose={close}>")).toEqual(["spread"]);
    expect(NEVER.some((n) => n.test('<textarea value={link} />'))).toBe(true);
  });
});
