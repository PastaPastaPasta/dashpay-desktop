import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "@playwright/test";
import { FIXTURE_NOW } from "../src/fixture/wallet";
import { seedExplainerDismissed } from "./coinjoin";
import { fixtureUrl } from "./helpers";
import { expectLanguagesFit } from "./languageFit";
import { STATES } from "./sweepStates";

// Every screen and sheet of the window holds its text in every shipped language, at the usual size and at the
// smallest. DW_LANG_SHOTS=<dir> also writes <dir>/window/<state>/<size>-<lang>.png.

const SIZES = [
  { width: 1280, height: 820 },
  { width: 920, height: 600 },
];

for (const [name, state] of Object.entries(STATES))
  for (const size of SIZES)
    test(`${name} holds every language's text at ${size.width}`, async ({ page }, info) => {
      test.slow();
      await seedExplainerDismissed(page);
      if (state.clock) await page.clock.setFixedTime(FIXTURE_NOW);
      await page.setViewportSize(size);
      await page.goto(fixtureUrl(state.scenario, "light", state.extra ?? ""));
      await page.locator("[data-testid=toolbar], [data-testid=lock-screen], [data-testid=onboarding-welcome]").first().waitFor();
      await state.go(page);
      await page.mouse.move(0, 0);
      const dir = process.env.DW_LANG_SHOTS && info.project.name === "webkit" ? join(process.env.DW_LANG_SHOTS, "window", name) : null;
      if (dir) mkdirSync(dir, { recursive: true });
      await expectLanguagesFit(page, dir ? (lang) => page.screenshot({ path: join(dir, `${size.width}-${lang}.png`), animations: "disabled" }) : undefined);
    });
