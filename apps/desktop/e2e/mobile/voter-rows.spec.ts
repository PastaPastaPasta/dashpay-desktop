import { test } from "./base";
import { LANGS, openPane, votersFit, type Pane } from "../voterRows";

// On a phone: a voting row's 64-character node name and its IPv6 service in a proposal's and a contested username's
// sheet (voterRows.ts), in every language, at the narrowest width and the largest text.

for (const pane of ["proposal", "name"] as Pane[])
  for (const lang of LANGS)
    for (const [width, height, scale] of [[360, 640, 1], [360, 640, 1.3], [390, 844, 1]] as const)
      test(`${pane} pane: a 64-character node name with an IPv6 service, ${width} × ${height}${scale === 1 ? "" : ` ×${scale}`}, ${lang}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height });
        const where = { page, phone: true, lang, extra: `&device=${info.project.name.startsWith("android") ? "android" : "ios"}${scale === 1 ? "" : `&textScale=${scale}`}` };
        await openPane(where, pane);
        await votersFit(where, pane);
      });
