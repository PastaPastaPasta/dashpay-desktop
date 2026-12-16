// Masternode keys review follow-ups (#450): capture-protection failure names private keys (not
// recovery phrase), and every CopyValue uses a catalogued action string rather than Copy {label}.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProtectionPending, ProtectionText } from "../../components/phrase";
import { fragments } from "../../i18n/converted.test";

describe("KeysSheet follow-ups (#450)", () => {
  it("passes catalogued action strings to CopyValue instead of building 'Copy {label}'", () => {
    const path = resolve(import.meta.dirname, "KeysSheet.tsx");
    const source = readFileSync(path, "utf8");
    expect(fragments(path, source)).toEqual([]);
  });

  it("passes ProtectionText.failedKeys to ProtectionPending so failure names private keys", () => {
    const path = resolve(import.meta.dirname, "KeysSheet.tsx");
    const source = readFileSync(path, "utf8");
    expect(source).toContain("<ProtectionPending protection={protection} failedText={ProtectionText.failedKeys} />");
    const html = renderToStaticMarkup(createElement(ProtectionPending, { protection: "failed", failedText: ProtectionText.failedKeys }));
    expect(html).toContain("private keys");
    expect(html).not.toContain("recovery phrase");
  });
});
