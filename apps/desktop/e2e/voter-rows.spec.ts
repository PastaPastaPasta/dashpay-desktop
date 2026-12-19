import { test } from "@playwright/test";
import { LANGS, openPane, votersFit, type Pane } from "./voterRows";

// In a window: a voting row's 64-character node name and its IPv6 service in a proposal's and a contested
// username's "Your masternodes" (voterRows.ts), in every language.

for (const pane of ["proposal", "name"] as Pane[])
  for (const lang of LANGS)
    for (const [width, height] of [[920, 600], [1280, 820]] as const)
      test(`${pane} pane: a 64-character node name with an IPv6 service, in a ${width} × ${height} window, ${lang}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openPane({ page, phone: false, lang }, pane);
        await votersFit({ page, phone: false, lang }, pane);
      });
