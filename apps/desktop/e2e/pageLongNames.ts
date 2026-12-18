import { expect, type Page } from "@playwright/test";
import { authorize, fixtureUrl } from "./helpers";
import { fromMore } from "./mobile/phone";
import { CONNECT_LINKS } from "../src/fixture/connect";
import { CLUB } from "../src/fixture/masternodes";
import { ellipsisFits, LONG_NAME, LONG_WALLET, lineFits, sheetOverruns } from "./sheetFits";

// The pages and remaining sheets that name something, each driven to where it draws a 63-character username, a
// 64-character wallet or node name, a long host or a 25-character token name. Values the fixture cannot hold are
// put into the drawn text as the app would draw them (`drawAs`). The window and phone specs run these.

export type Where = { page: Page; phone: boolean; lang: string; extra?: string };

/** A host of `n` characters in 63-character labels, as DNS allows at 253 and a deep link carries at 499. */
function host(n: number) {
  const parts: string[] = [];
  let length = 0;
  while (length < n) {
    const label = LONG_NAME.slice(0, Math.min(63, n - length - (parts.length ? 1 : 0)));
    parts.push(label);
    length += label.length + (parts.length > 1 ? 1 : 0);
  }
  return parts.join(".");
}
export const HOSTS = { 71: `${LONG_NAME}.example`, 253: host(253), 499: host(499) };
const TOKEN_25 = "Abcdefghjkmnpqrstuvwxyzab";

async function open(w: Where, scenario: string) {
  await w.page.goto(fixtureUrl(scenario, "light", `${w.phone ? (w.extra ?? "") : ""}${w.lang === "en" ? "" : `&lang=${w.lang}`}`));
  await w.page.locator(w.phone ? '[data-testid="compact-topbar"]' : '[data-testid="toolbar"]').waitFor();
}
const press = (w: Where, id: string) => (w.phone ? w.page.getByTestId(id).first().tap() : w.page.getByTestId(id).first().click());
const navigate = (w: Where, route: string) => w.page.evaluate((route) => window.__dwFixture!.shellCommand({ kind: "navigate", route } as never), route);

/** Puts `to` where the app draws `from` under `scope`: a value the fixture cannot hold, drawn as the app would. */
async function drawAs(page: Page, scope: string, from: string, to: string) {
  const n = await page.evaluate(([scope, from, to]) => {
    let n = 0;
    for (const root of document.querySelectorAll(scope)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode())
        if (t.nodeValue?.includes(from)) {
          t.nodeValue = t.nodeValue.split(from).join(to);
          n++;
        }
    }
    return n;
  }, [scope, from, to] as const);
  expect(n, `${from} drawn under ${scope}`).toBeGreaterThan(0);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function sheetFits(page: Page, where: string) {
  expect(await sheetOverruns(page), where).toEqual([]);
}

export const CASES: Record<string, (w: Where) => Promise<void>> = {
  "Backups: a 64-character wallet name in a failed backup's sentence, and cut by its ellipsis in the automatic-backup list on a phone": async (w) => {
    await open(w, "funded");
    await w.page.evaluate((n) => {
      const f = window.__dwFixture!;
      const wallet = f.world.wallets[0].summary;
      f.world.wallets[0].summary = { ...wallet, name: n, customName: n };
      f.emit({ kind: "walletCreated", network: f.world.launch.network.dirName, walletId: wallet.walletId });
      f.world.settings.backupFailures.push({ walletId: wallet.walletId, failedAt: f.world.settings.backups[0].createdAt + 60 });
    }, LONG_WALLET);
    if (w.phone) await fromMore(w.page, "settings-backups");
    else {
      await navigate(w, "settings");
      await w.page.getByTestId("settings-tabs-backups").click();
    }
    await w.page.getByTestId("settings-backup-list").waitFor();
    if (w.phone) await ellipsisFits(w.page, "backup list", '[data-testid="settings-backup-list"] .ph-item-value');
    else await lineFits(w.page, "backup list", '[data-testid="settings-backup-list"] li', LONG_WALLET);
    await lineFits(w.page, "failed backup", '[data-testid="settings-backup-failed"] p', LONG_WALLET);
  },

  "Settings ▸ Advanced: a 63-character own username in an identity's row and in Connected apps' intro": async (w) => {
    await open(w, "dashpay-identities");
    await w.page.evaluate((n) => {
      const f = window.__dwFixture!;
      const own = f.world.dashpay!.identities.find((i) => i.isMain)!;
      own.names = [n, ...own.names];
      own.mainName = n;
      f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "identities" } });
    }, LONG_NAME);
    if (w.phone) await fromMore(w.page, "settings-advanced");
    else {
      await navigate(w, "settings");
      await w.page.getByTestId("settings-tabs-advanced").click();
    }
    await expect(w.page.getByTestId("identity-username").filter({ hasText: LONG_NAME })).toBeVisible();
    await lineFits(w.page, "identity row", ".identity-row-title", LONG_NAME);
    await lineFits(w.page, "connected apps intro", '[data-testid="connected-apps-intro"]', LONG_NAME);
  },

  "Tools ▸ Repair: a stuck registration of a 63-character name": async (w) => {
    await open(w, "tools-stuck-funding");
    await w.page.evaluate((n) => void (window.__dwFixture!.world.dashpay!.registrations[0].label = n), LONG_NAME);
    if (w.phone) await fromMore(w.page, "tools-repair");
    else {
      await navigate(w, "tools");
      await w.page.getByTestId("tools-tabs-repair").click();
    }
    await w.page.getByTestId("repair-stuck").waitFor();
    await lineFits(w.page, "stuck registration", '[data-testid="repair-stuck"] li > span', LONG_NAME);
  },

  "Pay page: a payment request from a host of 71, 253 and 499 characters, loading and opened": async (w) => {
    for (const long of Object.values(HOSTS)) {
      await open(w, "funded");
      await w.page.evaluate(() => void ((window as unknown as { release: () => void }).release = window.__dwFixture!.hold("bip70_open")));
      await w.page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
      await w.page.getByTestId("open-uri-input").fill("dash:?r=https://unsigned.example/invoice/19");
      await press(w, "open-uri-open");
      await w.page.getByTestId("pay-request-loading").waitFor();
      await drawAs(w.page, '[data-testid="pay-request"]', "unsigned.example", long);
      await lineFits(w.page, `loading, ${long.length}-character host`, '[data-testid="pay-request-loading"]', long);
      await w.page.evaluate(() => (window as unknown as { release: () => void }).release());
      await w.page.getByTestId("pay-request-unverified-note").waitFor();
      await drawAs(w.page, '[data-testid="pay-request"]', "unsigned.example", long);
      await lineFits(w.page, `merchant, ${long.length}-character host`, '[data-testid="pay-request-merchant"] .detail-value', long);
      await lineFits(w.page, `note, ${long.length}-character host`, '[data-testid="pay-request-unverified-note"]', long);
    }
  },

  "Connected apps: an app that returns to a long host": async (w) => {
    await open(w, "dashpay-connected-apps");
    await w.page.evaluate((h) => void (window.__dwFixture!.world.connectedApps![0].returnsTo = h), HOSTS[71]);
    if (w.phone) await fromMore(w.page, "settings-advanced");
    else {
      await navigate(w, "settings");
      await w.page.getByTestId("settings-tabs-advanced").click();
    }
    await w.page.getByTestId("connected-app-row").first().waitFor();
    await lineFits(w.page, "returns to", '[data-testid="connected-app-returns-to"]', HOSTS[71]);
  },

  "App Connect: an app's 63-character document type, its 25-character token, its own long name when connected": async (w) => {
    await open(w, "dashpay-registered");
    await w.page.evaluate((l) => window.__dwFixture!.deliverLinks([{ kind: "appConnect", linkId: l, returnsTo: "gov.dashhq.example" }]), CONNECT_LINKS.tokenCost);
    await expect(w.page.getByTestId("connect-approve")).toBeEnabled({ timeout: 20_000 });
    await drawAs(w.page, '[data-testid="connect-sheet"] .check-row', "post", LONG_NAME);
    await drawAs(w.page, '[data-testid="connect-token-cost"]', "Yappr Points", TOKEN_25);
    await lineFits(w.page, "document type", '[data-testid="connect-sheet"] .check-row > span', LONG_NAME);
    await lineFits(w.page, "token cost", '[data-testid="connect-token-cost"]', TOKEN_25);
    await sheetFits(w.page, "review");
    await authorize(w.page, w.page.getByTestId("connect-approve"));
    await w.page.getByTestId("connect-done").waitFor({ timeout: 20_000 });
    await drawAs(w.page, '[data-testid="connect-done"]', "Yappr", LONG_NAME);
    await lineFits(w.page, "connected", '[data-testid="connect-done"]', LONG_NAME);
    await sheetFits(w.page, "connected");
  },

  "App Connect: a group's 64-character document type": async (w) => {
    await open(w, "dashpay-registered");
    await w.page.evaluate((l) => window.__dwFixture!.deliverLinks([{ kind: "appConnect", linkId: l, returnsTo: "gov.dashhq.example" }]), CONNECT_LINKS.groupTokens);
    await w.page.locator(".connect-group-name").first().waitFor();
    await drawAs(w.page, ".connect-group-name", "like", LONG_WALLET);
    await lineFits(w.page, "group document type", ".connect-group-name", LONG_WALLET);
    await sheetFits(w.page, "review");
  },

  "Token send: a 25-character token name, sending and sent": async (w) => {
    await open(w, "dashpay-tokens");
    if (w.phone) await fromMore(w.page, "profile");
    else await navigate(w, "pay");
    await press(w, w.phone ? "profile-tokens-row" : "pay-tokens");
    const row = w.page.locator('[data-testid=tokens-row][data-token="GEMtokenFixture1111111111111111111111111111"]');
    await row.getByTestId("tokens-shielded-balance").waitFor();
    if (w.phone) await row.tap();
    else await row.click();
    await press(w, "token-send");
    await w.page.getByTestId("token-send-sheet").waitFor();
    await w.page.getByTestId("token-send-recipient").fill(`tdash1${"q9".repeat(36)}`);
    await w.page.getByTestId("token-send-amount").fill("100");
    await press(w, "token-send-review");
    await authorize(w.page, w.page.getByTestId("token-send-confirm"));
    await w.page.getByTestId("token-send-success").waitFor({ timeout: 20_000 });
    await drawAs(w.page, '[data-testid="token-send-sheet"]', "Gem", TOKEN_25);
    await lineFits(w.page, "sent", '[data-testid="token-send-success"]', TOKEN_25);
    await sheetFits(w.page, "sent");
  },

  "Marketplace Transfer: a 63-character name that isn't found": async (w) => {
    await open(w, "dashpay-registered");
    await navigate(w, "marketplace");
    await press(w, "marketplace-view-all");
    await press(w, "marketplace-name-alice-art");
    await press(w, "marketplace-transfer");
    await w.page.getByTestId("marketplace-transfer-recipient").fill(`@${LONG_NAME}`);
    await press(w, "marketplace-transfer-next");
    await w.page.getByTestId("marketplace-transfer-not-found").waitFor();
    await lineFits(w.page, "not found", '[data-testid="marketplace-transfer-not-found"]', LONG_NAME);
    await sheetFits(w.page, "not found");
  },

  "Saved links: a 63-character title": async (w) => {
    await open(w, "saved-links");
    const title = w.page.getByTestId("saved-links").locator(".saved-link-title").first();
    await title.waitFor();
    await drawAs(w.page, '[data-testid="saved-links"] .saved-link-title', (await title.textContent()) ?? "", LONG_NAME);
    await lineFits(w.page, "title", ".saved-link-title", LONG_NAME);
    await sheetFits(w.page, "saved links");
  },

  "Source detail: cancelling a payment to a contact with a 63-character username": async (w) => {
    await open(w, "platform-payout-failed-may-land");
    await navigate(w, "activity");
    await w.page.getByTestId("tx-list").waitFor();
    await w.page.locator('button[data-txid="platform:contactPayment:cp-held:mayland"]').click();
    await w.page.getByTestId("source-detail").waitFor();
    await press(w, "source-detail-cancel");
    await w.page.getByTestId("platform-cancel-body").waitFor();
    await drawAs(w.page, '[data-testid="platform-cancel-body"]', "Bob Builder", `@${LONG_NAME}`);
    await lineFits(w.page, "cancel", '[data-testid="platform-cancel-body"]', LONG_NAME);
    await sheetFits(w.page, "cancel");
  },

  "Masternodes: tracking one named with 64 characters, adding its key and untracking it": async (w) => {
    await w.page.clock.setFixedTime(new Date("2026-09-18T12:00:00Z"));
    await open(w, "mn-track");
    if (w.phone) await fromMore(w.page, "masternodes");
    else await w.page.getByTestId("sidebar-masternodes").click();
    await w.page.getByTestId("page-masternodes").waitFor();
    await press(w, "mn-page-more");
    await press(w, "mn-page-more-track");
    const track = w.page.getByTestId("mn-track-sheet");
    await track.getByTestId("mn-track-query").fill("198.51.100.42");
    await track.getByTestId("mn-track-find").click();
    await track.getByTestId("mn-track-label").fill(LONG_WALLET);
    await track.getByTestId("mn-track-submit").click();
    await w.page.getByTestId("mn-add-key-sheet").waitFor();
    await lineFits(w.page, "add key", '[data-testid="mn-add-key-sheet"] .mg-sheet-body > p.mg-flush:first-child', LONG_WALLET);
    await sheetFits(w.page, "add key");
    await w.page.getByTestId("mn-add-key-sheet").getByRole("button", { name: "Cancel" }).click();
    await press(w, "mn-more");
    await press(w, "mn-more-untrack");
    await w.page.getByTestId("mn-untrack-sheet").waitFor();
    await lineFits(w.page, "untrack", '[data-testid="mn-untrack-sheet"] .mg-sheet-body > p.mg-flush:first-child', LONG_WALLET);
    await sheetFits(w.page, "untrack");
  },

  "Masternodes: withdrawing from a node named with 64 characters": async (w) => {
    await w.page.clock.setFixedTime(new Date("2026-09-18T12:00:00Z"));
    await open(w, "mn-locked");
    if (w.phone) await fromMore(w.page, "masternodes");
    else await w.page.getByTestId("sidebar-masternodes").click();
    await press(w, `mn-row-${CLUB}`);
    await press(w, "mn-withdraw-open");
    await w.page.getByTestId("mn-withdraw").waitFor();
    const name = w.page.locator('[data-testid="mn-withdraw"] .mg-sheet-body > p.mg-flush:first-child');
    await drawAs(w.page, '[data-testid="mn-withdraw"] .mg-sheet-body > p.mg-flush:first-child', (await name.textContent()) ?? "", LONG_WALLET);
    await lineFits(w.page, "withdraw", '[data-testid="mn-withdraw"] .mg-sheet-body > p.mg-flush:first-child', LONG_WALLET);
    await sheetFits(w.page, "withdraw");
  },

  "Shared masternode: a participant named with 64 characters": async (w) => {
    await w.page.clock.setFixedTime(new Date("2026-09-18T12:00:00Z"));
    await open(w, "sh-participant-approve");
    if (w.phone) {
      await fromMore(w.page, "masternodes");
      await press(w, "mn-page-more");
      await press(w, "mn-page-more-shared");
    } else {
      await w.page.getByTestId("sidebar-masternodes").click();
      await press(w, "mn-shared");
    }
    await w.page.getByTestId("sh-in-progress").getByRole("button").first().click();
    const cell = w.page.locator('[data-testid^="sh-row-"] td').first();
    await cell.waitFor();
    await drawAs(w.page, '[data-testid^="sh-row-"] td', (await cell.evaluate((e) => e.firstChild?.nodeValue ?? "")).trim(), LONG_WALLET);
    await lineFits(w.page, "participant", '[data-testid^="sh-row-"] td:first-child', LONG_WALLET);
  },

  "Governance: a proposal's voting masternode named with 64 characters": async (w) => {
    await w.page.clock.setFixedTime(new Date("2026-09-18T12:00:00Z"));
    await open(w, "governance-banned");
    if (w.phone) {
      await fromMore(w.page, "masternodes");
      await press(w, "masternodes-tabs-governance");
      await w.page.locator('[data-testid^="proposal-row-"]').first().tap();
    } else await w.page.getByTestId("sidebar-masternodes").click();
    const voter = w.page.locator('[data-testid="proposal-pane-masternodes"] li.mg-roles-pair > span:first-child').first();
    await voter.waitFor();
    const drawn = (await voter.evaluate((e) => e.firstChild?.nodeValue ?? "")).trim();
    const service = drawn.match(/\d{1,3}(\.\d{1,3}){3}:\d+/)?.[0];
    await drawAs(w.page, '[data-testid="proposal-pane-masternodes"] li.mg-roles-pair > span:first-child', service ? drawn.split(service)[0].replace(/\s*·\s*$/, "") : drawn, LONG_WALLET);
    await lineFits(w.page, "voter", '[data-testid="proposal-pane-masternodes"] li.mg-roles-pair > span:first-child', LONG_WALLET);
    if (service) expect(await serviceLines(w.page, service), "the service on one line").toBe(1);
  },
};

/** How many lines the first drawn `service` takes in the proposal's voter rows. */
async function serviceLines(page: Page, service: string) {
  return page.evaluate((service) => {
    for (const span of document.querySelectorAll('[data-testid="proposal-pane-masternodes"] li.mg-roles-pair > span:first-child')) {
      const node = span.firstChild;
      const at = node?.nodeValue?.indexOf(service) ?? -1;
      if (!node || at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + service.length);
      return new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size;
    }
    return 0;
  }, service);
}

/** A phone only: App Connect's "Sign in as" list and a choice list, each with a 63-character option. */
export const PHONE_CASES: Record<string, (w: Where) => Promise<void>> = {
  "App Connect: the Sign in as list with a 63-character own username": async (w) => {
    await open(w, "dashpay-registered");
    await w.page.evaluate((n) => {
      const f = window.__dwFixture!;
      const own = f.world.dashpay!.identities.find((i) => i.isMain)!;
      own.names = [n, ...own.names];
      own.mainName = n;
      f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "identities" } });
    }, LONG_NAME);
    await w.page.evaluate((l) => window.__dwFixture!.deliverLinks([{ kind: "appConnect", linkId: l, returnsTo: "gov.dashhq.example" }]), CONNECT_LINKS.ok);
    await expect(w.page.getByTestId("connect-approve")).toBeEnabled({ timeout: 20_000 });
    await press(w, "connect-identity");
    await w.page.getByTestId("connect-identity-menu").waitFor();
    await lineFits(w.page, "option", '[data-testid="connect-identity-menu"] .dropdown-option-body', LONG_NAME);
    const edges = await w.page.evaluate(() => {
      const menu = document.querySelector('[data-testid="connect-identity-menu"]')!.getBoundingClientRect();
      const sheet = document.querySelector('[data-testid="connect-sheet"]')!.getBoundingClientRect();
      return { menu: [menu.left, menu.right], sheet: [sheet.left, sheet.right] };
    });
    expect(edges.menu[0], "menu inside the sheet").toBeGreaterThanOrEqual(edges.sheet[0] - 1);
    expect(edges.menu[1], "menu inside the sheet").toBeLessThanOrEqual(edges.sheet[1] + 1);
  },

  "A choice list with a 64-character option": async (w) => {
    await open(w, "funded");
    await fromMore(w.page, "settings-general");
    await w.page.getByTestId("settings-language-row").tap();
    const second = w.page.locator(".choice-option-label").nth(1);
    await second.waitFor();
    await drawAs(w.page, ".choice-list", (await second.textContent()) ?? "", LONG_WALLET);
    await lineFits(w.page, "option", ".choice-option-label", LONG_WALLET);
  },
};
