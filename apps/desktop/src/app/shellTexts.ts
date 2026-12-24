// The words the native shell shows outside the web view (docs/mobile.md, "Notifications"): the
// background notifications and the launcher shortcuts. They come from the catalog like every other
// string, in the user's language, and go to the shell at start and whenever the language changes;
// the shell fills in `{amount}` (decimal mark ".", as format/amount.ts) and `{who}` and holds no copy
// of its own.

import type { ShellTexts } from "../api/generated/types";
import { currentLanguage, isLoaded, loadLanguage, onLanguageRead, t, type Key } from "../i18n";
import { flatten } from "../i18n/core";
import { en } from "../i18n/en";
import { device } from "./device";
import { ui } from "./ui";

/** What the desktop's menus and dialogs say, by the English its Rust holds; none on a phone, which has neither. */
function nativeTexts(): Record<string, string> {
  if (device.info.mobile) return {};
  return Object.fromEntries([...flatten(en.native.desktop)].map(([key, english]) => [english as string, t(`native.desktop.${key}` as Key & `native.desktop.menu.${string}`)]));
}

export function shellTexts(): ShellTexts {
  return {
    received: t("notifications.received.amount", { amount: "{amount}" }),
    receivedDiscreet: t("notifications.received.discreet"),
    requestReceived: t("notifications.event.requestReceived", { who: "{who}" }),
    requestAccepted: t("notifications.event.requestAccepted", { who: "{who}" }),
    someone: t("notifications.event.someone"),
    shortcutReceive: t("home.shortcuts.receive"),
    shortcutSend: t("home.shortcuts.send"),
    shortcutScan: t("home.shortcuts.scan"),
    notifications: t("notifications.title"),
    native: nativeTexts(),
  };
}

/** Sends the shell its words now, after each change of language, and once a language's file has come: never the
 * English that stands in for a language still being read, unless its file can't be. Returns its stop. */
export function installShellTexts(): () => void {
  // `undefined`: nothing sent yet.
  let sent: string | undefined;
  const send = () => {
    const language = currentLanguage();
    const words = isLoaded(language) ? language.tag : `${language.tag} in English`;
    if (words === sent) return;
    if (isLoaded(language)) {
      sent = words;
      void device.setShellTexts(shellTexts());
    } else
      void loadLanguage(language).then(() => {
        // Its file came: `onLanguageRead` has sent it. It did not: English, once.
        if (currentLanguage() !== language || isLoaded(language) || words === sent) return;
        sent = words;
        void device.setShellTexts(shellTexts());
      });
  };
  const stop = [ui.subscribe(send), onLanguageRead(send)];
  send();
  return () => stop.forEach((off) => off());
}
