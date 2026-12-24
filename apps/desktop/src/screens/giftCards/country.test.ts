import { afterEach, describe, expect, it } from "vitest";
import { countryName } from "./country";

const Real = Intl.DisplayNames;
afterEach(() => void ((Intl as { DisplayNames: unknown }).DisplayNames = Real));

describe("countryName", () => {
  it("names a country in the app's language, and nothing it doesn't know", () => {
    expect(countryName("ES", "en")).toBe("Spain");
    expect(countryName("ES", "de")).toBe("Spanien");
    expect(countryName("XI", "en")).toBeNull();
  });

  it("falls back to English where the WebView has no region names", () => {
    (Intl as { DisplayNames: unknown }).DisplayNames = class { of() { return undefined; } };
    expect(countryName("ES", "de")).toBe("Spain");
  });
});
