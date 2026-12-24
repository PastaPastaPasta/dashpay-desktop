import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellTexts } from "../api/generated/types";
import { byTag, installLanguage, isLoaded, LANGUAGES, t, type Language } from "../i18n";
import { installDeviceBridge, webDeviceInfo } from "./device";
import { installShellTexts, shellTexts } from "./shellTexts";
import { DEFAULT_PREFS, ui } from "./ui";

const initial = ui.get();
afterEach(() => ui.set(initial));

describe("the shell's words", () => {
  it("come from the catalog in the chosen language, with the shell's placeholders left in", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "en" } });
    expect(shellTexts()).toMatchObject({ received: "Received {amount}", requestReceived: "{who} sent you a contact request", shortcutScan: "Scan" });
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "en-XA" } });
    const pseudo = shellTexts();
    expect(pseudo.received).toContain("{amount}");
    expect(pseudo.received).not.toBe("Received {amount}");
    expect(pseudo.requestAccepted).toContain("{who}");
    expect(pseudo.shortcutScan).not.toBe("Scan");
  });
});

describe("what the shell is sent", () => {
  /** A language of the test's own whose file `load` reads. */
  const own = (tag: string, load: () => Promise<Record<string, string>>): Language => ({ tag, name: tag, dir: "ltr", messages: new Map(), file: { complete: true, load } });
  const added: Language[] = [];
  let stop = () => {};
  const add = (l: Language) => (LANGUAGES.push(l), added.push(l), l);
  const phone = () => {
    const sent: string[] = [];
    installDeviceBridge({ info: webDeviceInfo("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148", ""), setShellTexts: async (texts: ShellTexts) => void sent.push(texts.someone) });
    return sent;
  };
  const use = (language: string) => ui.set({ prefs: { ...DEFAULT_PREFS, language } });
  const settle = () => new Promise((done) => setTimeout(done, 5));
  afterEach(() => {
    stop();
    installDeviceBridge({ info: webDeviceInfo("Mozilla/5.0 (Macintosh)", "") });
    for (const l of added.splice(0)) LANGUAGES.splice(LANGUAGES.indexOf(l), 1);
  });

  it("is never the English that stands in for a language still being read", async () => {
    let come!: (m: Record<string, string>) => void;
    add(own("xx-late", () => new Promise((done) => (come = done))));
    use("en");
    const sent = phone();
    stop = installShellTexts();
    expect(sent).toEqual(["Someone"]);
    use("xx-late");
    await settle();
    expect(sent).toEqual(["Someone"]);
    come({ "notifications.event.someone": "Alguien" });
    await settle();
    expect(sent).toEqual(["Someone", "Alguien"]);
  });

  it("is English while a language's file can't be read, and its own words once it can", async () => {
    let broken = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const xx = add(own("xx-fails", async () => {
      if (broken) throw new Error("no such chunk");
      return { "notifications.event.someone": "Alguien" };
    }));
    use("xx-fails");
    const sent = phone();
    await installLanguage();
    expect(isLoaded(xx)).toBe(false);
    expect(t("notifications.event.someone")).toBe("Someone");
    stop = installShellTexts();
    await settle();
    // Other changes ask for the file no more, and send nothing.
    const tries = error.mock.calls.length;
    for (let i = 0; i < 20; i++) ui.set({ discreet: i % 2 === 0 });
    await settle();
    expect(error.mock.calls.length).toBe(tries);
    expect(sent).toEqual(["Someone"]);
    broken = false;
    use("en");
    use("xx-fails");
    await settle();
    expect(sent.at(-1)).toBe("Alguien");
    expect(byTag("xx-fails")).toBe(xx);
    error.mockRestore();
  });
});
