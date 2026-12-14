import { expect, test, type Locator, type Page } from "@playwright/test";
import { armed } from "../helpers";
import { expectOnePad } from "./geometry";
import { expectReachable, fromMore, openPhone, settle, tab, tapPin } from "./phone";
import { expectWhole } from "./reach";
import { targetMisses, targetSize } from "./sheetGeometry";
import { BELL_ROW, CONTACT_ROW, expectRowsCentred, rowCentres } from "./rowGeometry";
import { expectGroupedRows, groupedRows } from "./listGeometry";

const os = (name: string) => (name === "android-chromium" ? "android" : "ios");

test.describe("DashPay design audit", () => {
  test("C-07 the one picked in Add a contact shows as a sheet whose action is in reach, and closing it keeps the list", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("contacts-add").tap();
    await page.getByTestId("add-contact-search").fill("ma");
    const hits = page.getByTestId("add-contact-hit");
    await hits.first().tap();
    const sheet = page.getByTestId("add-contact-candidate-sheet");
    await expect(sheet.locator(".sheet-title")).toHaveText("Mallory");
    await expectReachable(page, sheet.getByTestId("add-contact-send"));
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(hits).toHaveCount(5);
    await hits.nth(1).tap();
    await expect(sheet.locator(".sheet-title")).toHaveText("Marta");
  });

  test("C-10 the Contacts header's add button sits on the title's centre line and is a finger wide", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await tab(page, "contacts");
    const add = page.getByTestId("contacts-add");
    await expect(add).toHaveAccessibleName("Add contact");
    await expectReachable(page, add);
    const [title, button] = await Promise.all([page.locator(".page-contacts .top-intro-title").boundingBox(), add.boundingBox()]);
    expect(Math.abs(title!.y + title!.height / 2 - (button!.y + button!.height / 2)), "centre lines").toBeLessThanOrEqual(1);
    expect(Math.round(button!.width)).toBe(Math.round(button!.height));
  });

  test("C-13 a contact who can't be paid: the list stays quiet, the page says so in one line over a disabled Pay", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await page.evaluate(() => {
      for (const c of window.__dwFixture!.world.dashpay!.contacts) if (c.summary.username === "dave") c.paymentLock = null;
    });
    await tab(page, "contacts");
    const row = page.getByTestId("contact-row").filter({ hasText: "dave" });
    await expect(row.getByTestId("contact-chip-unavailable")).toBeHidden();
    await row.tap();
    const note = page.getByTestId("contact-pane-note");
    await expect(note).toHaveText("Can't pay @dave right now.");
    const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBe(1);
    await expect(page.getByTestId("contact-pay")).toBeDisabled();
  });

  test("C-14 C-16 Join's name step: two titles, and one status line in one place for every answer", async ({ page }, info) => {
    await openPhone(page, "dashpay-no-identity", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("join-create").tap();
    const field = page.getByTestId("registration-name-field");
    await field.waitFor();
    const eyebrow = await page.getByTestId("registration-step").boundingBox();
    expect(eyebrow!.width * eyebrow!.height, "the step's number is not shown").toBeLessThanOrEqual(1);
    const status = async (name: string, text: string) => {
      await field.fill(name);
      const line = page.locator('[data-testid="registration-rules"] li, [data-testid="registration-availability"]').filter({ hasText: text });
      await expect(line).toBeVisible();
      return line.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const dot = getComputedStyle(el, "::before");
        return { top: Math.round(r.top), left: Math.round(r.left), size: getComputedStyle(el).fontSize, dot: dot.width, radius: getComputedStyle(el).borderRadius, fill: getComputedStyle(el).backgroundColor };
      });
    };
    const free = await status("satoshi42", "Username available");
    const taken = await status("bob", "Username taken");
    const invalid = await status("a_", "At least 3 characters");
    for (const other of [taken, invalid]) {
      expect(Math.abs(other.top - free.top), "same line").toBeLessThanOrEqual(1);
      expect(other.left).toBe(free.left);
      expect(other.size).toBe(free.size);
      expect(other.dot).toBe(free.dot);
    }
    for (const look of [free, taken]) expect(look.fill, "no pill").toBe("rgba(0, 0, 0, 0)");
  });

  test("C-15 Join's fee screen: Details and Pay with share one text edge, one chevron edge, one row height and a group's step", async ({ page }, info) => {
    await openPhone(page, "dashpay-no-identity", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("join-create").tap();
    await page.getByTestId("registration-name-field").fill("satoshi42");
    await page.getByText("Username available").waitFor();
    await page.getByTestId("registration-next").tap();
    const decline = page.getByTestId("instant-offer-decline");
    await expect(decline.or(page.getByTestId("registration-fee")).first()).toBeVisible();
    if (await decline.isVisible()) await decline.tap();
    await page.getByTestId("registration-source").waitFor();
    await settle(page);
    const row = (testId: string) =>
      page.getByTestId(testId).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const title = (el.querySelector(".ph-item-title, .fold-row-title") ?? el).getBoundingClientRect();
        const chevron = el.querySelector(".ph-item-chevron, svg:last-child")!.getBoundingClientRect();
        const card = el.closest(".registration-offer, .ph-group")!.getBoundingClientRect();
        return { text: Math.round(title.left), chevron: Math.round(chevron.right), height: r.height, cardTop: card.top, cardBottom: card.bottom };
      });
    const details = await row("registration-cost-details");
    const payWith = await row("registration-source");
    expect(payWith.text).toBe(details.text);
    expect(payWith.chevron).toBe(details.chevron);
    for (const r of [details, payWith]) expect(r.height).toBeGreaterThanOrEqual(52);
    expect(Math.round(payWith.cardTop - details.cardBottom), "a group's step").toBe(24);
  });

  test("C-17 a stopped registration says it in two short lines and lets its buttons do the rest", async ({ page }, info) => {
    await openPhone(page, "dashpay-registration-stopped", "light", "", os(info.project.name));
    await tab(page, "contacts");
    const lines = page.getByTestId("registration-lines").locator("p");
    await expect(lines).toHaveText(["The network did not confirm the payment in time.", "Your funds are safe."]);
    await expect(page.getByTestId("registration-repair")).toBeVisible();
  });

  test("C-59 Join's About DashPay and Advanced are two rows of one plain group", async ({ page }, info) => {
    await openPhone(page, "dashpay-no-identity", "dark", "", os(info.project.name));
    await tab(page, "contacts");
    const links = page.locator(".page-joinDashPay .join-links");
    await links.scrollIntoViewIfNeeded();
    await settle(page);
    const rows = await groupedRows(links);
    expect(rows.map((r) => r.id)).toEqual(["join-faq", "join-advanced"]);
    expectGroupedRows(rows);
    const fills = await links.locator(".ph-item").evaluateAll((list) => list.map((e) => getComputedStyle(e).backgroundColor));
    for (const f of fills) expect(f, "no band of its own").toBe("rgba(0, 0, 0, 0)");
    const advanced = page.getByTestId("join-advanced");
    await advanced.evaluate((el) => {
      let e: HTMLElement | null = el.parentElement;
      while (e && !(e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))) e = e.parentElement;
      const box = e ?? (document.scrollingElement as HTMLElement);
      box.scrollTop = box.scrollHeight;
    });
    await expectReachable(page, advanced);
  });

  for (const size of [
    { name: "SE", w: 375, h: 667, safe: "&safeTop=20", ios: true },
    { name: "390×844", w: 390, h: 844, safe: "&safeTop=47&safeBottom=34", ios: true },
    { name: "360×740", w: 360, h: 740, safe: "&safeTop=24&safeBottom=16", ios: false },
  ])
    test(`D-30 Join's rows, About DashPay and Advanced sit above the pinned actions on first view, ${size.name}`, async ({ page }, info) => {
      test.skip((os(info.project.name) === "ios") !== size.ios, "its own phone");
      await page.setViewportSize({ width: size.w, height: size.h });
      await openPhone(page, "dashpay-no-identity", "light", size.safe, os(info.project.name));
      await tab(page, "contacts");
      await page.getByTestId("join-create").waitFor();
      await settle(page);
      const [advanced, bar] = await Promise.all([page.getByTestId("join-advanced").boundingBox(), page.locator(".join-actions").boundingBox()]);
      expect(advanced!.y + advanced!.height, "Advanced's bottom against the bar's top").toBeLessThanOrEqual(bar!.y);
    });

  test("C-60 an invitation Home's card offers opens no Links you opened sheet over it", async ({ page }, info) => {
    await openPhone(page, "invitation-valid", "light", "", os(info.project.name));
    await expect(page.getByTestId("home-invitation-card")).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("saved-links")).toHaveCount(0);
  });

  test("C-64 while the username is created a phone that cannot notify shows no button that only leaves", async ({ page }, info) => {
    await openPhone(page, "dashpay-registering", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "progress");
    await expect(page.getByTestId("registration-screen").locator(".registration-actions button")).toHaveCount(0);
    await expect(page.getByTestId("registration-screen").locator(".registration-actions")).toBeHidden();
  });

  test("C-08 the Contacts and Add contact searches are the shared search field: the same fill, height and clear as More's", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    const look = (testId: string) =>
      page.getByTestId(testId).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { fill: cs.backgroundColor, height: el.getBoundingClientRect().height, radius: cs.borderRadius };
      });
    await tab(page, "more");
    await page.getByTestId("page-more").waitFor();
    const shared = await look("more-search");
    await tab(page, "contacts");
    await page.getByTestId("contact-row").first().waitFor();
    expect(await look("contacts-search")).toEqual(shared);
    await page.getByTestId("contacts-search").fill("gr");
    const clear = (await page.getByTestId("contacts-search-clear").boundingBox())!;
    expect(Math.min(clear.width, clear.height), "the shared clear's target").toBeGreaterThanOrEqual(44);
    await page.getByTestId("contacts-add").tap();
    expect(await look("add-contact-search")).toEqual(shared);
  });

  test("C-19 My profile with low credits: the balance shows whole on one line, its note under the list, the rows on the shared spec", async ({ page }, info) => {
    await openPhone(page, "dashpay-low-credits", "light", "", os(info.project.name));
    await fromMore(page, "profile");
    const rows = page.getByTestId("profile-rows");
    await rows.scrollIntoViewIfNeeded();
    await settle(page);
    const value = page.getByTestId("profile-balance-row").locator(".ph-item-value");
    const fit = await value.evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth + 1, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) }));
    expect(fit).toEqual({ cut: false, lines: 1 });
    await expect(page.getByTestId("profile-balance-row").locator(".ph-item-note")).toHaveCount(0);
    await expect(page.getByTestId("profile-balance-note")).toBeVisible();
    expectGroupedRows(await groupedRows(rows));
  });

  test("C-55 a contact request's page offers two answers, Accept and Ignore, side by side and equal", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("contacts-group-requests").getByTestId("contact-row").filter({ hasText: "heidi" }).tap();
    const buttons = page.getByTestId("contact-pane-actions").locator("button");
    await expect(buttons).toHaveCount(2);
    const boxes = await buttons.evaluateAll((list) => list.map((b) => ({ id: b.dataset.testid, top: Math.round(b.getBoundingClientRect().top), width: Math.round(b.getBoundingClientRect().width) })));
    expect(boxes.map((b) => b.id)).toEqual(["contact-accept", "contact-ignore"]);
    expect(boxes[0].top).toBe(boxes[1].top);
    expect(Math.abs(boxes[0].width - boxes[1].width)).toBeLessThanOrEqual(1);
  });

  test("C-56 a contact's page names them in the top bar once their name has scrolled under it", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await tab(page, "contacts");
    await page.getByTestId("contact-row").filter({ hasText: "Bob Builder" }).first().tap();
    const heading = page.locator("#contact-detail-name");
    await heading.waitFor();
    const title = page.getByTestId("compact-title");
    await expect(title).toHaveText("");
    const scroll = (by: number) =>
      heading.evaluate((el, by) => {
        let e: HTMLElement | null = el.parentElement;
        while (e && !(e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))) e = e.parentElement;
        (e ?? (document.scrollingElement as HTMLElement)).scrollTop += by;
      }, by);
    await scroll(400);
    await expect(title).toHaveText("Bob Builder");
    await scroll(-400);
    await expect(title).toHaveText("");
  });

  test("C-20 My profile's Edit is the top bar's trailing action, as iOS puts it", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await fromMore(page, "profile");
    const edit = page.getByTestId("compact-topbar").getByTestId("profile-edit");
    await expect(edit).toHaveText("Edit");
    await expect(edit).toHaveAccessibleName("Edit profile");
    await expectReachable(page, edit);
    await expect(page.getByTestId("profile-header").locator(".my-code-edit")).toHaveCount(0);
    await edit.tap();
    await expect(page.getByTestId("edit-profile-sheet")).toBeVisible();
  });

  test("C-22 Change picture lists its sources as the Settings sheets' action rows", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await fromMore(page, "profile");
    await page.getByTestId("profile-edit").tap();
    await page.getByTestId("edit-profile-change").tap();
    const sheet = page.getByTestId("edit-profile-change-sheet");
    await expect(sheet).toBeVisible();
    await settle(page);
    expectGroupedRows(await groupedRows(sheet));
    const colours = await sheet.locator(".ph-item:not(.is-destructive) .ph-item-title").evaluateAll((list) => list.map((e) => getComputedStyle(e).color));
    const primary = await page.evaluate(() => {
      const p = document.createElement("span");
      p.style.color = "var(--dw-role-text-primary)";
      document.body.append(p);
      const c = getComputedStyle(p).color;
      p.remove();
      return c;
    });
    expect(colours.length).toBeGreaterThan(0);
    for (const c of colours) expect(c, "primary text, not a link").toBe(primary);
  });

  test("C-21 C-24 Edit Profile and Top up: one full-width primary, the sheet's × instead of Cancel, Back | Pay side by side", async ({ page }, info) => {
    await openPhone(page, "dashpay-registered", "light", "", os(info.project.name));
    await fromMore(page, "profile");
    await page.getByTestId("profile-edit").tap();
    const footer = async (sheet: string) =>
      page.getByTestId(sheet).locator(".sheet-actions").last().evaluate((bar) => {
        const r = bar.getBoundingClientRect();
        return [...bar.querySelectorAll<HTMLElement>(".dash-button")].map((b) => {
          const x = b.getBoundingClientRect();
          return { id: b.dataset.testid, width: Math.round(x.width), barWidth: Math.round(r.width), height: Math.round(x.height), top: Math.round(x.top) };
        });
      });
    const edit = await footer("edit-profile-sheet");
    expect(edit.map((b) => b.id)).toEqual(["edit-profile-save"]);
    expect(edit[0].width).toBe(edit[0].barWidth);
    expect(edit[0].height).toBeGreaterThanOrEqual(50);
    await page.locator('[data-testid="edit-profile-sheet"] .sheet-close').tap();
    await page.getByTestId("profile-balance-row").tap();
    await page.getByTestId("profile-top-up").tap();
    const amount = await footer("topup-sheet");
    expect(amount.map((b) => b.id)).toEqual(["topup-next"]);
    expect(amount[0].width).toBe(amount[0].barWidth);
    await page.getByTestId("topup-next").tap();
    const review = await footer("topup-sheet");
    expect(review.map((b) => b.id)).toEqual(["topup-back", "topup-pay"]);
    expect(review[0].top, "side by side").toBe(review[1].top);
    expect(Math.abs(review[0].width - review[1].width), "equal").toBeLessThanOrEqual(1);
  });

  for (const scale of ["1", "1.3"])
    test(`C-11 C-57 D-37 D-38 Contacts and the bell share one grid, titles above their cards, rows centred (text ${scale})`, async ({ page }, info) => {
      await openPhone(page, "dashpay-registered", "light", `&textScale=${scale}`, os(info.project.name));
      await page.evaluate(() => {
        for (const c of window.__dwFixture!.world.dashpay!.contacts) if (c.summary.username === "grace") c.summary.displayName = "Maximiliana Wolfeschlegel-Steinhausen";
      });
      await tab(page, "contacts");
      await page.getByTestId("contact-row").first().waitFor();
      await settle(page);
      const contacts = await grid(page, ".contacts-list .tx-group-rows > li");
      expectRowsCentred(await rowCentres(page.locator(".contacts-list"), ".tx-group-rows > li", CONTACT_ROW));
      await titlesAbove(page);
      await page.locator('[data-testid="compact-topbar"] button').last().tap();
      await page.locator(".page-notifications .bell-row").first().waitFor();
      await settle(page);
      const bell = await grid(page, ".page-notifications .notifications .bell-row.has-actions");
      expectRowsCentred(await rowCentres(page.getByTestId("notifications").last(), ".bell-row", BELL_ROW));
      await titlesAbove(page);
      expect(bell[0], "a request reads the same in both inboxes").toEqual(contacts[0]);
      expect(bell[1], "a long name too").toEqual(contacts[1]);
      for (const r of [...contacts, ...bell]) {
        expect(r.avatar, "avatar at the card's inset").toBe(32);
        expect(r.text, "text after the avatar").toBe(88);
        expect(r.lines, "a name takes two lines at most").toBeLessThanOrEqual(2);
        if (r.rule !== null) expect(r.rule, "hairline from the text").toBe(88);
      }
    });
});

/** Each request or contact row's grid: where its avatar, text, hairline and first action start, and its title's type. */
async function grid(page: Page, rows: string) {
  return page.locator(rows).evaluateAll((list) =>
    list
      .filter((li) => li.getBoundingClientRect().height > 0)
      .map((li) => {
        const x = (s: string) => {
          const e = li.querySelector(s);
          return e ? Math.round(e.getBoundingClientRect().left) : null;
        };
        const name = li.querySelector(".contact-row-name, .bell-row-title")!;
        const title = getComputedStyle(name);
        const before = getComputedStyle(li, "::before");
        return {
          avatar: x(".contact-avatar"),
          text: x(".contact-row-name, .bell-row-title"),
          action: x(".contact-row-actions .dash-button"),
          rule: before.content === "none" || before.content === "" ? null : Math.round(li.getBoundingClientRect().left + parseFloat(before.left)),
          type: `${title.fontSize}/${title.fontWeight}/${title.lineHeight}`,
          lines: Math.round(name.getBoundingClientRect().height / parseFloat(title.lineHeight)),
        };
      }),
  );
}

/** Every group's title sits above its card, never inside it. */
async function titlesAbove(page: Page) {
  const pairs = await page.locator(".ph-section").evaluateAll((list) =>
    list
      .filter((s) => s.getBoundingClientRect().height > 0)
      .map((s) => {
        const title = s.querySelector(".ph-group-title")!.getBoundingClientRect();
        const card = s.querySelector(".ph-group");
        return { title: title.bottom, card: card ? card.getBoundingClientRect().top : Infinity, inside: !!card?.contains(s.querySelector(".ph-group-title")) };
      }),
  );
  expect(pairs.length).toBeGreaterThan(0);
  for (const p of pairs) {
    expect(p.inside).toBe(false);
    expect(p.title).toBeLessThanOrEqual(p.card);
  }
}

/** Opens the balance row's Withdraw or Top up sheet on My profile. */
async function balanceSheet(page: Page, row: "profile-top-up" | "profile-withdraw") {
  await fromMore(page, "profile");
  await page.getByTestId("profile-balance-row").tap();
  await page.getByTestId(row).tap();
}

async function confirm(target: Locator) {
  await expect(target).toBeVisible({ timeout: 20_000 });
  await armed(target);
  await expect(target).toBeEnabled({ timeout: 20_000 });
  await target.tap();
}

test.describe("DashPay sheets after the shared sheet rules", () => {
  test("B-91 Withdraw: the form and a refusal close by the × alone; Back stays where it does something else", async ({ page }, info) => {
    await openPhone(page, "dashpay-withdraw-lost", "light", "&unlock=pin-nobio", os(info.project.name));
    await balanceSheet(page, "profile-withdraw");
    const sheet = page.getByTestId("withdraw-sheet");
    await expect(page.getByTestId("withdraw-next")).toBeVisible();
    await settle(page);
    await expect(page.getByTestId("withdraw-cancel")).toBeHidden();
    await expect(sheet.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    expect(await targetMisses(sheet.locator(".sheet-close"), targetSize(info))).toEqual([]);
    await sheet.locator(".sheet-close").tap();
    await expect(sheet).toHaveCount(0);
    await page.getByTestId("profile-withdraw").tap();
    await page.getByTestId("withdraw-next").tap();
    await expect(page.getByTestId("withdraw-back")).toBeVisible();
    await confirm(page.getByTestId("withdraw-go"));
    await tapPin(page, "grant-sheet-pin");
    await expect(page.getByTestId("withdraw-refusal")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("withdraw-close")).toBeHidden();
    await expect(sheet.locator(".sheet-actions")).toBeHidden();
    await sheet.locator(".sheet-close").tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("profile-withdraw-unconfirmed")).toBeVisible();
  });

  const STEPS: Record<string, (page: Page) => Promise<void>> = {
    Withdraw: async (page) => {
      await balanceSheet(page, "profile-withdraw");
      await page.getByTestId("withdraw-next").tap();
      await expect(page.getByTestId("withdraw-quote")).toBeVisible();
      await confirm(page.getByTestId("withdraw-go"));
    },
    "Top up": async (page) => {
      await balanceSheet(page, "profile-top-up");
      await page.getByTestId("topup-next").tap();
      await expect(page.getByTestId("topup-quote")).toBeVisible();
      await confirm(page.getByTestId("topup-pay"));
    },
    "Edit profile": async (page) => {
      await fromMore(page, "profile");
      await page.getByTestId("profile-edit").tap();
      await page.getByTestId("edit-profile-name").fill("Alice L.");
      await confirm(page.getByTestId("edit-profile-save"));
    },
  };
  for (const [name, go] of Object.entries(STEPS))
    test(`${name}: its PIN step is the one pad, whole with its Cancel, at the smallest phone and text ×1.3`, async ({ page }, info) => {
      const ios = os(info.project.name) === "ios";
      if (ios) await page.setViewportSize({ width: 375, height: 667 });
      await openPhone(page, "dashpay-registered", "light", `&unlock=pin-nobio&textScale=1.3${ios ? "&safeTop=20" : "&safeTop=24&safeBottom=16"}`, os(info.project.name));
      await go(page);
      await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible({ timeout: 20_000 });
      await settle(page);
      await expectOnePad(page, "grant-sheet-pin");
      await expectWhole(page.getByTestId("grant-sheet-pin"));
      await expectWhole(page.getByTestId("grant-sheet-cancel"));
    });
});

/** A shown figure ("0.0300226 DASH", "usually about 0.00001 tDASH") in its smallest unit. */
function units(text: string): bigint {
  const m = text.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  if (!m) throw new Error(`no figure in "${text}"`);
  const [whole, frac = ""] = m[0].split(".");
  return BigInt(whole) * 10n ** 8n + BigInt((frac + "00000000").slice(0, 8));
}

/** The review's one marked total row ("Total, about" and its figure), as the PIN step reads it. */
async function markedTotal(review: Locator) {
  const rows = review.locator(".review-summary-total");
  await expect(rows).toHaveCount(1);
  const [label, figure] = await Promise.all([rows.locator(".detail-label").innerText(), rows.locator(".detail-value").innerText()]);
  return { label: label.trim(), figure: figure.replace(/\s+/g, " ").trim() };
}

const PLATFORM_ADDRESS = "tdash1kq7r3m9x2v5c8n4z6w0e2t4y6u8p0s2a4d6f8h";

type TotalCase = { scenario: string; extra?: string; open: (page: Page) => Promise<Locator>; parts: (review: Locator) => Promise<string[]>; label: RegExp; go: string; headroom?: bigint };

/** The caps of the grants asked since `from`, in duffs (credits at 1,000 a duff). */
const capsSince = (page: Page, from: number) =>
  page.evaluate((n) => window.__dwFixture!.world.grants.slice(n).map(({ grant: { purpose: p } }) => ("maxDuffs" in p && p.maxDuffs > 0 ? String(p.maxDuffs) : "maxCredits" in p ? String(BigInt(p.maxCredits) / 1000n) : "0")), from);

const topUpRows = (review: Locator) => Promise.all([0, 1].map((n) => review.locator(".detail-row").nth(n).locator(".detail-value").innerText()));
const topUpFrom = (source: "core" | "platform" | "shielded") => async (page: Page) => {
  await balanceSheet(page, "profile-top-up");
  if (source !== "core") await page.getByTestId(`topup-source-${source}`).tap();
  await page.getByTestId("topup-next").tap();
  const review = page.getByTestId("topup-quote");
  await expect(review).toBeVisible({ timeout: 20_000 });
  return review;
};

const MARKED: Record<string, TotalCase> = {
  "Top up from the Dash wallet": { scenario: "dashpay-registered", open: topUpFrom("core"), parts: topUpRows, label: /^Total$/, go: "topup-pay" },
  "Top up from Shielded": { scenario: "dashpay-registered", open: topUpFrom("shielded"), parts: topUpRows, label: /^Total from Shielded$/, go: "topup-pay" },
  "Registration from the Dash wallet": {
    scenario: "dashpay-no-identity",
    extra: "&mainnetLook=1",
    open: async (page) => {
      await tab(page, "contacts");
      await page.getByTestId("join-create").tap();
      await page.getByTestId("registration-name-field").fill("satoshi42");
      await page.getByTestId("registration-next").tap();
      const decline = page.getByTestId("instant-offer-decline");
      await expect(decline.or(page.getByTestId("registration-cost-details"))).toBeVisible();
      if (await decline.isVisible()) await decline.tap();
      const review = page.getByTestId("registration-offer");
      await expect(review).toBeVisible();
      return review;
    },
    // The parts sit under Details, in its sheet.
    parts: async (review) => {
      const page = review.page();
      await review.getByTestId("registration-cost-details").tap();
      const sheet = page.getByTestId("registration-cost-details-sheet");
      const parts = await Promise.all(["registration-fee", "registration-network-fee"].map((id) => sheet.getByTestId(id).innerText()));
      await sheet.locator(".sheet-close").tap();
      await expect(sheet).toHaveCount(0);
      return parts;
    },
    label: /^Total$/,
    go: "registration-pay",
    // The identity step's proof signer needs one duff of budget past the lock and its fee; it is
    // never charged (registration_flow.rs PROOF_AUTHORITY_DUFFS).
    headroom: 1n,
  },
};

/** An estimate under a larger cap (the fee input's whole balance) is never the PIN step's line. */
const UNMARKED: Record<string, { scenario: string; open: (page: Page) => Promise<Locator>; total: Locator | ((review: Locator) => Locator); label: string; go: string }> = {
  "Top up from Platform": { scenario: "dashpay-registered", open: topUpFrom("platform"), total: (review) => review.locator(".topup-total .detail-label"), label: "Total", go: "topup-pay" },
  "Pay from Platform": {
    scenario: "funded",
    open: async (page) => {
      await page.getByTestId("shortcut-send").tap();
      await page.getByTestId("pay-address").fill(PLATFORM_ADDRESS);
      await page.getByTestId("compact-title").tap();
      await page.getByTestId("pay-amount").tap();
      for (const k of "0.01") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
      await page.getByTestId("pay-continue").tap();
      const review = page.getByTestId("platform-send-confirm");
      await expect(review).toBeVisible({ timeout: 20_000 });
      return review;
    },
    total: (review) => review.locator(".topup-total .detail-label"),
    label: "Taken from Platform, about",
    go: "platform-send-go",
  },
};

test.describe("a review's PIN step shows no less than the PIN binds", () => {
  for (const [name, c] of Object.entries(MARKED))
    test(`${name}: the marked total is the amount and its fees as shown and the grant's cap, and the PIN step's line is that row`, async ({ page }, info) => {
      await openPhone(page, c.scenario, "light", `&unlock=pin-nobio${c.extra ?? ""}`, os(info.project.name));
      const review = await c.open(page);
      const total = await markedTotal(review);
      expect(total.label).toMatch(c.label);
      const parts = await c.parts(review);
      expect(units(total.figure), `${parts.join(" + ")} = ${total.figure}`).toBe(parts.map(units).reduce((a, b) => a + b, 0n));
      const before = await page.evaluate(() => window.__dwFixture!.world.grants.length);
      await confirm(page.getByTestId(c.go));
      await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("grant-sheet-line")).toHaveText(`${total.label} ${total.figure}`);
      await tapPin(page, "grant-sheet-pin");
      await expect.poll(() => capsSince(page, before).then((c) => c.length), { timeout: 20_000 }).toBeGreaterThan(0);
      expect(await capsSince(page, before), "the cap the grant binds").toEqual([String(units(total.figure) + (c.headroom ?? 0n))]);
    });

  for (const [name, c] of Object.entries(UNMARKED))
    test(`${name}: its estimate stays unmarked in its own words, and the PIN step shows the title alone`, async ({ page }, info) => {
      await openPhone(page, c.scenario, "light", "&unlock=pin-nobio", os(info.project.name));
      const review = await c.open(page);
      await expect(review.locator(".review-summary-total")).toHaveCount(0);
      await expect(typeof c.total === "function" ? c.total(review) : c.total).toHaveText(c.label);
      await confirm(page.getByTestId(c.go));
      await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("grant-sheet-line")).toHaveText("");
    });
});

/** Join's fee step: the cost card, its one line, Details, From and Pay, each as a box. */
const COST_PARTS = {
  card: "[data-testid=registration-offer], [data-testid=registration-offer-balance]",
  line: ".registration-offer-line",
  details: "[data-testid=registration-cost-details]",
  from: "[data-testid=registration-source]",
  pay: "[data-testid=registration-pay]",
};
type Box = { top: number; bottom: number; left: number; right: number };

async function costParts(page: Page): Promise<Record<keyof typeof COST_PARTS, Box>> {
  await page.locator(COST_PARTS.card).first().waitFor();
  await settle(page);
  return page.evaluate((parts) => {
    const out: Record<string, Box> = {};
    for (const [name, sel] of Object.entries(parts)) {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      out[name] = { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    }
    return out as Record<keyof typeof parts, Box>;
  }, COST_PARTS);
}

function expectSameParts(a: Record<string, Box>, b: Record<string, Box>, what: string) {
  for (const name of Object.keys(a))
    for (const edge of ["top", "bottom", "left", "right"] as const) expect(Math.abs(a[name][edge] - b[name][edge]), `${what}: ${name} ${edge}`).toBeLessThanOrEqual(0.5);
}

async function joinFee(page: Page) {
  await tab(page, "contacts");
  await page.getByTestId("join-create").tap();
  await page.getByTestId("registration-name-field").fill("satoshi42");
  await page.getByText("Username available").waitFor();
  await page.getByTestId("registration-next").tap();
  const decline = page.getByTestId("instant-offer-decline");
  await expect(decline.or(page.getByTestId("registration-cost-details")).first()).toBeVisible();
  if (await decline.isVisible()) await decline.tap();
  await page.getByTestId("registration-source").waitFor();
}

async function payFrom(page: Page, source: "core" | "platform" | "shielded") {
  await page.getByTestId("registration-source").tap();
  const sheet = page.getByTestId("registration-source-sheet");
  await sheet.getByTestId(`pay-with-${source}`).tap();
  await expect(sheet).toHaveCount(0);
}

test.describe("Join's cost card", () => {
  for (const scale of [1, 1.3])
    test(`one shape for Dash, Platform and Shielded, with or without a value in a currency (text ×${scale})`, async ({ page }, info) => {
      test.setTimeout(90_000);
      let first: Record<string, Box> | null = null;
      for (const scenario of ["dashpay-no-identity", "fiat-testnet-joining"]) {
        await openPhone(page, scenario, "light", scale === 1 ? "" : `&textScale=${scale}`, os(info.project.name));
        await joinFee(page);
        await expect(page.getByTestId("registration-source")).toContainText("From");
        let current = "shielded";
        for (const source of ["shielded", "core", "platform", "shielded"] as const) {
          if (source !== current) await payFrom(page, source);
          current = source;
          const parts = await costParts(page);
          // The amount is one line whatever its length.
          const amount = page.locator(".registration-offer-line > .registration-fee-amount");
          expect(await amount.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)))).toBe(1);
          if (scenario === "fiat-testnet-joining") await expect(page.locator(".registration-offer-fiat-slot .fiat-line")).toBeVisible();
          if (!first) first = parts;
          else expectSameParts(first, parts, `${scenario} ${source}`);
        }
      }
    });

  test("Details opens its parts in a sheet: nothing on the step moves, and Dash's total stays the marked line", async ({ page }, info) => {
    await openPhone(page, "fiat-testnet-joining", "light", "", os(info.project.name));
    await joinFee(page);
    await payFrom(page, "core");
    const before = await costParts(page);
    const total = page.locator(".registration-offer-line.review-summary-total");
    await expect(total).toBeVisible();
    await expect(total.locator(".detail-label")).toHaveText("Total");
    await page.getByTestId("registration-cost-details").tap();
    const sheet = page.getByTestId("registration-cost-details-sheet");
    await expect(sheet.getByTestId("registration-network-fee")).toBeVisible();
    await expect(sheet.locator(".review-summary-total")).toHaveCount(0);
    expectSameParts(before, await costParts(page), "Details open");
    await sheet.locator(".sheet-close").tap();
    await expect(sheet).toHaveCount(0);
    expectSameParts(before, await costParts(page), "Details closed");
  });
});
