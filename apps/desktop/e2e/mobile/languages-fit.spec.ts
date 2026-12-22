import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expectLanguagesFit } from "../languageFit";
import { test } from "./base";
import { openPhone, settle } from "./phone";
import { ROUTES } from "./routeCases";
import { SHOTS } from "./shotStates";

// Every route and core screen of the phone holds its text in every shipped language. DW_LANG_SHOTS=<dir> also writes
// <dir>/phone/<state>/<project>-<lang>.png.

const STATES = [...SHOTS.map((s) => ({ name: s.name.replace(/^\d+-/, ""), scenario: s.scenario, extra: "", open: s.go })), ...ROUTES.map((r) => ({ ...r, name: `route-${r.name}`, extra: r.extra ?? "" }))];

for (const state of STATES)
  test(`${state.name} holds every language's text`, async ({ page }, info) => {
    test.slow();
    await openPhone(page, state.scenario ?? "funded", "light", state.extra, info.project.name.startsWith("android") ? "android" : "ios");
    await state.open(page);
    await settle(page);
    const dir = process.env.DW_LANG_SHOTS ? join(process.env.DW_LANG_SHOTS, "phone", state.name) : null;
    if (dir) mkdirSync(dir, { recursive: true });
    await expectLanguagesFit(page, dir ? (lang) => page.screenshot({ path: join(dir, `${info.project.name}-${lang}.png`), animations: "disabled" }) : undefined);
  });
