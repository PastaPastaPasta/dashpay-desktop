import { expect, test, type Locator, type Page } from "./base";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { CLUB } from "../../src/fixture/masternodes";
import { TOKEN } from "../../src/fixture/tokens";
import { fromMore, openPhone, settle, tab } from "./phone";

// On a phone a row the user removed collapses out of its list (components/leavingRows.tsx): it fades as its
// height goes to nothing over 200 ms, the rows below moving up with it; inert, out of the tab order and hidden
// from assistive tech from its first closing frame. A row that leaves for any other reason goes in one frame.

/** The tab's page-change mark gone: what closes while it is set goes at once (one motion a navigation). */
const navDone = (page: Page) => expect(page.locator("html")).not.toHaveAttribute("data-nav");

interface Left {
  what: string;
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
      for (const el of document.querySelectorAll("[data-leaving]"))
        if (!seen.has(el)) {
          const entry = {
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
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-leaving"] });
  });
}
const lefts = (page: Page) => page.evaluate(() => (window as unknown as { __left: Left[] }).__left);

/** Every painted frame from now (read after layout, before paint): the leaving row's height (or null), and the
 * box of the element that stood under the removed row. */
function watchFrames(below: Locator) {
  return below.evaluate((el) => {
    const w = window as unknown as { __frames: { leaving: number | null; top: number; left: number; right: number; scroll: number }[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        ro.unobserve(e.target);
        e.target.remove();
      }
      const leaving = document.querySelector("[data-leaving]");
      const r = el.getBoundingClientRect();
      // Against what holds it: a sheet fitted to its rows shrinks from its top edge.
      const from = el.parentElement!.getBoundingClientRect().top;
      w.__frames.push({ leaving: leaving ? leaving.getBoundingClientRect().height : null, top: r.top - from, left: r.left, right: r.right, scroll: document.scrollingElement!.scrollTop });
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
  });
}
const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: { leaving: number | null; top: number; left: number; right: number; scroll: number }[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });

/** Puts off the end of whatever leaves: its collapse paused, its own timer never set. */
function holdLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __restore: () => void; __hold: MutationObserver };
    const timeout = window.setTimeout;
    window.setTimeout = ((f: TimerHandler, ms?: number, ...rest: unknown[]) => (ms === 300 ? 0 : timeout(f, ms, ...rest))) as typeof setTimeout;
    w.__restore = () => void (window.setTimeout = timeout);
    w.__hold = new MutationObserver(() => {
      for (const el of document.querySelectorAll("[data-leaving]")) for (const a of el.getAnimations()) a.pause();
    });
    w.__hold.observe(document.body, { childList: true, subtree: true, attributes: true });
  });
}
function endLeaving(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __restore: () => void; __hold: MutationObserver };
    w.__hold.disconnect();
    w.__restore();
    for (const el of document.querySelectorAll("[data-leaving]")) for (const a of el.getAnimations()) a.finish();
  });
}

interface Surface {
  name: string;
  open: (page: Page, extra?: string) => Promise<void>;
  /** The element that leaves. */
  row: (page: Page) => Locator;
  remove: (page: Page) => Promise<void>;
}

/** What stands under `row`: its next sibling, or its list's, the nearest one there is. */
async function belowOf(page: Page, row: Locator): Promise<Locator> {
  await page.evaluate(() => document.querySelectorAll("[data-probe-below]").forEach((e) => e.removeAttribute("data-probe-below")));
  await row.evaluate((el) => {
    let at: Element | null = el;
    while (at && !at.nextElementSibling) at = at.parentElement;
    at?.nextElementSibling?.setAttribute("data-probe-below", "");
  });
  return page.locator("[data-probe-below]");
}

const SURFACES: Surface[] = [
  {
    name: "Contacts, an ignored request",
    open: async (page, extra = "") => {
      await openPhone(page, "dashpay-registered", "light", extra);
      await tab(page, "contacts");
      await page.getByTestId("contacts-group-requests").waitFor();
      await navDone(page);
      await settle(page);
    },
    row: (page) => page.getByTestId("contacts-group-requests").locator("li").first(),
    remove: (page) => page.getByTestId("contacts-group-requests").locator("li").first().getByTestId("contact-row-ignore").tap(),
  },
  {
    name: "Notifications, an ignored request",
    open: async (page, extra = "") => {
      await openPhone(page, "dashpay-registered", "light", extra);
      await page.getByTestId("compact-bell").tap();
      await page.getByTestId("notifications-requests").waitFor();
      await navDone(page);
      await settle(page);
    },
    row: (page) => page.getByTestId("notifications-requests").locator("li").first(),
    remove: (page) => page.getByTestId("notifications-requests").locator("li").first().getByTestId("bell-ignore").tap(),
  },
  {
    name: "Saved links, a removed link",
    open: async (page, extra = "") => {
      await openPhone(page, "saved-links", "light", extra);
      await page.getByTestId("saved-links-list").waitFor();
      await settle(page);
    },
    row: (page) => page.getByTestId("saved-links-list").locator("li").first(),
    remove: (page) => page.getByTestId("saved-links-list").locator("li").first().getByTestId("saved-link-remove").tap(),
  },
  {
    name: "Address book, a deleted entry",
    open: async (page, extra = "") => {
      await openPhone(page, "funded", "light", extra);
      await fromMore(page, "tools-addressBook");
      await page.getByTestId("address-book-table").waitFor();
      await navDone(page);
      await settle(page);
    },
    row: (page) => page.getByTestId("address-book-table").locator("li").first(),
    remove: async (page) => {
      await page.getByTestId("address-book-table").locator("li").first().locator(".data-list-main").tap();
      const detail = page.getByTestId("address-book-table-detail");
      await detail.waitFor();
      await detail.locator('[data-testid^="address-book-delete-"]').tap();
    },
  },
  {
    name: "Tokens, a removed token",
    open: async (page, extra = "") => {
      await openPhone(page, "dashpay-tokens-unreadable", "light", extra);
      await fromMore(page, "profile");
      await page.getByTestId("profile-tokens-row").tap();
      await page.getByTestId("profile-tokens-row-sheet").getByTestId("tokens-list").waitFor();
      await settle(page);
    },
    // A token the user added (only those can be removed).
    row: (page) => page.locator(`[data-testid=tokens-row][data-token="${TOKEN.gone}"]`).locator(".."),
    remove: async (page) => {
      await page.locator(`[data-testid=tokens-row][data-token="${TOKEN.gone}"]`).tap();
      await page.getByTestId("token-remove").tap();
    },
  },
  {
    name: "My masternodes, an untracked masternode",
    open: async (page, extra = "") => {
      await openPhone(page, "mn-list", "light", extra);
      await fromMore(page, "masternodes");
      await page.getByTestId(`mn-row-${CLUB}`).waitFor();
      await navDone(page);
      await settle(page);
    },
    row: (page) => page.getByTestId(`mn-row-${CLUB}`).locator(".."),
    remove: async (page) => {
      await page.getByTestId(`mn-row-${CLUB}`).tap();
      await page.getByTestId("mn-more").tap();
      await page.getByTestId("mn-more-untrack").tap();
      await page.getByTestId("mn-untrack-submit").tap();
    },
  },
  {
    name: "A masternode's added keys, a removed key",
    open: async (page, extra = "") => {
      await openPhone(page, "mn-list", "light", extra);
      await fromMore(page, "masternodes");
      await page.getByTestId(`mn-row-${CLUB}`).tap();
      await page.getByTestId("mn-keys-added").waitFor();
      await settle(page);
    },
    // Its only key: the block, its title too, collapses.
    row: (page) => page.getByTestId("mn-keys-added"),
    remove: async (page) => {
      await page.getByTestId("mn-key-remove-owner").tap();
      await page.getByTestId("mn-remove-key-confirm").tap();
    },
  },
  {
    name: "In progress, a discarded operation",
    open: async (page, extra = "") => {
      await page.clock.setFixedTime(FIXTURE_NOW);
      await openPhone(page, "mn-ops", "light", `&network=mainnet${extra}`);
      await fromMore(page, "masternodes");
      await page.getByTestId("mn-group-in-progress").waitFor();
      await navDone(page);
      await settle(page);
    },
    row: (page) => page.getByTestId("mn-group-in-progress").locator("li.mg-op").first(),
    remove: async (page) => {
      const id = (await page.getByTestId("mn-group-in-progress").locator("li.mg-op").first().getAttribute("data-testid"))!.replace("mn-op-", "");
      await page.getByTestId(`mn-op-more-${id}`).tap();
      await page.getByTestId(`mn-op-more-${id}-discard`).tap();
      await page.getByTestId("mn-op-discard-confirm").tap();
    },
  },
  {
    name: "Home, the Join DashPay row put away",
    open: async (page, extra = "") => {
      await openPhone(page, "funded", "light", extra);
      await page.getByTestId("home-join-row").waitFor();
      await settle(page);
    },
    row: (page) => page.getByTestId("home-join-row"),
    remove: (page) => page.getByTestId("home-join-dismiss").tap(),
  },
];

/** Removes `s`'s row and checks how it went: one leaving, in its first frame inert and hidden from assistive
 * tech, nothing in it found by test id, collapsing; the element under it moving up with the collapse, and still
 * in the frame after the row is gone (no second jump); nothing moved sideways. */
async function removeAndWatch(page: Page, s: Surface) {
  const below = await belowOf(page, s.row(page));
  const before = await below.evaluate((el) => el.getBoundingClientRect().top);
  await watchLeaving(page);
  await watchFrames(below);
  await s.remove(page);
  await expect.poll(async () => (await lefts(page)).length, { message: "the row leaves by collapsing" }).toBe(1);
  await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shot = await frames(page);
  const [left] = await lefts(page);
  expect(left).toMatchObject({ inert: true, hidden: true, testIds: 0 });
  expect(left.animations).toContain("compact-row-leave");
  expect(left.gone! - left.at).toBeLessThan(600);
  // The frames the row was drawn leaving, and the first one after.
  const first = shot.findIndex((f) => f.leaving !== null);
  const last = shot.findLastIndex((f) => f.leaving !== null);
  expect(first).toBeGreaterThanOrEqual(0);
  const during = shot.slice(first, last + 2);
  for (let i = 1; i < during.length; i++) expect(during[i].top, `frame ${i}: the rows below only move up`).toBeLessThanOrEqual(during[i - 1].top + 0.5);
  // The last frame with the row and the first without it: no jump at the end.
  expect(Math.abs(during.at(-1)!.top - during.at(-2)!.top), `no second jump as the row goes: ${left.what} ${JSON.stringify(during.map((f) => [f.leaving, f.top]))}`).toBeLessThanOrEqual(1.5);
  // It moved, over several frames, as far as the row took.
  expect(before - during.at(-1)!.top).toBeGreaterThan(8);
  expect(during.filter((f) => f.top < during[0].top - 0.5 && f.top > during.at(-1)!.top + 0.5).length, "frames in between").toBeGreaterThanOrEqual(1);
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
  await expect(list.locator("li:not([data-leaving])")).toHaveCount(1);
  const left = await lefts(page);
  expect(left.map((l) => l.what), "only the removed link collapses").toHaveLength(1);
  expect(left[0].what).toContain(titles[0]);
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list.locator(".saved-link-title")).toHaveText([titles[2]]);
});

test("a closing row is out of every count and every role query, and focus goes where it went before, at once", async ({ page }) => {
  await CONTACTS.open(page);
  await holdLeaving(page);
  const row = page.locator(REQUESTS).locator("li").first();
  await row.getByTestId("contact-row-ignore").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-leaving]")).toHaveCount(1);
  await expect(page.locator(REQUESTS).getByTestId("contact-row")).toHaveCount(1);
  await expect(page.locator(REQUESTS).getByRole("button", { name: /^Ignore/ })).toHaveCount(1);
  // Nothing in it can hold focus, and focus is not left in it.
  expect(await page.evaluate(() => !!document.activeElement?.closest("[data-leaving]"))).toBe(false);
  expect(await page.locator("[data-leaving]").evaluate((el) => (el as HTMLElement).inert && el.getAttribute("aria-hidden"))).toBe("true");
  await endLeaving(page);
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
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
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shot = await frames(page);
  const first = shot.findIndex((f) => f.leaving !== null);
  const last = shot.findLastIndex((f) => f.leaving !== null);
  const during = shot.slice(first, last + 2);
  for (let i = 1; i < during.length; i++) expect(during[i].top).toBeLessThanOrEqual(during[i - 1].top + 0.5);
  expect(Math.abs(during.at(-1)!.top - during.at(-2)!.top)).toBeLessThanOrEqual(1.5);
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
  await expect(page.locator("[data-leaving]")).toHaveCount(1);
  // The second removal while the first still collapses.
  await list.locator("li:not([data-leaving])").first().getByTestId("saved-link-remove").tap();
  await expect(page.locator("[data-leaving]")).toHaveCount(2);
  expect(await list.locator(".saved-link-title").allTextContents()).toEqual(titles);
  expect(await list.locator("li").evaluateAll((els) => els.map((e) => e.hasAttribute("data-leaving")))).toEqual([true, true, false]);
  await endLeaving(page);
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list.locator(".saved-link-title")).toHaveText(titles[2]);
});

test("scrolled to the end of the page, a collapse above brings the page down with it, with no jump at the end", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await CONTACTS.open(page);
  await page.evaluate(() => document.scrollingElement!.scrollTo(0, document.scrollingElement!.scrollHeight));
  const max = await page.evaluate(() => document.scrollingElement!.scrollTop);
  test.skip(max < 40, "the page does not scroll at this size");
  await CONTACTS.row(page).scrollIntoViewIfNeeded();
  await page.evaluate(() => document.scrollingElement!.scrollTo(0, document.scrollingElement!.scrollHeight));
  await settle(page);
  await watchLeaving(page);
  await watchFrames(page.getByTestId("tab-contacts"));
  await CONTACTS.remove(page).catch(() => undefined);
  await expect.poll(async () => (await lefts(page)).length).toBe(1);
  await expect.poll(async () => (await lefts(page))[0].gone !== null).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shot = await frames(page);
  const first = shot.findIndex((f) => f.leaving !== null);
  const last = shot.findLastIndex((f) => f.leaving !== null);
  const during = shot.slice(first, last + 2);
  for (let i = 1; i < during.length; i++) expect(during[i].scroll).toBeLessThanOrEqual(during[i - 1].scroll + 0.5);
  expect(Math.abs(during.at(-1)!.scroll - during.at(-2)!.scroll), "no jump as the row goes").toBeLessThanOrEqual(1.5);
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
    await expect(page.locator("[data-leaving]")).toHaveCount(1);
    await leave(page);
    expect(await page.evaluate(() => document.querySelectorAll("[data-leaving], [data-closing]").length)).toBe(0);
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

test("a token's row collapsing takes no tap: nothing opens", async ({ page }) => {
  const tokens = SURFACES[4];
  await tokens.open(page);
  await holdLeaving(page);
  const row = tokens.row(page);
  const box = (await row.boundingBox())!;
  await tokens.remove(page);
  await expect(page.locator("[data-leaving]")).toHaveCount(1);
  await expect(page.getByTestId("token-remove")).toHaveCount(0);
  const calls = await page.evaluate(() => window.__dwFixture!.calls.length);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + Math.min(box.height / 2, 20));
  await page.waitForTimeout(300);
  await expect(page.getByTestId("token-remove")).toHaveCount(0);
  expect(await page.evaluate(() => window.__dwFixture!.calls.length)).toBe(calls);
  await endLeaving(page);
});

test("an operation's row collapsing takes no tap on its Send again: nothing is sent, no sheet opens", async ({ page }) => {
  const ops = SURFACES[7];
  await ops.open(page);
  const resend = page.getByTestId("mn-group-in-progress").locator('[data-testid^="mn-op-resend-"]').first();
  test.skip((await resend.count()) === 0, "no operation offers Send again here");
  const id = (await resend.getAttribute("data-testid"))!.replace("mn-op-resend-", "");
  const box = (await resend.boundingBox())!;
  await holdLeaving(page);
  await page.getByTestId(`mn-op-more-${id}`).tap();
  await page.getByTestId(`mn-op-more-${id}-discard`).tap();
  await page.getByTestId("mn-op-discard-confirm").tap();
  await expect(page.locator("[data-leaving]")).toHaveCount(1);
  const calls = await page.evaluate(() => window.__dwFixture!.calls.length);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  await expect(page.getByTestId("mn-op-resend-sheet")).toHaveCount(0);
  expect(await page.evaluate(() => window.__dwFixture!.calls.length)).toBe(calls);
  await endLeaving(page);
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
