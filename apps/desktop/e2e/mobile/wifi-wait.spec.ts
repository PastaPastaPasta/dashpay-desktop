import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MAIN_PHRASE } from "../../src/fixture/vault";
import { expectLanguagesFit } from "../languageFit";
import { expect, test, type Page } from "./base";
import { openPhone, settle } from "./phone";

// What a phone says around "Wait for Wi-Fi" holds its text in every shipped language, on a narrow one at a large text
// size too. DW_LANG_SHOTS=<dir> also writes a picture per language, as languages-fit.spec.ts does.

const waitForWifi = (page: Page) =>
  page.evaluate(() => (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke("sync_wait_for_wifi", { wait: true }));

interface State {
  name: string;
  scenario?: string;
  extra?: string;
  open: (page: Page) => Promise<void>;
}

const RESTORE: State[] = [
  {
    name: "first-used",
    scenario: "no-wallet-mainnet",
    open: async (p) => {
      await p.getByTestId("onboarding-restore").tap();
      await p.getByTestId("restore-first-used").waitFor();
    },
  },
  {
    name: "download",
    scenario: "no-wallet-mainnet",
    extra: "&metered=1",
    open: async (p) => {
      await p.getByTestId("onboarding-restore").tap();
      await p.getByTestId("restore-input").fill(MAIN_PHRASE);
      await p.getByTestId("restore-finish").tap();
      await p.getByTestId("restore-download-text").waitFor();
    },
  },
  {
    name: "home",
    open: async (p) => {
      await waitForWifi(p);
      await p.getByTestId("wifi-wait").waitFor();
    },
  },
  {
    name: "payment",
    scenario: "two-step-moving",
    open: async (p) => {
      await waitForWifi(p);
      await p.locator('[data-txid="route:route-1"]').tap();
      await p.getByTestId("route-sheet-text").waitFor();
    },
  },
];

for (const state of RESTORE)
  for (const narrow of [false, true])
    test(`${state.name} holds every language's text${narrow ? ", 360 wide at text size 1.3" : ""}`, async ({ page }, info) => {
      test.slow();
      if (narrow) await page.setViewportSize({ width: 360, height: 740 });
      await openPhone(page, state.scenario ?? "funded", "light", `${state.extra ?? ""}${narrow ? "&textScale=1.3" : ""}`, info.project.name.startsWith("android") ? "android" : "ios");
      await state.open(page);
      await settle(page);
      const dir = process.env.DW_LANG_SHOTS ? join(process.env.DW_LANG_SHOTS, narrow ? "narrow" : "phone", state.name) : null;
      if (dir) mkdirSync(dir, { recursive: true });
      await expectLanguagesFit(page, dir ? (lang) => page.screenshot({ path: join(dir, `${info.project.name}-${lang}.png`), animations: "disabled" }) : undefined);
    });

test("the date hint pushes Continue no further than a scroll, in the longest languages at a large text size", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPhone(page, "no-wallet-mainnet", "light", "&textScale=1.3", info.project.name.startsWith("android") ? "android" : "ios");
  await RESTORE[0].open(page);
  for (const lang of ["es", "fr", "pt-BR", "ru", "uk"]) {
    await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    const go = page.getByTestId("restore-finish");
    await go.scrollIntoViewIfNeeded();
    await expect(go, lang).toBeInViewport({ ratio: 1 });
  }
});
