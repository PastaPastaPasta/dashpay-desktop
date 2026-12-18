import type { Page } from "@playwright/test";
import { IDENTITY } from "../src/fixture/dashpay";

/** What may run past its box on purpose, so the text check below skips it (all else in a sheet, its body included,
 * is held to its own box):
 * - text cut with an ellipsis (`text-overflow: ellipsis`);
 * - an address line's head (`.address-line-head`), which an ellipsis or a clip cuts, as the result's txid line does;
 * - screen-reader text (`.sr-only`), and hidden copies that hold a place (`aria-hidden`, `visibility: hidden`);
 * - a row that scrolls sideways by design, named here. */
const SIDEWAYS_SCROLLERS = [".tabs", ".filter-chips", ".data-table", ".table-card", ".active-filters", ".tool-chips", ".pay-frequent-chips", ".phrase-suggestions", ".hero-breakdown", ".identity-keys-wrap"];

/** What of an open sheet runs past its sides: its body scrolling sideways (unless `text` alone is asked), every
 * drawn element outside it, and text that runs past its own box (which moves no element's box). */
export function sheetOverruns(page: Page, only?: "text") {
  return page.evaluate(([sideways, only]) => {
    const out: string[] = [];
    for (const sheet of document.querySelectorAll<HTMLElement>(".sheet")) {
      const s = sheet.getBoundingClientRect();
      const body = sheet.querySelector<HTMLElement>(".sheet-body");
      if (only !== "text") {
        if (body && body.scrollWidth > body.clientWidth) out.push(`${sheet.dataset.testid} body scrolls ${body.scrollWidth} in ${body.clientWidth}`);
        for (const el of sheet.querySelectorAll<HTMLElement>("*")) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || getComputedStyle(el).visibility === "hidden" || el.closest('[aria-hidden="true"]')) continue;
          if (r.right > s.right + 1 || r.left < s.left - 1) out.push(`${sheet.dataset.testid} ${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").split(" ")[0]} ${Math.round(r.left)}–${Math.round(r.right)} past ${Math.round(s.left)}–${Math.round(s.right)}`);
        }
      }
      // Text past its bounds: the glyphs' boxes against the nearest box that is not inline, and against the sheet's
      // body (a block may grow wider than the body to hold a word that can't break; the text then stays in its block).
      const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if (!t.textContent!.trim()) continue;
        let exempt = false;
        for (let e: HTMLElement | null = t.parentElement; e && e !== sheet; e = e.parentElement) {
          const cs = getComputedStyle(e);
          if (cs.textOverflow === "ellipsis" || cs.visibility === "hidden" || e.getAttribute("aria-hidden") === "true" || e.classList.contains("sr-only") || e.classList.contains("address-line-head") || sideways.some((x) => e!.matches(x))) exempt = true;
        }
        if (exempt) continue;
        let block = t.parentElement!;
        while (block !== sheet && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement!;
        const own = block.getBoundingClientRect();
        const bound = (t.parentElement!.closest(".sheet-body") ?? sheet).getBoundingClientRect();
        const b = { left: Math.max(own.left, bound.left), right: Math.min(own.right, bound.right) };
        const range = document.createRange();
        range.selectNodeContents(t);
        for (const r of range.getClientRects())
          if (r.width > 0 && (r.right > b.right + 1 || r.left < b.left - 1)) {
            out.push(`${sheet.dataset.testid} ${block.tagName.toLowerCase()}.${(block.getAttribute("class") ?? "").split(" ")[0]} text ${Math.round(r.left)}–${Math.round(r.right)} past ${Math.round(b.left)}–${Math.round(b.right)}`);
            break;
          }
      }
    }
    return [...new Set(out)];
  }, [SIDEWAYS_SCROLLERS, only] as const);
}

/** The payee's lines in an open sheet (its name, and the @username or wallet under it) that are not drawn whole: cut by
 * their ellipsis or clip. The text check above lets an ellipsis cut text on purpose; these lines must never be cut. */
export function namesCut(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".sheet .pay-payee-names > :is(.pay-payee-name, .contact-row-username:not(.pay-payee-address))")]
      .filter((e) => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.closest(".sheet")!.getAttribute("data-testid")} ${e.className} cut: ${e.scrollWidth} in ${e.clientWidth}`),
  );
}

/** A username as long as one can be (63 characters), with nowhere to break. */
export const LONG_NAME = Array.from({ length: 63 }, (_, i) => "abcdefghjkmnpqrstuvwxyz"[i % 23]).join("");

/** Bob, shown by that username: no display name, no profile. */
export async function longBob(page: Page) {
  await page.evaluate((n) => {
    const c = window.__dwFixture!.world.dashpay!.contacts.find((x) => x.summary.username === "bob")!;
    c.summary = { ...c.summary, username: n, displayName: null };
    c.profile = null;
    c.usernames = [n];
  }, LONG_NAME);
}

/** Bob, shown by his display name over that username (the payee's second line). */
export async function longBobNamed(page: Page) {
  await page.evaluate((n) => {
    const c = window.__dwFixture!.world.dashpay!.contacts.find((x) => x.summary.username === "bob")!;
    c.summary = { ...c.summary, username: n };
    c.usernames = [n];
  }, LONG_NAME);
}

/** Grace, whose contact request waits, shown by that username. */
export async function longGrace(page: Page) {
  await page.evaluate((n) => {
    const c = window.__dwFixture!.world.dashpay!.contacts.find((x) => x.summary.username === "grace")!;
    c.summary = { ...c.summary, username: n, displayName: null };
    c.profile = null;
    c.usernames = [n];
  }, LONG_NAME);
}

/** Mallory, who is no contact and publishes an address of each kind, found by that username: paid by username. */
export async function longMallory(page: Page) {
  await page.evaluate(([id, n]) => {
    const u = window.__dwFixture!.world.dashpay!.directory.find((x) => x.identity === id)!;
    u.username = n;
    u.displayName = null;
  }, [IDENTITY.mallory, LONG_NAME] as const);
}

/** A link to Mallory by that username. */
export const LONG_MALLORY_LINK = `dashpay://user?id=${IDENTITY.mallory}&username=${LONG_NAME}`;

/** For each control (by test id) in a sheet taller than the screen: the box that scrolls it (one whose overflow
 * scrolls and whose content is taller than it), and whether, scrolled to the end, a hit-test at the control's
 * centre lands on it. Read in the page: Playwright's own viewport check misreads a scrolled sheet on WebKit. */
export async function reachedByScroll(page: Page, ids: string[]) {
  return page.evaluate(async (ids) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const out: Record<string, { scrolls: boolean; hit: boolean }> = {};
    for (const id of ids) {
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      let box: HTMLElement | null = el.parentElement;
      while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 1)) box = box.parentElement;
      if (box) box.scrollTop = box.scrollHeight;
      await frame();
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      out[id] = { scrolls: box !== null && box.closest(".sheet") !== null, hit: at !== null && el.contains(at) };
    }
    return out;
  }, ids);
}
