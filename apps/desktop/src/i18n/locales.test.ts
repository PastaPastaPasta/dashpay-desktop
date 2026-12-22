import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isValidElement, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PREFS, ui } from "../app/ui";
import { isComplete, LANGUAGES, t } from "./index";
import { flatten } from "./core";
import { en } from "./en";
import { SHIPPED_LOCALES } from "./locales";

function renderNodes(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(renderNodes).join("");
  if (isValidElement<{ children?: ReactNode; dir?: string }>(node)) {
    const inner = renderNodes(node.props.children);
    if (typeof node.type === "string") {
      const dir = node.props.dir ? ` dir=${node.props.dir}` : "";
      return `[${node.type}${dir}:${inner}]`;
    }
    return inner;
  }
  return "";
}

afterEach(() => ui.set({ prefs: DEFAULT_PREFS }));

/** A locale's own word for a transfer: what its Transfer in and Transfer out share at their start or end. */
function transferNoun(into: string, out: string): string {
  let start = 0;
  while (start < into.length && into[start] === out[start]) start++;
  let end = 0;
  while (end < into.length && into.at(-1 - end) === out.at(-1 - end)) end++;
  const words = (start >= end ? into.slice(0, start) : into.slice(into.length - end)).trim().split(/\s+/);
  return (start >= end ? words[0] : words.at(-1)!).replace(/[.\s]/g, "");
}

/** Whether a locale's Internal names a transfer in its own words. */
function namesTransfer(overrides: Record<string, unknown>): boolean {
  const noun = transferNoun(String(overrides["activity.tax.transferIn"]), String(overrides["activity.tax.transferOut"]));
  return String(overrides["activity.tax.internal"]).toLocaleLowerCase().includes(noun.toLocaleLowerCase());
}

describe("shipped locales", () => {
  it("does not use the bare Marketplace label in any catalog", () => {
    const messages = [
      ...flatten(en).values(),
      ...LANGUAGES.flatMap((language) => [...language.messages.values()]),
    ];
    const strings = messages.flatMap((message) => (typeof message === "string" ? [message] : Object.values(message)));
    expect(strings.filter((text) => /(?<!username )\bmarketplace\b/i.test(text))).toEqual([]);
  });

  it("ships the release-candidate languages with complete English fallback catalogs", () => {
    expect(LANGUAGES.filter((l) => !l.pseudo).map((l) => l.tag)).toEqual(["en", "es", "pt-BR", "de", "fr", "it", "ru", "tr", "zh-Hans", "ja", "ko", "ar"]);
    for (const language of LANGUAGES.filter((l) => !l.pseudo)) expect(isComplete(language)).toBe(true);
    expect(LANGUAGES.find((l) => l.tag === "ar")?.dir).toBe("rtl");
  });

  it.each(SHIPPED_LOCALES)("translates the wallet-opening retry advice in $tag", ({ overrides }) => {
    expect(overrides["onboarding.error.walletOpening"]).toBeTruthy();
  });

  it.each(SHIPPED_LOCALES)("translates About's Third-party licenses in $tag", ({ overrides }) => {
    expect(overrides["settings.about.license.thirdPartyOpen"]).toBeTruthy();
  });

  it.each(SHIPPED_LOCALES)("translates all migrated activity.tx and activity.sourceRow copy in $tag (#2074)", ({ overrides }) => {
    const required = [...flatten(en).keys()].filter((key) =>
      key.startsWith("activity.tx.") || key.startsWith("activity.sourceRow."));
    expect(required.length).toBeGreaterThan(40);
    expect(required.filter((key) => !overrides[key])).toEqual([]);
    // Username keys pass the full `@username` as one placeholder so RTL never detaches `@`.
    expect(overrides["activity.tx.usernameRegistration"]).toContain("{username}");
    expect(overrides["activity.tx.usernameRegistration"]).not.toContain("@");
    expect(overrides["activity.tx.contactTo"]).not.toContain("@");
    expect(overrides["activity.tx.contactFrom"]).not.toContain("@");
  });

  it.each(SHIPPED_LOCALES)("translates the tax category labels in $tag, Internal as its own word", ({ overrides }) => {
    const required = [...[...flatten(en).keys()].filter((key) => key.startsWith("activity.tax.")), "activity.list.taxCategory", "activity.list.allCategories"];
    expect(required.length).toBe(10);
    expect(required.filter((key) => !overrides[key])).toEqual([]);
    expect(overrides["activity.tax.automatic"]).toContain("{category}");
    expect(transferNoun(String(overrides["activity.tax.transferIn"]), String(overrides["activity.tax.transferOut"])).length).toBeGreaterThan(0);
    expect(namesTransfer(overrides)).toBe(false);
  });

  it("knows Internal from a transfer: a locale whose Internal reads as an internal transfer fails", () => {
    const de = SHIPPED_LOCALES.find((l) => l.tag === "de")!.overrides;
    expect(namesTransfer({ ...de, "activity.tax.internal": "Interne Übertragung" })).toBe(true);
    const es = SHIPPED_LOCALES.find((l) => l.tag === "es")!.overrides;
    expect(namesTransfer({ ...es, "activity.tax.internal": "Transferencia interna" })).toBe(true);
  });

  it.each(SHIPPED_LOCALES)("translates the phone's one-line amount refusals in $tag", ({ overrides }) => {
    const required = [...flatten(en).keys()].filter((key) => key.startsWith("pay.amountLine."));
    expect(required.length).toBeGreaterThan(10);
    expect(required.filter((key) => !overrides[key])).toEqual([]);
    expect(overrides["pay.amountLine.notEnoughForFeeAmount"]).toContain("{fee}");
  });

  // Every label a phone's review rows draw (the payment review, the Shielded route's review, an unfinished payment,
  // a payment's result), read from the screens themselves: a new row's label is required here as soon as it is drawn.
  // The payment screens a phone draws: the review (the merchant's request among them), the Shielded route's review, an
  // unfinished payment and a payment's result.
  const PAYMENT_SCREENS = ["screens/pay/ConfirmSheet.tsx", "screens/pay/PaymentRequestPay.tsx", "screens/pay/SendRoute.tsx", "screens/RoutePending.tsx", "screens/pay/ResultSheet.tsx"];
  /** Every key a `label={…}` expression (or a `<dt>`) can draw: each `t("…")` / `tr("…")` in it, both sides of a ternary. */
  const rowLabelKeys = (source: string) => {
    const keys: string[] = [];
    for (const start of source.matchAll(/(?:\blabel=|<dt[^>]*>)\{/g)) {
      let depth = 0;
      let end = start.index! + start[0].length - 1;
      for (; end < source.length; end++) {
        if (source[end] === "{") depth++;
        else if (source[end] === "}" && --depth === 0) break;
      }
      for (const m of source.slice(start.index!, end).matchAll(/\btr?\(\s*"([^"]+)"/g)) keys.push(m[1]);
    }
    return keys;
  };
  const rowLabels = [...new Set(PAYMENT_SCREENS.flatMap((file) => rowLabelKeys(readFileSync(resolve(import.meta.dirname, "..", file), "utf8"))))];
  // What these screens draw every time besides their rows: the titles, the actions (Send's words for every way a
  // wallet unlocks) and Details.
  const everyTime = [
    "pay.confirm.title", "pay.request.title", "pay.result.title.sent", "pay.result.title.failed", "pay.result.title.unknown",
    "pay.route.pending.title",
    "pay.confirm.question", "pay.request.review", "pay.result.sendingTitle",
    "pay.confirm.send", "pay.confirm.acceptAndPay", "lock.device.sendWith", "settings.security.deviceSend",
    "pay.result.close", "pay.result.retry", "pay.result.view", "pay.result.show",
    "pay.confirm.details",
    // Send from a balance's result, whose titles these are: its sentences too, so it reads in one language.
    "pay.contact.from.unknown", "pay.contact.from.notSent",
    // A result's lines: who it went to, and what a payment whose outcome is unknown says.
    "pay.result.to", "pay.error.broadcastUnknown", "pay.result.unknownText",
    // A payment left pending, its title and what to check first; an unfinished payment's chip; a merchant request's
    // expiry; a contact request's question and row on the review that accepts it.
    "pay.route.pendingTitle", "pay.route.pendingNote", "pay.route.pending.chip", "pay.request.expiresIn",
    "pay.confirm.acceptQuestion", "pay.confirm.acceptedWith",
  ];

  it("reads every key a payment screen's row label can draw, both sides of a choice", () => {
    expect(rowLabels).toEqual(expect.arrayContaining(["pay.confirm.feeTarget", "pay.confirm.feeRate", "pay.request.payTo", "pay.request.payToMany", "pay.request.total", "pay.request.paidTxid", "pay.result.errorCode"]));
    for (const key of [...rowLabels, ...everyTime]) expect(flatten(en).has(key), key).toBe(true);
  });

  it.each(SHIPPED_LOCALES)("translates every row label and everything drawn every time on a phone's payment screens in $tag", ({ overrides }) => {
    expect([...rowLabels, ...everyTime].filter((key) => !overrides[key])).toEqual([]);
  });

  // Where else a key these screens translate is read: each reader is a screen the phone spec measures in every locale.
  // A new reader of one of these keys fails here until it is measured too.
  const READERS: Record<string, string[]> = {
    "pay.confirm.send": ["screens/pay/PayFromBalance.tsx"],
    "pay.result.close": ["screens/pay/PayFromBalance.tsx"],
    "pay.result.show": ["screens/pay/PayFromBalance.tsx"],
    "pay.result.title.sent": ["screens/pay/fromBalance.ts", "screens/ShieldedSheet.tsx"],
    "pay.result.title.failed": ["screens/pay/fromBalance.ts"],
    "pay.result.title.unknown": ["screens/pay/fromBalance.ts"],
    "pay.contact.from.unknown": ["screens/pay/fromBalance.ts"],
    "pay.contact.from.notSent": ["screens/pay/fromBalance.ts"],
    "pay.error.broadcastUnknown": ["screens/pay/model.ts"],
    "pay.route.pendingTitle": ["screens/ShieldedSheet.tsx"],
    "pay.request.expiresIn": ["screens/pay/paymentRequest.ts"],
  };
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) return e.name === "i18n" || e.name === "fixture" ? [] : sources(path);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
    });

  it("reads the keys these screens translate only on the payment screens and the readers the phone spec measures", () => {
    const root = resolve(import.meta.dirname, "..");
    const files = sources(root).map((path) => [path.slice(root.length + 1), readFileSync(path, "utf8")] as const);
    // The payment screens' own keys (other namespaces' row labels, such as a transfer's, were translated before).
    const own = [...rowLabels.filter((key) => key.startsWith("pay.")), ...everyTime];
    const stray = own.flatMap((key) =>
      files.filter(([file, text]) => text.includes(`"${key}"`) && !PAYMENT_SCREENS.includes(file) && !(READERS[key] ?? []).includes(file)).map(([file]) => `${key} in ${file}`));
    expect(stray).toEqual([]);
  });

  // A sentence that names another screen's element names it as each locale draws it: the element's own translation,
  // or its English while it has none. The day that element is translated, the sentence fails here and follows it.
  const NAMES: Record<string, string[]> = {
    "pay.result.unknownText": ["routes.activity"],
    "pay.result.show": ["routes.activity"],
    "pay.route.pendingNote": ["onboarding.unfinished.sheet.pendingTitle", "routes.home"],
  };
  const text = (m: unknown) => (typeof m === "string" ? m : undefined);
  it("names in English each screen element a payment sentence names", () => {
    for (const [key, names] of Object.entries(NAMES)) for (const name of names) expect(text(flatten(en).get(key)), `${key} names ${name}`).toContain(text(flatten(en).get(name)));
  });
  it.each(SHIPPED_LOCALES)("names each screen element a payment sentence names as $tag draws it", ({ overrides }) => {
    for (const [key, names] of Object.entries(NAMES))
      for (const name of names) expect(text(overrides[key]), `${key} names ${name}`).toContain(text(overrides[name]) ?? text(flatten(en).get(name)));
  });

  // The review that accepts a contact request says it is a contact that is accepted: its question or its row label
  // holds the word the Contacts tab draws (or its stem), and neither reads as a merchant's request for payment.
  const contactStems = (tab: string) =>
    tab.toLocaleLowerCase().split(/\s+/).flatMap((word) => [...word].map((_, i) => [...word].slice(0, i + 1).join("")).filter((p) => [...p].length >= Math.max(Math.min([...word].length, 3), [...word].length - 3)));
  it.each(SHIPPED_LOCALES)("says contact, never a payment request, on the review that accepts a contact request in $tag", ({ overrides }) => {
    const drawn = (key: string) => text(overrides[key]) ?? text(flatten(en).get(key))!;
    const question = drawn("pay.confirm.acceptQuestion").toLocaleLowerCase();
    const label = drawn("pay.confirm.contactRequest").toLocaleLowerCase();
    const stems = contactStems(drawn("routes.contacts"));
    expect(stems.length).toBeGreaterThan(0);
    expect(stems.some((stem) => question.includes(stem) || label.includes(stem)), `${question} / ${label} / ${stems.join(",")}`).toBe(true);
    // The question says it on its own: it is read without the row beside it.
    expect(stems.some((stem) => question.includes(stem)), `${question} / ${stems.join(",")}`).toBe(true);
    const request = drawn("pay.request.title").toLocaleLowerCase();
    for (const said of [question, label]) expect(said === request || said.includes(request), said).toBe(false);
  });

  // A result's "To {name}" names a contact, one of your own wallets, an address or "{count} recipients": no form for
  // a person alone (an honorific, or a particle only a person takes).
  it.each(SHIPPED_LOCALES)("says who a result went to in words that fit an address, a wallet or a count as well as a person in $tag", ({ overrides }) => {
    const to = text(overrides["pay.result.to"]) ?? "";
    expect(to).toContain("{name}");
    for (const personal of ["さん", "様", "殿", "님", "씨", "에게", "adlı kişi"]) expect(to, personal).not.toContain(personal);
  });

  it.each(SHIPPED_LOCALES)("draws no two row labels of one payment screen's list alike in $tag", ({ overrides }) => {
    const said = (key: string) => {
      const m = overrides[key];
      return typeof m === "string" ? m : m && typeof m === "object" && "other" in m ? String(m.other) : undefined;
    };
    for (const file of PAYMENT_SCREENS) {
      const keys = [...new Set(rowLabelKeys(readFileSync(resolve(import.meta.dirname, "..", file), "utf8")))];
      const byText = new Map<string, string[]>();
      for (const key of keys) {
        const text = said(key);
        if (text) byText.set(text, [...(byText.get(text) ?? []), key]);
      }
      // A contact's or a wallet's note and a merchant's memo are never in one review.
      const apart = (same: string[]) => same.length === 2 && same.includes("pay.confirm.note") && same.includes("pay.request.memo");
      expect([...byText.values()].filter((same) => same.length > 1 && !apart(same)), file).toEqual([]);
    }
  });

  // The lock screen's unlock line, onboarding and Security name the unlock method inside English sentences; a method
  // name translated alone would mix two languages there. They stay as on main until whole phrases are translated.
  it.each(SHIPPED_LOCALES)("leaves the unlock method's sentences and names as main in $tag", ({ overrides }) => {
    const sentences = ["lock.device.screenWith", "lock.device.confirmNote", "settings.security.protectedBy.device", "onboarding.device.useWith", "lock.pin.useBiometric"];
    const names = [...flatten(en).keys()].filter((key) => key.startsWith("lock.method."));
    expect(names.length).toBeGreaterThan(3);
    for (const key of sentences) expect(flatten(en).has(key), key).toBe(true);
    expect([...sentences, ...names].filter((key) => overrides[key] !== undefined)).toEqual([]);
  });

  it.each(SHIPPED_LOCALES)("translates the lock-screen device unlock unsupported message in $tag", ({ overrides }) => {
    expect(overrides["lock.device.unsupported"]).toBeTruthy();
  });

  it.each(SHIPPED_LOCALES)("translates transfer reviews and results in $tag", ({ overrides }) => {
    const required = [...flatten(en).keys()].filter((key) =>
      key.startsWith("transfer.review.") || key.startsWith("transfer.outcome."));
    required.push(
      "transfer.routeTo", "transfer.platformShield.done.text",
      "transfer.shielded.done.backgroundRefresh", "transfer.shielded.done.out.title", "transfer.shielded.done.out.text",
      "dashpay.withdraw.done.title", "dashpay.withdraw.done.text", "dashpay.withdraw.done.timing",
      "dashpay.withdraw.done.balance", "dashpay.withdraw.done.landed",
      "pay.contact.from.sent", "pay.platform.done.confirmed", "pay.platform.done.debit", "pay.platform.done.debitAbout",
    );
    expect(required.filter((key) => !overrides[key])).toEqual([]);
  });

  it.each(SHIPPED_LOCALES)("translates the PIN step's summary of what it approves in $tag", ({ overrides }) => {
    const required = [...flatten(en).keys()].filter((key) => key.startsWith("components.pinStep."));
    expect(required.length).toBeGreaterThan(60);
    expect(required.filter((key) => !overrides[key])).toEqual([]);
  });

  it("uses translated source strings and keeps missing strings on English", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "de" } });
    expect(t("common.cancel")).toBe("Abbrechen");
    expect(t("routes.home")).toBe("Startseite");
    expect(t("app.loadingWallet")).toBe("Loading wallet…");
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ar" } });
    expect(t("settings.general.language")).toBe("اللغة");
  });

  it("uses English plural rules for untranslated keys in ja and ko", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ja" } });
    expect(t("lock.attemptsRemaining", { count: 1 })).toBe("1 attempt remaining");
    expect(t("lock.attemptsRemaining", { count: 2 })).toBe("2 attempts remaining");

    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ko" } });
    expect(t("lock.report.moreActions", { count: 1 })).toBe("1 more action");
  });

  it("isolates untranslated strings in ar with LRI/PDI and rich bdi dir=ltr", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ar" } });
    expect(t("app.loadingWallet")).toBe("\u2066Loading wallet…\u2069");
    expect(renderNodes(t.rich("network.confirmTitle", { network: "Testnet" }))).toBe("\u2066[bdi dir=ltr:Switch to \u2068Testnet\u2069?]\u2069");
    // Translated Arabic strings stay un-isolated in native RTL.
    expect(t("settings.general.language")).toBe("اللغة");
  });
});
