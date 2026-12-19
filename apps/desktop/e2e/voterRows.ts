import { expect, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../src/fixture/wallet";
import { fixtureUrl } from "./helpers";
import { fromMore } from "./mobile/phone";
import { LONG_WALLET, lineFits } from "./sheetFits";

// The rows of "Your masternodes" in a proposal's pane and a contested username's pane: a 64-character node name
// beside the service the masternode list gives it, here an IPv6 address and port. The name wraps where it must; the
// service is never broken. The window and phone specs run these in every language.

export const IPV6 = "[2001:db8:85a3::8a2e:370:7334]:19999";
export const LANGS = ["en", "ar", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "ru", "tr", "zh-Hans"];

export type Pane = "proposal" | "name";
export type Where = { page: Page; phone: boolean; lang: string; extra?: string; theme?: "light" | "dark" };

const ROWS: Record<Pane, string> = {
  proposal: '[data-testid="proposal-pane-masternodes"] > li',
  name: '[data-testid="name-pane-masternodes"] > li',
};

/** Every voting masternode of this pane gets a 64-character label and an IPv6 service in the wallet's masternode
 * list, as the list can hold them; the list is then read again. */
async function longVoters(page: Page, pane: Pane) {
  await page.evaluate(
    ({ pane, label, service }) => {
      const f = window.__dwFixture!;
      const w = f.world;
      const hashes = pane === "proposal" ? w.governance.masternodes.map((m) => m.proTxHash) : w.governance.names.names.voters.map((v) => v.proTxHash);
      const template = w.masternodes.rows[0];
      for (const proTxHash of hashes) {
        const i = w.masternodes.rows.findIndex((r) => r.proTxHash === proTxHash);
        if (i >= 0) w.masternodes.rows[i] = { ...w.masternodes.rows[i], label, service };
        else w.masternodes.rows.push({ ...template, proTxHash, label, service, payouts30d: 0, payoutsIncomplete: false, lastPayout: null });
      }
      f.emit({ kind: "masternodes", network: w.launch.network.dirName });
    },
    { pane, label: LONG_WALLET, service: IPV6 },
  );
}

/** The pane open with its voting rows drawn, in a window or a phone's sheet. */
export async function openPane(w: Where, pane: Pane) {
  const { page, phone } = w;
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(fixtureUrl(pane === "proposal" ? "governance" : "names", w.theme ?? "light", `${phone ? (w.extra ?? "") : ""}${w.lang === "en" ? "" : `&lang=${w.lang}`}`));
  await page.locator(phone ? '[data-testid="compact-topbar"]' : '[data-testid="toolbar"]').waitFor();
  // The language asked for is the one drawn: a tag the app doesn't know would fall back to English unseen.
  await expect(page.locator("html")).toHaveAttribute("lang", w.lang === "en" ? /^en/ : w.lang);
  await longVoters(page, pane);
  if (phone) await fromMore(page, "masternodes");
  else await page.getByTestId("sidebar-masternodes").click();
  await page.getByTestId("page-masternodes").waitFor();
  const tab = page.getByTestId(pane === "proposal" ? "masternodes-tabs-governance" : "masternodes-tabs-names");
  if (phone) await tab.tap();
  else await tab.click();
  if (phone) {
    const row = pane === "proposal" ? "proposal-row-dash-incubator-nov" : `name-row-${await page.evaluate(() => window.__dwFixture!.world.governance.names.names.contests[0].label)}`;
    await page.getByTestId(row).tap();
  }
  await expect(page.locator(ROWS[pane]).first()).toContainText(IPV6);
  await page.evaluate(() => document.fonts.ready);
}

/** Each row's name side holds the 64-character name whole inside its box, its service sits whole on one line, and
 * the vote's status beside them is not squeezed. */
export async function votersFit(w: Where, pane: Pane) {
  await lineFits(w.page, `${pane} pane: the node name`, `${ROWS[pane]} > span:first-child`, LONG_WALLET);
  const lines = await w.page.evaluate(([rows, service]) => {
    const out: string[] = [];
    for (const li of document.querySelectorAll<HTMLElement>(rows)) {
      const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      let found = false;
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const at = t.nodeValue?.indexOf(service) ?? -1;
        if (at < 0) continue;
        found = true;
        const range = document.createRange();
        range.setStart(t, at);
        range.setEnd(t, at + service.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0.5);
        const tops = new Set(rects.map((r) => Math.round(r.top)));
        if (tops.size !== 1) out.push(`the service on ${tops.size} lines`);
        const box = li.getBoundingClientRect();
        for (const r of rects) if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`the service past its row (${r.left.toFixed(0)}..${r.right.toFixed(0)} in ${box.left.toFixed(0)}..${box.right.toFixed(0)})`);
      }
      if (!found) out.push("no service whole in one run of text");
      // The vote's status beside it is never squeezed: as wide as it is on one line, or as the row.
      const status = li.querySelector<HTMLElement>(":scope > span:last-child")!;
      const probe = status.cloneNode(true) as HTMLElement;
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;width:max-content";
      li.append(probe);
      const own = probe.getBoundingClientRect().width;
      probe.remove();
      const width = status.getBoundingClientRect().width;
      if (width < Math.min(own, li.getBoundingClientRect().width) - 1) out.push(`the status squeezed (${width.toFixed(0)} of its ${own.toFixed(0)} px)`);
    }
    return out;
  }, [ROWS[pane], IPV6] as const);
  expect(lines, `${pane} pane: the service`).toEqual([]);
}
