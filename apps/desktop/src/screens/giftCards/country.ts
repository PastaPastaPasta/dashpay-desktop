import { useSyncExternalStore } from "react";
import { systemRegionLocale } from "../../i18n";
import { SUPPORTED_COUNTRIES } from "./model";

/** The country whose gift cards Bitrefill lists (CTX and PiggyCards sell US cards only): the
 * system's region when supported, else the US; chosen in the Stores filters, kept for the run. */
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
