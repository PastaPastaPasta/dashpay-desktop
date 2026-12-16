// Masternode keys review follow-ups (#450): capture-protection failure names private keys (not
// recovery phrase), and every CopyValue uses a catalogued action string rather than Copy {label}.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProtectionPending } from "../../components/phrase";
import { t } from "../../i18n";

describe("KeysSheet follow-ups (#450)", () => {
  it("passes catalogued action strings to CopyValue instead of building 'Copy {label}'", () => {
    const path = resolve(import.meta.dirname, "KeysSheet.tsx");
    const source = readFileSync(path, "utf8");
    const copyValues = source.match(/<CopyValue\b[^>]*>/g) ?? [];
    expect(copyValues.length).toBeGreaterThanOrEqual(6);
    for (const tag of copyValues) {
      expect(tag).toContain("action=");
      expect(tag).not.toMatch(/\blabel=/);
    }
  });

  it("passes key-specific failedText to ProtectionPending so failure names private keys", () => {
    const path = resolve(import.meta.dirname, "KeysSheet.tsx");
    const source = readFileSync(path, "utf8");
    expect(source).toContain('<ProtectionPending protection={protection} failedText={t(`${P}.protectionFailed`)} />');
    const html = renderToStaticMarkup(createElement(ProtectionPending, { protection: "failed", failedText: t("masternodes.keys.protectionFailed") }));
    expect(html).toContain("Private keys can&#x27;t be shown right now. Try again.");
    expect(html).not.toContain("recovery phrase");
  });
});
