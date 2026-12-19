import { expect, test, type Locator, type Page } from "./base";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { authorize } from "../helpers";
import { fromMore, openPhone, settle, tab } from "./phone";
import { belowOf, LAST_ROWS, navDone, SURFACES, type Surface } from "./removedRows";

// On a phone a row the user removed collapses out of its list (components/leavingRows.tsx): it fades as its
// height goes to nothing over 200 ms, the rows below moving up with it; inert, out of the tab order and hidden
// from assistive tech from its first closing frame. A row that leaves for any other reason goes in one frame.

interface Left {
  what: string;
  /** The height it collapses from, and how many of its elements are drawn, in its first closing frame. */
  start: number;
  drawn: number;
  inert: boolean;
  hidden: boolean;
  testIds: number;
  animations: string[];
  at: number;
  gone: number | null;
}

/** Records each element that starts to leave: how it is in its first closing frame, and when it went. */
function watchLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __left: Left[] };
    w.__left = [];
    const seen = new Map<Element, Left>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll("[data-collapsing]"))
        if (!seen.has(el)) {
          const entry = {
            start: parseFloat((el as HTMLElement).style.getPropertyValue("--leave-height")),
            drawn: [...el.querySelectorAll("*")].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden").length,
            what: `${el.tagName.toLowerCase()}.${el.className} ${el.getAttribute("data-contact") ?? el.querySelector("[data-contact]")?.getAttribute("data-contact") ?? el.textContent?.slice(0, 40) ?? ""}`,
            inert: (el as HTMLElement).inert,
            hidden: el.getAttribute("aria-hidden") === "true",
            testIds: (el.hasAttribute("data-testid") ? 1 : 0) + el.querySelectorAll("[data-testid]").length,
            animations: el.getAnimations().map((a) => (a as CSSAnimation).animationName),
            at: performance.now(),
            gone: null,
          };
          seen.set(el, entry);
          w.__left.push(entry);
        }
      for (const [el, entry] of seen) if (!el.isConnected && entry.gone === null) entry.gone = performance.now();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-collapsing"] });
  });
}
const lefts = (page: Page) => page.evaluate(() => (window as unknown as { __left: Left[] }).__left);

/** Every painted frame from now (read after layout, before paint): its time, the leaving row's height (or null)
 * and how far what follows moves per pixel of that height (its gap taken up with it), the box of the element
 * that stood under the removed row (against what holds it, and on screen), where the page is scrolled, and how
 * many elements match `count`. */
function watchFrames(below: Locator, count = "") {
  return below.evaluate((el, count) => {
    const w = window as unknown as { __frames: { leaving: number | null; share: number | null; at: number; top: number; vtop: number; left: number; right: number; scroll: number; count: number; after: string | null }[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        ro.unobserve(e.target);
        e.target.remove();
      }
      const leaving = document.querySelector("[data-collapsing]");
      const r = el.getBoundingClientRect();
      // Against what holds it: a sheet fitted to its rows shrinks from its top edge.
      // Drawn anew, it shows as no box at all (NaN), not as a stall.
      const from = el.parentElement?.getBoundingClientRect().top ?? NaN;
      const px = (name: string) => parseFloat((leaving as HTMLElement | null)?.style.getPropertyValue(name) ?? "");
      const share = leaving ? (px("--leave-height") + px("--leave-gap")) / px("--leave-height") : null;
      const scroller = document.querySelector(".app-pages main") ?? document.scrollingElement!;
      w.__frames.push({
        leaving: leaving ? leaving.getBoundingClientRect().height : null,
        share: share !== null && Number.isFinite(share) ? share : null,
        at: performance.now(),
        top: r.top - from,
        vtop: el.isConnected ? r.top : NaN,
        left: r.left,
        right: r.right,
        scroll: scroller.scrollTop,
        count: count ? document.querySelectorAll(count).length : 0,
        // What the first match stands after (its previous sibling's test id).
        after: count ? (document.querySelector(count)?.previousElementSibling?.getAttribute("data-testid") ?? null) : null,
      });
    });
    const tick = () => {
      if (w.__stop) return;
      const probe = document.createElement("i");
      probe.style.cssText = "position:fixed;width:1px;height:1px;pointer-events:none";
      document.body.append(probe);
      ro.observe(probe);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, count);
}
type Frame = Awaited<ReturnType<typeof frames>>[number];

/** Between the last frame drawn with the row and the first without it, how far `value` moves beyond what was still
 * to go: the row's height left in that frame (none, unless frames were dropped) and its gap's share with it. */
function endJump(during: Frame[], value: (f: Frame) => number) {
  const last = during.at(-2)!;
  return Math.abs(value(during.at(-1)!) - value(last) + last.leaving! * (last.share ?? 1));
}

const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: { leaving: number | null; share: number | null; at: number; top: number; vtop: number; left: number; right: number; scroll: number; count: number; after: string | null }[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });

/** The frames, once one is drawn without the leaving row after the last one with it; or, when no frame drew the
 * row leaving at all, two after it went. */
async function framesPastIt(page: Page) {
  const state = () =>
    page.evaluate(() => {
      const f = (window as unknown as { __frames: { leaving: number | null; at: number }[] }).__frames;
      const gone = (window as unknown as { __left?: { gone: number | null }[] }).__left?.[0]?.gone ?? null;
      const last = f.findLastIndex((x) => x.leaving !== null);
      if (last >= 0 && f.length > last + 1) return "past it";
      if (last < 0 && gone !== null && f.filter((x) => x.at > gone).length >= 2) return "past it";
      return `${f.length} frames, last with the row ${last}, gone ${gone}, rows leaving now ${document.querySelectorAll("[data-collapsing]").length}`;
    });
  await expect.poll(state, { timeout: 10_000 }).toBe("past it");
  return frames(page);
}

/** The frames that drew the collapse (with `before` frames ahead of it) and the first one after; `null` when none
 * drew it: under load the first frame after the re-read can come after the collapse's own backstop ended it, which
 * is main's one-frame removal, so there is nothing to look at frame by frame. */
function collapseFrames(shot: Frame[], before = 0): Frame[] | null {
  const first = shot.findIndex((f) => f.leaving !== null);
  if (first < 0) {
    test.info().annotations.push({ type: "no frame drew the collapse", description: "the page drew no frame before the collapse's backstop ended it (a starved box): checked as a one-frame removal" });
    return null;
  }
  return shot.slice(Math.max(0, first - before), shot.findLastIndex((f) => f.leaving !== null) + 2);
}

/** Puts off the end of whatever leaves: its collapse paused, its own timer never set. */
function holdLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __restore: () => void; __hold: MutationObserver };
    const timeout = window.setTimeout;
    window.setTimeout = ((f: TimerHandler, ms?: number, ...rest: unknown[]) => (ms === 300 ? 0 : timeout(f, ms, ...rest))) as typeof setTimeout;
    w.__restore = () => void (window.setTimeout = timeout);
    w.__hold = new MutationObserver(() => {
      for (const el of document.querySelectorAll("[data-collapsing]")) for (const a of el.getAnimations()) a.pause();
    });
    w.__hold.observe(document.body, { childList: true, subtree: true, attributes: true });
  });
}
function endLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __restore: () => void; __hold: MutationObserver };
    w.__hold.disconnect();
    w.__restore();
    for (const el of document.querySelectorAll("[data-collapsing]")) for (const a of el.getAnimations()) a.finish();
  });
}

/** Removes `s`'s row and checks how it went: one leaving, in its first frame inert and hidden from assistive
 * tech, nothing in it found by test id, collapsing; the element under it moving up with the collapse, and still
 * in the frame after the row is gone (no second jump); nothing moved sideways. */
async function removeAndWatch(page: Page, s: Surface) {
  // As drawn before: its height, and how many of its elements are drawn (none is shown that was hidden).
  const drawnBefore = await s.row(page).evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    drawn: [...el.querySelectorAll("*")].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden").length,
  }));
  const below = await belowOf(page, s.row(page));
  // Against what holds it, as the frames are read: a sheet fitted to its rows shrinks from its top edge.
  const inParent = () => below.evaluate((el) => el.getBoundingClientRect().top - (el.parentElement?.getBoundingClientRect().top ?? NaN));
  const beforeInParent = await inParent();
  await watchLeaving(page);
  await watchFrames(below);
  await s.remove(page);
  await expect.poll(async () => (await lefts(page)).length, { message: "the row leaves by collapsing" }).toBe(1);
  await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
  const shot = await framesPastIt(page);
  const [left] = await lefts(page);
  expect(left).toMatchObject({ inert: true, hidden: true, testIds: 0 });
  expect(left.start, "it collapses from its height as drawn").toBeCloseTo(drawnBefore.height, 0);
  expect(left.drawn, "nothing in it is shown that was hidden").toBe(drawnBefore.drawn);
  expect(left.animations).toContain("compact-row-leave");
  expect(left.gone! - left.at).toBeLessThan(600);
  // The frames the row was drawn leaving, and the first one after.
  const during = collapseFrames(shot);
  if (!during) {
    expect(beforeInParent - (await inParent()), "it went, and what was below it moved up in its list").toBeGreaterThan(8);
    return;
  }
  for (let i = 1; i < during.length; i++) expect(during[i].top, `frame ${i}: the rows below only move up`).toBeLessThanOrEqual(during[i - 1].top + 0.5);
  // On screen too: a page pulled back by its scroll would show here.
  for (let i = 1; i < during.length; i++) expect(during[i].vtop, `frame ${i}: on screen the rows below never move down ${JSON.stringify(during.map((f) => [f.leaving, f.vtop, f.scroll]))}`).toBeLessThanOrEqual(during[i - 1].vtop + 1);
  // The last frame with the row and the first without it: no jump at the end.
  expect(endJump(during, (f) => f.top), `no second jump as the row goes: ${left.what} ${JSON.stringify(during.map((f) => [f.leaving, f.share, f.top, Math.round(f.at)]))}`).toBeLessThanOrEqual(1.5);
  // It moved, over several frames, as far as the row took.
  expect(beforeInParent - during.at(-1)!.top, "it moved up in its list as far as the row took").toBeGreaterThan(8);
  // Unless the page dropped frames during it (50 ms or more between two it drew), one of them is between.
  const starved = during.some((f, i) => i > 0 && f.at - during[i - 1].at >= 50);
  if (!starved) expect(during.filter((f) => f.top < during[0].top - 0.5 && f.top > during.at(-1)!.top + 0.5).length, `frames in between: ${JSON.stringify(during.map((f) => [f.leaving, f.top, Math.round(f.at)]))}`).toBeGreaterThanOrEqual(1);
  for (const f of during) expect([f.left, f.right]).toEqual([during[0].left, during[0].right]);
}

for (const s of SURFACES)
  test(`${s.name}: the row collapses, the rows below moving up with it`, async ({ page }) => {
    await s.open(page);
    await removeAndWatch(page, s);
  });

for (const s of SURFACES)
  test(`${s.name}, in Arabic: the collapse moves nothing sideways`, async ({ page }, info) => {
    test.skip(info.project.name !== "iphone-webkit", "right to left, once, on WebKit");
    await s.open(page, "&lang=ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await removeAndWatch(page, s);
  });

/** Every frame from now (read in a task after each rAF), until `places` stops it: the top of each of `sels` (null
 * when absent). */
function watchPlaces(page: Page, sels: string[]) {
  return page.evaluate((sels) => {
    const w = window as unknown as { __places: (number | null)[][]; __placesStop: boolean };
    w.__places = [];
    w.__placesStop = false;
    const read = () => {
      if (w.__placesStop) return;
      w.__places.push(sels.map((sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? null));
      requestAnimationFrame(() => setTimeout(read, 0));
    };
    requestAnimationFrame(() => setTimeout(read, 0));
  }, sels);
}
/** The frames, once the first of the watched elements has been drawn for `after` frames (however long the flow
 * before it took). */
const places = async (page: Page, after = 30) => {
  await page.waitForFunction(
    (after) => {
      const f = (window as unknown as { __places: (number | null)[][] }).__places;
      const first = f.findIndex((x) => x[0] !== null);
      return first >= 0 && f.length >= first + after;
    },
    after,
    { timeout: 20_000 },
  );
  return page.evaluate(() => {
    const w = window as unknown as { __places: (number | null)[][]; __placesStop: boolean };
    w.__placesStop = true;
    return w.__places;
  });
};

// The last row of each list: it collapses like any other row, or, where the list's own empty state takes its place
// (or its sheet closes), it goes in one frame, as before, and nothing moves.
for (const s of LAST_ROWS)
  test(`the last row: ${s.name}`, async ({ page }) => {
    await s.open(page);
    if (s.ends === "collapse") return removeAndWatch(page, s);
    await watchLeaving(page);
    if (s.ends === "closes") {
      await s.remove(page);
      await expect(page.locator(s.sheet)).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await lefts(page), "nothing collapses: the sheet closes at once").toEqual([]);
      return;
    }
    const rowTop = (await s.row(page).boundingBox())!.y;
    const stillTop = s.still ? await page.locator(s.still).evaluate((el) => el.getBoundingClientRect().top) : null;
    await watchPlaces(page, [s.then, s.still ?? "none"]);
    await s.remove(page);
    await expect(page.locator(s.then)).toBeVisible();
    const seen = await places(page);
    expect(await lefts(page), "nothing collapses: the empty state takes its place at once").toEqual([]);
    const thenTops = [...new Set(seen.map((f) => f[0]).filter((t) => t !== null))];
    expect(thenTops, "it does not move once shown").toHaveLength(1);
    if (s.inPlace) expect(thenTops[0]!).toBeCloseTo(rowTop, 0);
    if (stillTop !== null) for (const f of seen) expect(f[1], "what is below stays put").toBeCloseTo(stillTop, 0);
  });

test("the last row: Contacts, the only request with nothing else: its group collapses where it is, and Hidden comes in under it", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "");
  await page.evaluate(() => {
    const dp = window.__dwFixture!.world.dashpay;
    dp.contacts = [dp.contacts.find((c) => c.summary.relation === "pendingIncoming")!];
  });
  await tab(page, "contacts");
  const group = page.getByTestId("contacts-group-requests");
  await expect(group.locator("li")).toHaveCount(1);
  await navDone(page);
  await settle(page);
  const top = (await group.boundingBox())!.y;
  await watchLeaving(page);
  await watchPlaces(page, ["[data-collapsing]", '[data-testid="contacts-group-hidden"]']);
  await group.locator("li").first().getByTestId("contact-row-ignore").tap();
  const seen = await places(page);
  expect((await lefts(page)).length, "the group collapses").toBe(1);
  const trace = JSON.stringify(seen);
  for (const f of seen) if (f[0] !== null) expect(f[0], `the collapsing group stays where it was ${trace}`).toBeCloseTo(top, 0);
  const hidden = seen.map((f) => f[1]).filter((t): t is number => t !== null);
  for (let i = 1; i < hidden.length; i++) expect(hidden[i], `Hidden only moves up ${trace}`).toBeLessThanOrEqual(hidden[i - 1] + 1);
  expect(hidden.at(-1)!).toBeCloseTo(top, 0);
});

const CONTACTS = SURFACES[0];
const REQUESTS = '[data-testid="contacts-group-requests"]';

test("a removal held: the row stays as it is until the reply, then collapses", async ({ page }) => {
  // Saved links re-read once the removal answers. (Contacts learn of an ignore from the engine's change event,
  // which comes before the reply: the row leaves then, on main too.)
  const links = SURFACES[2];
  await links.open(page, "&hold=dismiss_stashed_link");
  await watchLeaving(page);
  const list = page.getByTestId("saved-links-list");
  const row = links.row(page);
  const box = await row.boundingBox();
  const titles = await list.locator(".saved-link-title").allTextContents();
  await links.remove(page);
  await page.waitForTimeout(600);
  expect(await lefts(page)).toEqual([]);
  expect(await row.boundingBox()).toEqual(box);
  expect(await list.locator(".saved-link-title").allTextContents()).toEqual(titles);
  await page.evaluate(() => window.__dwFixture!.release("dismiss_stashed_link"));
  await expect.poll(async () => (await lefts(page)).length).toBe(1);
  expect((await lefts(page))[0].what).toContain(titles[0]);
  await expect(list.locator("li")).toHaveCount(2);
});

test("a removal that fails leaves the row as it is, with the error as before; nothing collapses", async ({ page }) => {
  await CONTACTS.open(page, "&fail=dashpay_ignore_contact:none");
  await watchLeaving(page);
  const names = () => page.locator(REQUESTS).getByTestId("contact-row").allTextContents();
  const before = await names();
  await CONTACTS.remove(page);
  await expect(page.getByRole("alert").or(page.getByTestId("toast")).first()).toBeVisible();
  await page.waitForTimeout(800);
  expect(await lefts(page)).toEqual([]);
  expect(await names()).toEqual(before);
});

test("a row that leaves because the data changed goes in one frame; only the user's own removal collapses", async ({ page }) => {
  const links = SURFACES[2];
  await links.open(page);
  await watchLeaving(page);
  const list = page.getByTestId("saved-links-list");
  const titles = await list.locator(".saved-link-title").allTextContents();
  // Another device forgets the second link; the list learns it on its next read, which this removal starts.
  await page.evaluate(() => void window.__dwFixture!.world.stash.splice(1, 1));
  await list.locator("li").first().getByTestId("saved-link-remove").tap();
  await expect(list.locator("li:not([data-collapsing])")).toHaveCount(1);
  const left = await lefts(page);
  expect(left.map((l) => l.what), "only the removed link collapses").toHaveLength(1);
  expect(left[0].what).toContain(titles[0]);
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list.locator(".saved-link-title")).toHaveText([titles[2]]);
});

/** What has focus: a request row's name, the page's heading, or what else. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (!a || a === document.body) return "body";
    if (a.closest("[data-collapsing]")) return "in the closing row";
    if (a.matches('[data-testid="contact-row"], .bell-row-open')) return `row ${a.querySelector(".contact-row-name, .bell-row-title")?.textContent ?? a.textContent}`;
    if (a.tagName === "H1" || a.tagName === "H2") return "heading";
    return `${a.tagName} ${a.getAttribute("data-testid") ?? ""}`;
  });
const rowName = (row: Locator) => row.locator(".contact-row-name, .bell-row-title").first().textContent().then((t) => `row ${t}`);

test("a closing row is out of every count and every role query", async ({ page }) => {
  await CONTACTS.open(page);
  await holdLeaving(page);
  await CONTACTS.remove(page);
  await expect(page.locator("[data-collapsing]")).toHaveCount(1);
  await expect(page.locator(REQUESTS).getByTestId("contact-row")).toHaveCount(1);
  await expect(page.locator(REQUESTS).getByRole("button", { name: /^Ignore/ })).toHaveCount(1);
  expect(await page.locator("[data-collapsing]").evaluate((el) => (el as HTMLElement).inert && el.getAttribute("aria-hidden"))).toBe("true");
  await endLeaving(page);
  await expect(page.locator("[data-collapsing]")).toHaveCount(0);
});

for (const [where, s, rows] of [
  ["Contacts", SURFACES[0], REQUESTS],
  ["the bell", SURFACES[1], '[data-testid="notifications-requests"]'],
] as const)
  test(`in ${where}, focus goes to the request now in the ignored one's place, as the row starts to collapse; after the last, to the heading`, async ({ page }) => {
    await s.open(page);
    const list = page.locator(rows).locator("li");
    const next = await rowName(list.nth(1));
    await holdLeaving(page);
    await list.first().locator('[data-testid$="-ignore"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-collapsing]")).toHaveCount(1);
    await expect.poll(() => focused(page)).toBe(next);
    // Not after the collapse: it is still there.
    await expect(page.locator("[data-collapsing]")).toHaveCount(1);
    await endLeaving(page);
    await expect(list).toHaveCount(1);
    await holdLeaving(page);
    await list.first().locator('[data-testid$="-ignore"]').focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page)).toBe("heading");
    await endLeaving(page);
  });

test("the last row: its group collapses as one; the page shrinks with it and never jumps", async ({ page }) => {
  await CONTACTS.open(page);
  // The first request goes; then the last, and the group with it.
  await CONTACTS.remove(page);
  await expect(page.locator(REQUESTS).locator("li")).toHaveCount(1);
  await settle(page);
  await watchLeaving(page);
  const after = await belowOf(page, page.locator(REQUESTS));
  await watchFrames(after);
  await page.locator(REQUESTS).locator("li").first().getByTestId("contact-row-ignore").tap();
  await expect.poll(async () => (await lefts(page)).length).toBe(1);
  await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
  const during = collapseFrames(await framesPastIt(page));
  if (during) {
    for (let i = 1; i < during.length; i++) expect(during[i].top).toBeLessThanOrEqual(during[i - 1].top + 0.5);
    expect(endJump(during, (f) => f.top)).toBeLessThanOrEqual(1.5);
  }
  await expect(page.locator(REQUESTS)).toHaveCount(0);
});

test("two removals in quick succession: each row collapses in its own place", async ({ page }) => {
  const links = SURFACES[2];
  await links.open(page);
  await watchLeaving(page);
  await holdLeaving(page);
  const list = page.getByTestId("saved-links-list");
  const titles = await list.locator(".saved-link-title").allTextContents();
  await list.locator("li").first().getByTestId("saved-link-remove").tap();
  await expect(page.locator("[data-collapsing]")).toHaveCount(1);
  // The second removal while the first still collapses.
  await list.locator("li:not([data-collapsing])").first().getByTestId("saved-link-remove").tap();
  await expect(page.locator("[data-collapsing]")).toHaveCount(2);
  expect(await list.locator(".saved-link-title").allTextContents()).toEqual(titles);
  expect(await list.locator("li").evaluateAll((els) => els.map((e) => e.hasAttribute("data-collapsing")))).toEqual([true, true, false]);
  await endLeaving(page);
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list.locator(".saved-link-title")).toHaveText(titles[2]);
});

/** The test id of what has focus (a sheet's panel is the element with its test id), else its tag. */
const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName ?? "none");

/** Presses `control` the way `input` says, with focus on it first (a WebKit tap alone does not focus a button). */
async function press(page: Page, control: Locator, input: "tap" | "Enter") {
  await control.focus();
  if (input === "tap") await control.tap();
  else await page.keyboard.press("Enter");
}

for (const input of ["tap", "Enter"] as const) {
  test(`a saved link removed by ${input}: once it is gone, focus is on the Links sheet, and stays`, async ({ page }) => {
    // The removed row lets go of focus as it starts to collapse (components/leavingRows.tsx); the sheet takes it.
    const links = SURFACES[2];
    await links.open(page);
    const list = page.getByTestId("saved-links-list").locator("li");
    const count = await list.count();
    await press(page, list.first().getByTestId("saved-link-remove"), input);
    await expect(list).toHaveCount(count - 1);
    await expect(page.locator("[data-collapsing]")).toHaveCount(0);
    await expect.poll(() => focusedId(page)).toBe("saved-links");
    await page.waitForTimeout(300);
    expect(await focusedId(page)).toBe("saved-links");
  });

  test(`a key removed by ${input}, its confirm sheet closing as the key's block collapses: focus is on the masternode's sheet, and stays`, async ({ page }) => {
    // The order the guard is for, made certain: the end of the re-read (governance, last) is held, so the confirm sheet
    // closes because its key left the data, after the block started to collapse, onto an opener that is inert.
    const keys = SURFACES[6];
    await keys.open(page);
    await press(page, page.getByTestId("mn-key-remove-owner"), input);
    await page.getByTestId("mn-remove-key-sheet").waitFor();
    await holdLeaving(page);
    await page.evaluate(() => {
      (window as unknown as { __release: () => void }).__release = window.__dwFixture!.hold("governance_info");
    });
    await press(page, page.getByTestId("mn-remove-key-confirm"), input);
    await expect(page.locator("[data-collapsing]")).toHaveCount(1);
    await expect(page.getByTestId("mn-remove-key-sheet")).toHaveCount(0);
    await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
    await endLeaving(page);
    await expect(page.locator("[data-collapsing]")).toHaveCount(0);
    await expect(page.getByTestId("mn-keys-added")).toHaveCount(0);
    await expect.poll(() => focusedId(page)).toBe("mn-detail-sheet");
    await page.waitForTimeout(300);
    expect(await focusedId(page)).toBe("mn-detail-sheet");
  });
}

for (const [width, height] of [
  [390, 886],
  [390, 840],
])
  test(`scrolled to the end of the page at ${width}×${height}, a collapse brings the page back with it and nothing moves down`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await CONTACTS.open(page);
    const scroller = page.locator(".app-pages main");
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
    await settle(page);
    const start = await scroller.evaluate((el) => el.scrollTop);
    test.skip(start < 1, "the page does not scroll at this size");
    await watchLeaving(page);
    await watchFrames(await belowOf(page, CONTACTS.row(page)));
    await CONTACTS.remove(page);
    await expect.poll(async () => (await lefts(page)).length).toBe(1);
    await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
    const during = collapseFrames(await framesPastIt(page), 1) ?? [];
    const trace = JSON.stringify(during.map((f) => [f.leaving, f.vtop, f.scroll]));
    for (let i = 1; i < during.length; i++) {
      // Within a pixel: the page scrolls by whole pixels while the rows' heights are fractional.
      expect(during[i].vtop, `frame ${i}: the row below never moves down on screen ${trace}`).toBeLessThanOrEqual(during[i - 1].vtop + 1);
      expect(during[i].scroll, `frame ${i}: the page only comes back ${trace}`).toBeLessThanOrEqual(during[i - 1].scroll + 0.5);
    }
    // It ends where the page now ends (or at its top, if it no longer scrolls), and never went past it.
    const end = await scroller.evaluate((el) => [el.scrollTop, el.scrollHeight - el.clientHeight]);
    expect(end[0]).toBeCloseTo(Math.max(0, Math.min(start, end[1])), 0);
    for (const f of during) expect(f.scroll, trace).toBeGreaterThanOrEqual(end[0] - 0.5);
  });

for (const [how, leave] of Object.entries({
  "the wallet locks": async (page: Page) => {
    await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
    await page.getByTestId("lock-screen").waitFor();
  },
  "the app is left": (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("pagehide"))),
  "a sheet opens": async (page: Page) => {
    await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="tab-money"]')!.click());
    await page.locator('.sheet-scrim > [data-testid="money-sheet"]').waitFor();
  },
}))
  test(`a row collapsing as ${how} goes at once`, async ({ page }) => {
    await CONTACTS.open(page);
    await holdLeaving(page);
    await CONTACTS.remove(page);
    await expect(page.locator("[data-collapsing]")).toHaveCount(1);
    await leave(page);
    expect(await page.evaluate(() => document.querySelectorAll("[data-collapsing], [data-closing]").length)).toBe(0);
  });

test("with reduced motion a removed row goes in one frame, as before", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await CONTACTS.open(page);
  await watchLeaving(page);
  await CONTACTS.remove(page);
  await expect(page.locator(REQUESTS).locator("li")).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(await lefts(page)).toEqual([]);
});

/** The commands since the `from`-th that the tapped controls would run to move money (or to ask for the grant
 * that does): a background read is not one. */
const MONEY = ["mn_resend_operation", "token_transfer", "token_remove", "grant_request", "payment_authentication"];
const moneyCalls = (page: Page, from: number) => page.evaluate(({ from, money }) => window.__dwFixture!.calls.slice(from).filter((c) => money.includes(c)), { from, money: MONEY });

/** Records, from now, whether each click lands inside a collapsing row. */
const watchClicks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __clicks: boolean[] };
    w.__clicks = [];
    document.addEventListener("click", (e) => w.__clicks.push(!!(e.target as Element | null)?.closest?.("[data-collapsing]")), { capture: true });
  });
const clicks = (page: Page) => page.evaluate(() => (window as unknown as { __clicks: boolean[] }).__clicks);

/** Taps the middle of `target` (a selector), after checking that point is inside the collapsing row and on screen. */
async function tapInRow(page: Page, target: string) {
  const at = await page.evaluate((target) => {
    const el = document.querySelector(target)!;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const b = el.getBoundingClientRect();
    const row = document.querySelector("[data-collapsing]")!.getBoundingClientRect();
    const x = b.left + b.width / 2;
    const y = b.top + Math.min(b.height / 2, 20);
    return { x, y, inRow: x >= row.left && x <= row.right && y >= row.top && y <= row.bottom, onScreen: y > 0 && y < innerHeight && x > 0 && x < innerWidth };
  }, target);
  expect(at, "the tap point is in the collapsing row, on screen").toMatchObject({ inRow: true, onScreen: true });
  await page.touchscreen.tap(at.x, at.y);
}

test("a token's row collapsing takes no tap: nothing opens", async ({ page }) => {
  const tokens = SURFACES[4];
  await tokens.open(page);
  await holdLeaving(page);
  await tokens.remove(page);
  await expect(page.locator("[data-collapsing]")).toHaveCount(1);
  await expect(page.getByTestId("token-remove")).toHaveCount(0);
  const calls = await page.evaluate(() => window.__dwFixture!.calls.length);
  await watchClicks(page);
  await tapInRow(page, "[data-collapsing]");
  await page.waitForTimeout(300);
  // The tap never reaches the row (an open sheet would not show it: the removed token is no longer listed).
  expect(await clicks(page), "clicks that landed in the collapsing row").not.toContain(true);
  await expect(page.getByTestId("token-remove")).toHaveCount(0);
  expect(await moneyCalls(page, calls)).toEqual([]);
  await endLeaving(page);
});

test("an operation's row collapsing takes no tap on its Send again: nothing is sent, no sheet opens", async ({ page }) => {
  const ops = SURFACES[7];
  await ops.open(page);
  const resend = page.getByTestId("mn-group-in-progress").locator('[data-testid^="mn-op-resend-"]').first();
  test.skip((await resend.count()) === 0, "no operation offers Send again here");
  const id = (await resend.getAttribute("data-testid"))!.replace("mn-op-resend-", "");
  // Found again once its row collapses (test ids are taken off it then).
  await resend.evaluate((el) => el.setAttribute("data-probe-resend", ""));
  await holdLeaving(page);
  await page.getByTestId(`mn-op-more-${id}`).tap();
  await page.getByTestId(`mn-op-more-${id}-discard`).tap();
  await page.getByTestId("mn-op-discard-confirm").tap();
  await expect(page.locator("[data-collapsing]")).toHaveCount(1);
  await expect(page.getByTestId("mn-op-discard-confirm")).toHaveCount(0);
  await expect(page.locator("[data-collapsing] [data-probe-resend]")).toHaveCount(1);
  const calls = await page.evaluate(() => window.__dwFixture!.calls.length);
  await watchClicks(page);
  await tapInRow(page, "[data-collapsing] [data-probe-resend]");
  await page.waitForTimeout(300);
  expect(await clicks(page), "clicks that landed in the collapsing row").not.toContain(true);
  await expect(page.getByTestId("mn-op-resend-sheet")).toHaveCount(0);
  expect(await moneyCalls(page, calls)).toEqual([]);
  await endLeaving(page);
});

/** Another device sets `contact`'s relation, and the engine says contacts changed. */
const elsewhere = (page: Page, contact: string, relation: "ignored" | "pendingIncoming") =>
  page.evaluate(
    ({ contact, relation }) => {
      const f = window.__dwFixture!;
      f.world.dashpay.contacts.find((x) => x.summary.contact === contact)!.summary.relation = relation;
      const status = f.world.dashpay.status as { main: string };
      f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "contacts", identity: status.main } });
    },
    { contact, relation },
  );
const contactOf = (row: Locator) => row.locator("[data-contact]").first().getAttribute("data-contact").then((c) => c!);

test("a request ignored as the last of its group, back and then ignored elsewhere, goes in one frame: the mark was used up", async ({ page }) => {
  await CONTACTS.open(page);
  const list = page.locator(REQUESTS).locator("li");
  const last = await contactOf(list.nth(1));
  await CONTACTS.remove(page);
  await expect(list).toHaveCount(1);
  await settle(page);
  // The last one: the group collapses as one.
  await list.first().getByTestId("contact-row-ignore").tap();
  await expect(page.locator(REQUESTS)).toHaveCount(0);
  await elsewhere(page, last, "pendingIncoming");
  await expect(list).toHaveCount(1);
  await settle(page);
  await watchLeaving(page);
  await elsewhere(page, last, "ignored");
  await expect(page.locator(REQUESTS)).toHaveCount(0);
  expect(await lefts(page)).toEqual([]);
});

for (const button of ["accept", "ignore"] as const)
  test(`a request back while it collapses is drawn anew: every test id, not inert, not marked, and its ${button} works`, async ({ page }) => {
    await CONTACTS.open(page);
    const list = page.locator(REQUESTS).locator("li");
    const contact = await contactOf(list.first());
    const ids = () => list.evaluateAll((els) => els.map((el) => [...el.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid")).join(" ")));
    const before = await ids();
    await holdLeaving(page);
    await CONTACTS.remove(page);
    await expect(page.locator("[data-collapsing]")).toHaveCount(1);
    await elsewhere(page, contact, "pendingIncoming");
    await expect(page.locator("[data-collapsing]")).toHaveCount(0);
    await endLeaving(page);
    await expect(list).toHaveCount(2);
    expect(await ids()).toEqual(before);
    expect(await list.first().evaluate((el) => [(el as HTMLElement).inert, el.getAttribute("aria-hidden"), el.closest("[inert]") !== null])).toEqual([false, null, false]);
    // Not marked: should it leave now by another device, it goes in one frame.
    await watchLeaving(page);
    await elsewhere(page, contact, "ignored");
    await expect(list).toHaveCount(1);
    expect(await lefts(page)).toEqual([]);
    await elsewhere(page, contact, "pendingIncoming");
    await expect(list).toHaveCount(2);
    await settle(page);
    const calls = await page.evaluate(() => window.__dwFixture!.calls.length);
    const press = list.first().getByTestId(`contact-row-${button}`);
    if (button === "accept") await authorize(page, press);
    else await press.tap();
    const command = button === "accept" ? "dashpay_accept_request" : "dashpay_ignore_contact";
    await expect.poll(() => page.evaluate((n) => window.__dwFixture!.calls.slice(n), calls)).toContain(command);
  });

test("Accept keeps its own moment: nothing of the removed rows' collapse runs on the accepted row", async ({ page }) => {
  await CONTACTS.open(page);
  await page.evaluate(() => {
    const w = window as unknown as { __accepted: string[][] };
    w.__accepted = [];
    const look = () => {
      for (const el of document.querySelectorAll("[data-leaving]")) {
        const cs = getComputedStyle(el);
        w.__accepted.push([...el.getAnimations().map((a) => (a as CSSAnimation).animationName ?? "own"), `pointer-events ${cs.pointerEvents}`, `min-height ${cs.minHeight}`]);
      }
      if (w.__accepted.length < 40) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await authorize(page, page.locator(REQUESTS).locator("li").first().getByTestId("contact-row-accept"));
  await expect.poll(() => page.evaluate(() => (window as unknown as { __accepted: string[][] }).__accepted.length), { timeout: 10_000 }).toBeGreaterThan(0);
  const seen = await page.evaluate(() => (window as unknown as { __accepted: string[][] }).__accepted);
  for (const f of seen) {
    expect(f).not.toContain("compact-row-leave");
    expect(f).not.toContain("pointer-events none");
  }
});

test("a masternode group beside Needs attention collapses with In progress drawn once, and nothing jumps at its end", async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await openPhone(page, "mn-ops", "light", "&network=testnet");
  await fromMore(page, "masternodes");
  const tracked = page.locator('[data-testid="mn-group-tracked"] [data-testid^="mn-row-"]');
  await tracked.waitFor();
  const keep = await page.evaluate(() => [...document.querySelectorAll('[data-testid="mn-group-attention"] [data-testid^="mn-row-"], [data-testid="mn-group-tracked"] [data-testid^="mn-row-"]')].map((e) => e.getAttribute("data-testid")!.replace("mn-row-", "")));
  // Only Needs attention and one other group.
  await page.evaluate((keep) => {
    const f = window.__dwFixture!;
    f.world.masternodes.rows = f.world.masternodes.rows.filter((r) => keep.includes(r.proTxHash));
    f.emit({ kind: "masternodes", network: f.world.launch.network.dirName });
  }, keep);
  await expect(page.locator('[data-testid="mn-group-mine"]')).toHaveCount(0);
  await expect(page.locator('.contacts-list > section[data-testid^="mn-group-"]')).toHaveCount(3);
  await navDone(page);
  await settle(page);
  await watchLeaving(page);
  await watchFrames(page.getByTestId("mn-group-attention"), '[data-testid="mn-group-in-progress"]');
  const hash = (await tracked.getAttribute("data-testid"))!.replace("mn-row-", "");
  await tracked.tap();
  await page.getByTestId("mn-more").tap();
  await page.getByTestId("mn-more-untrack").tap();
  await page.getByTestId("mn-untrack-submit").tap();
  await expect.poll(async () => (await lefts(page)).length).toBe(1);
  await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
  const shot = await framesPastIt(page);
  expect(Math.max(...shot.map((f) => f.count)), "In progress drawn once").toBe(1);
  expect(shot.at(-1)!.count).toBe(1);
  // In every frame, before the collapse, through it and after, In progress stands right after Needs attention.
  expect([...new Set(shot.map((f) => f.after))], "where In progress stands").toEqual(["mn-group-attention"]);
  const during = collapseFrames(shot);
  if (during) {
    // The page at its end comes back with the collapse: what stands above it moves down with it, and no more.
    for (let i = 1; i < during.length; i++) expect(during[i].vtop, `frame ${i}`).toBeGreaterThanOrEqual(during[i - 1].vtop - 1);
    expect(endJump(during, (f) => -f.vtop), `no jump as the group goes ${JSON.stringify(during.map((f) => [f.leaving, f.share, f.vtop, f.scroll, f.count]))}`).toBeLessThanOrEqual(1.5);
  }
  await expect(page.getByTestId(`mn-row-${hash}`)).toHaveCount(0);
});

test("an address book entry another device deleted first: Delete says so, and the row goes in one frame", async ({ page }) => {
  const book = SURFACES[3];
  await book.open(page);
  const rows = page.getByTestId("address-book-table").locator("li");
  const count = await rows.count();
  await rows.first().locator(".data-list-main").tap();
  const del = page.getByTestId("address-book-table-detail").locator('[data-testid^="address-book-delete-"]');
  const address = (await del.getAttribute("data-testid"))!.replace("address-book-delete-", "");
  await page.evaluate((address) => {
    const f = window.__dwFixture!;
    const id = f.world.wallets[0].summary.walletId;
    f.world.tools.addressBook[id] = f.world.tools.addressBook[id].filter((e) => e.address !== address);
  }, address);
  await watchLeaving(page);
  await del.tap();
  await expect(page.getByTestId("address-book-problem")).toBeVisible();
  await expect(rows).toHaveCount(count - 1);
  await page.waitForTimeout(400);
  expect(await lefts(page)).toEqual([]);
});

test("in a window a removed row goes as before, in one frame", async ({ page }) => {
  await CONTACTS.open(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact");
  await watchLeaving(page);
  await page.locator(REQUESTS).locator("li").first().getByTestId("contact-row-ignore").click();
  await expect(page.locator(REQUESTS).locator("li")).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(await lefts(page)).toEqual([]);
});
