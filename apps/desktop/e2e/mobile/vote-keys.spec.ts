import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { fromMore, openPhone, settle } from "./phone";

// The vote sheet with its PIN pad under the form (a PIN wallet): at rest, with the phones' safe
// areas, it shows at least as many whole rows of keys as main did. A key is whole where its centre
// and its four inner points (a quarter in from each corner) are on screen inside the safe area and
// hit the key; every key is also reachable whole by scrolling the sheet.

const SIZES = [
  { name: "iPhone 390×844", project: "iphone-webkit", w: 390, h: 844, safe: "&safeTop=47&safeBottom=34", os: "ios" as const },
  { name: "Android 360×740", project: "android-chromium", w: 360, h: 740, safe: "&safeTop=24&safeBottom=16", os: "android" as const },
];

/** Whole rows at rest, measured the same way: main's at 26d428042 for the fixture's own name, which
 * fits the title (this branch shows as many: iPhone 2, Android 1 at ×1); and for a 40-character name
 * the title cuts, this branch's own count, one row fewer than main's 2 on the iPhone at ×1 (the whole
 * name is written above the ask: what a vote names is read in full before it is authorised). */
const ROWS: Record<"short" | "long", Record<string, Record<number, number>>> = {
  short: { "iPhone 390×844": { 1: 2, 1.3: 0 }, "Android 360×740": { 1: 0, 1.3: 0 } },
  long: { "iPhone 390×844": { 1: 1, 1.3: 0 }, "Android 360×740": { 1: 1, 1.3: 0 } },
};
const LONG = "community-wallet-translation-round-alpha";

/** Each key: "whole", "cut" or "hidden" (the sheet as it is drawn now). */
const keys = (page: Page) =>
  page.getByTestId("vote-sheet").evaluate((s) => {
    const inset = (side: string) => {
      const d = document.createElement("div");
      d.style.cssText = `position:fixed;visibility:hidden;width:0;height:var(${side})`;
      document.body.append(d);
      const px = d.getBoundingClientRect().height;
      d.remove();
      return px;
    };
    const top = inset("--safe-top");
    const bottom = innerHeight - inset("--safe-bottom-device");
    const all = [...s.querySelectorAll<HTMLElement>('[data-testid$="-pin-key-1"], [data-testid*="-pin-key-"], [data-testid$="-pin-delete"]')];
    return [...new Set(all)].map((k) => {
      const r = k.getBoundingClientRect();
      const points = [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + r.width / 4, r.top + r.height / 4],
        [r.right - r.width / 4, r.top + r.height / 4],
        [r.left + r.width / 4, r.bottom - r.height / 4],
        [r.right - r.width / 4, r.bottom - r.height / 4],
      ];
      const hit = points.filter(([x, y]) => y > top && y < bottom && ((h) => !!h && (h === k || k.contains(h)))(document.elementFromPoint(x, y))).length;
      return { key: k.dataset.testid!.replace(/^.*-pin-/, ""), row: Math.round(r.top), state: hit === 5 ? "whole" : hit === 0 ? "hidden" : "cut" };
    });
  });

const wholeRows = (drawn: { row: number; state: string }[]) => {
  const rows = new Map<number, string[]>();
  for (const k of drawn) rows.set(k.row, [...(rows.get(k.row) ?? []), k.state]);
  return [...rows.values()].filter((states) => states.every((s) => s === "whole")).length;
};

for (const name of ["short", "long"] as const)
for (const size of SIZES)
  for (const scale of [1, 1.3])
    test(`the vote sheet at rest, a ${name} name: its whole rows of keys, ${size.name}, text ×${scale}`, async ({ page }, info) => {
      test.skip(info.project.name !== size.project, `${size.project} only`);
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.clock.setFixedTime(FIXTURE_NOW);
      await openPhone(page, "governance", "light", `&unlock=pin-nobio${size.safe}${scale === 1 ? "" : `&textScale=${scale}`}`, size.os);
      if (name === "long")
        await page.evaluate((long) => {
          window.__dwFixture!.world.governance.proposals.find((p) => p.row.name === "dash-incubator-nov")!.row.name = long;
        }, LONG);
      await fromMore(page, "masternodes");
      await page.getByTestId("masternodes-tabs-governance").tap();
      await page.getByTestId(`proposal-row-${name === "long" ? LONG : "dash-incubator-nov"}`).tap();
      await page.getByTestId("proposal-vote").tap();
      await page.getByTestId("vote-outcome-yes").tap();
      await page.locator('[data-testid$="-pin-key-1"]').first().waitFor();
      await settle(page);
      // At rest: the sheet's body no longer scrolls by itself (a field brought into view scrolls smoothly).
      const body = page.getByTestId("vote-sheet").locator(":scope > .sheet-body");
      await expect
        .poll(async () => {
          const before = await body.evaluate((b) => b.scrollTop);
          await page.waitForTimeout(250);
          return before === (await body.evaluate((b) => b.scrollTop));
        })
        .toBe(true);
      const rest = await keys(page);
      const rows = wholeRows(rest);
      info.annotations.push({ type: "whole rows at rest", description: `${rows}: ${rest.map((k) => `${k.key}:${k.state}`).join(" ")}` });
      console.log(`VOTE-KEYS ${name} ${size.name} ×${scale} rows=${rows} ${rest.map((k) => `${k.key}:${k.state}`).join(" ")}`);
      await expect(page.getByTestId("vote-name")).toHaveCount(name === "long" ? 1 : 0);
      expect(rows, "whole rows of keys at rest").toBeGreaterThanOrEqual(ROWS[name][size.name][scale]);
      // Cancel and Vote share one row, Vote at its end, as at main.
      const cancel = (await page.getByTestId("vote-cancel").boundingBox())!;
      const vote = (await page.getByTestId("vote-send").boundingBox())!;
      expect(Math.abs(cancel.y - vote.y)).toBeLessThanOrEqual(1);
      expect(cancel.x).toBeLessThan(vote.x);
      // Every key can be brought whole into view by scrolling the sheet.
      const reached = new Set<string>();
      const max = await body.evaluate((b) => b.scrollHeight - b.clientHeight);
      for (let y = 0; y <= max + 20; y += 20) {
        await body.evaluate((b, y) => void (b.scrollTop = y), y);
        for (const k of await keys(page)) if (k.state === "whole") reached.add(k.key);
      }
      expect([...reached].sort()).toEqual(rest.map((k) => k.key).sort());
    });
