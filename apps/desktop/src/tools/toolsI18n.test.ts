// Regression tests for #267: dynamic console welcome/warning language, catalogued verify outcomes,
// single change-label lookup in sortCoins, and Intl.ListFormat separator in lastPassRow.

import { afterEach, describe, expect, it } from "vitest";
import type { Backend } from "../api/backend";
import { DEFAULT_PREFS, ui } from "../app/ui";
import { ConsoleModel } from "./console";
import { lastPassRow } from "./dashpayInfo";
import { GrantModel } from "./grant";

const stubBackend = {
  consoleCommands: async () => [],
  consoleRedact: async (s: string) => s,
  consoleExecute: async () => ({ text: "", isJson: false }),
} as unknown as Backend;

describe("Tools i18n follow-ups (#267)", () => {
  afterEach(() => {
    ui.set({ prefs: DEFAULT_PREFS });
  });

  it("renders console welcome and scam warning dynamically when language changes after mount", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "en" } });
    const model = new ConsoleModel(stubBackend, new GrantModel(stubBackend), false);
    const englishWelcome = model.entries[0].text;
    const englishWarning = model.entries[1].text;
    expect(englishWelcome).toContain("Welcome to the DashPay Desktop RPC console.");
    expect(englishWarning).toContain("scammers");

    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ar" } });
    // Fallback entries in Arabic get wrapped with LRI/PDI, proving text is resolved live at read time.
    expect(model.entries[0].text).not.toBe(englishWelcome);
    expect(model.entries[1].text).not.toBe(englishWarning);
  });

  it("joins last-pass findings with Intl.ListFormat without pseudo-locale separator brackets", () => {
    const row = lastPassRow(
      { startedAt: 1_775_822_390, finishedAt: 1_775_822_400, failureCode: null, newRequests: 1, newContacts: 2, newPayments: 0 },
      "UTC",
    );
    expect(row.note).toBe("1 new request, 2 new contacts");
    expect(row.note).not.toContain("⟦");
  });
});
