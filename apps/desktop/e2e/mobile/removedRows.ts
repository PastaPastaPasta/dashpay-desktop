import { expect, type Locator, type Page } from "./base";
import type { Theme } from "../helpers";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { CLUB } from "../../src/fixture/masternodes";
import { TOKEN } from "../../src/fixture/tokens";
import { fromMore, openPhone, settle, tab } from "./phone";

// The phone's lists a row the user removes collapses out of (components/leavingRows.tsx): how to reach each,
// which element leaves, and how the user removes it. Shared by motion-rows.spec.ts and its artifacts.

/** The tab's page-change mark gone: what closes while it is set goes at once (one motion a navigation). */
export const navDone = (page: Page) => expect(page.locator("html")).not.toHaveAttribute("data-nav");

export interface Surface {
  name: string;
  open: (page: Page, extra?: string, theme?: Theme) => Promise<void>;
  /** The element that leaves. */
  row: (page: Page) => Locator;
  remove: (page: Page) => Promise<void>;
}

/** What stands under `row`: its next sibling, or its list's, the nearest one there is. */
export async function belowOf(page: Page, row: Locator): Promise<Locator> {
  await page.evaluate(() => document.querySelectorAll("[data-probe-below]").forEach((e) => e.removeAttribute("data-probe-below")));
  await row.evaluate((el) => {
    let at: Element | null = el;
    while (at && !at.nextElementSibling) at = at.parentElement;
    at?.nextElementSibling?.setAttribute("data-probe-below", "");
  });
  return page.locator("[data-probe-below]");
}

export const SURFACES: Surface[] = [
  {
    name: "Contacts, an ignored request",
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "dashpay-registered", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "dashpay-registered", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "saved-links", theme, extra);
      await page.getByTestId("saved-links-list").waitFor();
      await settle(page);
    },
    row: (page) => page.getByTestId("saved-links-list").locator("li").first(),
    remove: (page) => page.getByTestId("saved-links-list").locator("li").first().getByTestId("saved-link-remove").tap(),
  },
  {
    name: "Address book, a deleted entry",
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "funded", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "dashpay-tokens-unreadable", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "mn-list", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "mn-list", theme, extra);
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
    open: async (page, extra = "", theme = "light") => {
      await page.clock.setFixedTime(FIXTURE_NOW);
      await openPhone(page, "mn-ops", theme, `&network=mainnet${extra}`);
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
    open: async (page, extra = "", theme = "light") => {
      await openPhone(page, "funded", theme, extra);
      await page.getByTestId("home-join-row").waitFor();
      await settle(page);
    },
    row: (page) => page.getByTestId("home-join-row"),
    remove: (page) => page.getByTestId("home-join-dismiss").tap(),
  },
];

