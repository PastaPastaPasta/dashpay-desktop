import { useSyncExternalStore } from "react";
import { currentLanguage, systemRegionLocale, useT } from "../../i18n";
import { ANYWHERE, SUPPORTED_COUNTRIES } from "./model";

/** The country whose gift cards Stores lists: the system's region when supported, else the US;
 * chosen in the Stores filters, kept for the run. */
let country: string = (() => {
  try {
    const region = new Intl.Locale(systemRegionLocale() ?? "en-US").region;
    return SUPPORTED_COUNTRIES.some((c) => c.code === region) ? region! : "US";
  } catch {
    return "US";
  }
})();
const countryWatchers = new Set<() => void>();

export function setGiftCountry(code: string) {
  country = code;
  for (const w of countryWatchers) w();
}

export function useGiftCountry(): string {
  return useSyncExternalStore(
    (w) => {
      countryWatchers.add(w);
      return () => void countryWatchers.delete(w);
    },
    () => country,
    () => country,
  );
}

/** A country's name in the app's language, else in English; `null` for one the app doesn't know. */
export function countryName(code: string, language: string): string | null {
  const known = SUPPORTED_COUNTRIES.find((c) => c.code === code);
  if (!known) return null;
  try {
    return new Intl.DisplayNames([language], { type: "region", fallback: "none" }).of(code) ?? known.name;
  } catch {
    return known.name;
  }
}

/** Names where a card works: its country, or "Worldwide". */
export function useCardCountryName(): (code: string | null) => string | null {
  const t = useT();
  return (code) => (code === null ? null : code === ANYWHERE ? t("giftCards.worldwide") : countryName(code, currentLanguage().tag));
}
