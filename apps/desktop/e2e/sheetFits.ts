import type { Page } from "@playwright/test";
import { IDENTITY } from "../src/fixture/dashpay";

/** What of an open sheet runs past its sides: its body scrolling sideways, and every drawn element outside it. */
export function sheetOverruns(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const sheet of document.querySelectorAll<HTMLElement>(".sheet")) {
      const s = sheet.getBoundingClientRect();
      const body = sheet.querySelector<HTMLElement>(".sheet-body");
      if (body && body.scrollWidth > body.clientWidth) out.push(`${sheet.dataset.testid} body scrolls ${body.scrollWidth} in ${body.clientWidth}`);
      for (const el of sheet.querySelectorAll<HTMLElement>("*")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || getComputedStyle(el).visibility === "hidden" || el.closest('[aria-hidden="true"]')) continue;
        if (r.right > s.right + 1 || r.left < s.left - 1) out.push(`${sheet.dataset.testid} ${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").split(" ")[0]} ${Math.round(r.left)}–${Math.round(r.right)} past ${Math.round(s.left)}–${Math.round(s.right)}`);
      }
    }
    return [...new Set(out)];
  });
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
