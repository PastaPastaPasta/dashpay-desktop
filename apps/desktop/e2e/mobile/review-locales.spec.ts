import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// The payment screens read in one language on a phone, and no translation grows them: in every shipped locale each
// screen (the payment review of an address, a contact, a wallet, several recipients and a merchant's request; the
// Shielded route's review; an unfinished payment; a payment's results) is measured against English on the same
// screen, size and text size. No row is taller, no label or value takes more lines, no figure or address is drawn
// smaller or shorter, the sheet is no taller and its buttons stand no lower than English's, each on one line.

const LANGS = ["es", "pt-BR", "de", "fr", "it", "ru", "tr", "zh-Hans", "ja", "ko", "ar"];
const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const SECOND = "yMsgnH1xKGa85n4bq2imrZbG2KgrmGttAV";
const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
const key = (k: string) => `amount-key-${k === "." ? "point" : k}`;

type Row = { key: string; label: string; labelLines: number; valueLines: number; valueFont: number; shown: number | null; h: number };
type Button = { id: string; top: number; h: number; lines: number; font: number; text: string };
type Sheet = { h: number; titleLines: number; rows: Row[]; buttons: Button[] } | null;
type Measured = Record<string, Sheet>;

async function measure(page: Page, rootId: string): Promise<Sheet> {
  return page.evaluate((id) => {
    const root = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    if (!root) return null;
    const sheet = (root.closest(".sheet") ?? root) as HTMLElement;
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const lines = (el: Element) => {
      const half = parseFloat(getComputedStyle(el).fontSize) / 2;
      const bottoms: number[] = [];
      const r = document.createRange();
      r.selectNodeContents(el);
      for (const b of r.getClientRects()) if (b.width > 0 && b.height > 0 && !bottoms.some((y) => Math.abs(y - b.bottom) < half)) bottoms.push(b.bottom);
      return bottoms.length;
    };
    const texts = (top: Element) => [top, ...top.querySelectorAll("*")].filter((el) => shown(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim() !== ""));
    const half = (n: number) => Math.round(n * 2) / 2;
    const rows = [...root.querySelectorAll(".detail-row")].filter(shown).map((row, i) => {
      const label = row.querySelector(".detail-label");
      const value = row.querySelector(".detail-value");
      const line = row.querySelector(".address-line");
      const head = line?.querySelector<HTMLElement>(".address-line-head");
      const values = value ? texts(value) : [];
      return {
        key: row.getAttribute("data-testid") ?? `row${i}`,
        label: label?.textContent?.trim() ?? "",
        labelLines: label ? lines(label) : 0,
        valueLines: value ? lines(value) : 0,
        valueFont: Math.min(99, ...values.map((e) => parseFloat(getComputedStyle(e).fontSize))),
        shown: head ? ((head.dataset.cut ?? head.textContent ?? "") + (line!.querySelector(".address-line-tail")?.textContent ?? "")).replace("…", "").length : null,
        h: half(row.getBoundingClientRect().height),
      };
    });
    const buttons = [...sheet.querySelectorAll(".dash-button")].filter((b) => shown(b) && !b.closest(".detail-row")).map((b, i) => {
      const r = b.getBoundingClientRect();
      return { id: b.getAttribute("data-testid") ?? `button${i}`, top: half(r.top), h: half(r.height), lines: lines(b), font: parseFloat(getComputedStyle(b).fontSize), text: b.textContent!.trim() };
    });
    const title = sheet.querySelector(".sheet-title");
    return { h: half(sheet.getBoundingClientRect().height), titleLines: title ? lines(title) : 0, rows, buttons };
  }, rootId);
}

async function typeAmount(page: Page, amount: string) {
  await page.getByTestId("pay-amount").tap().catch(() => undefined);
  for (const k of amount) await page.getByTestId(key(k)).tap();
}

async function closeOptionSheets(page: Page) {
  for (let i = 0; i < 3; i++) {
    const close = page.locator('.sheet:not(:has([data-testid="pay-amount"])) .sheet-close').last();
    if (await close.count()) await close.tap().catch(() => undefined);
    await settle(page);
  }
}

async function sendForm(page: Page) {
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-send").tap();
  await page.getByTestId("pay-address").waitFor();
}

type State = { name: string; scenario: string; extra?: string; run: (page: Page) => Promise<Measured> };

const SEND_ONLY: State = {
  name: "send",
  scenario: "funded",
  run: async (page) => {
    await sendForm(page);
    await page.getByTestId("pay-address").fill(ADDRESS);
    await page.getByTestId("compact-title").tap();
    await typeAmount(page, "0.25");
    await page.getByTestId("pay-fee-line").waitFor();
    await page.getByTestId("pay-continue").tap();
    await page.locator('[data-testid="pay-confirm-send"], [data-testid="pay-confirm-device"], [data-testid="pay-confirm-pin-key-1"]').first().waitFor({ timeout: 20_000 });
    await settle(page);
    return { review: await measure(page, "pay-confirm") };
  },
};


const STATES: State[] = [
  {
    name: "address",
    scenario: "funded",
    run: async (page) => {
      await sendForm(page);
      await page.getByTestId("pay-address").fill(ADDRESS);
      await page.getByTestId("compact-title").tap();
      await typeAmount(page, "0.1");
      await page.getByTestId("pay-options-fold").tap();
      await page.getByTestId("pay-more-options-toggle").tap();
      await page.getByTestId("coin-choice-row").tap();
      await page.getByTestId("coin-choice-selected").tap();
      await page.getByTestId("coin-table").locator("input[type=checkbox]").first().check();
      await page.getByTestId("coins-done").tap();
      await settle(page);
      await page.getByTestId("change-row").tap();
      await page.getByTestId("change-custom").check();
      await page.getByTestId("change-address").fill(SECOND);
      await page.getByTestId("change-done").tap();
      await settle(page);
      await page.getByTestId("fee-row").tap();
      await page.getByTestId("fee-custom").check();
      await page.getByTestId("fee-rate").fill("0.0001");
      await page.getByTestId("fee-done").tap();
      await settle(page);
      await closeOptionSheets(page);
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await expect(page.getByTestId("pay-confirm-send")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("pay-confirm-change")).toBeVisible();
      await settle(page);
      const review = await measure(page, "pay-confirm");
      await page.getByTestId("pay-confirm-details").tap();
      await expect(page.getByTestId("pay-confirm-more-facts")).toBeVisible();
      await settle(page);
      return { review, details: await measure(page, "pay-confirm-more-facts") };
    },
  },
  {
    name: "many",
    scenario: "funded",
    run: async (page) => {
      await sendForm(page);
      await page.getByTestId("pay-address").fill(ADDRESS);
      await page.getByTestId("compact-title").tap();
      await typeAmount(page, "0.1");
      await page.getByTestId("pay-options-fold").tap();
      await page.getByTestId("pay-add-recipient").tap();
      await page.getByTestId("pay-more-2-address").fill(SECOND);
      await page.getByTestId("pay-more-2-amount").tap();
      await page.getByTestId(key("1")).tap();
      await page.getByTestId("compact-title").tap();
      await settle(page);
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await expect(page.getByTestId("pay-confirm-recipient-1")).toBeVisible({ timeout: 20_000 });
      await settle(page);
      return { review: await measure(page, "pay-confirm") };
    },
  },
  {
    name: "contact",
    scenario: "dashpay-registered",
    run: async (page) => {
      await page.getByTestId("tab-contacts").tap();
      await page.getByTestId("contact-row").filter({ hasText: "Bob Builder" }).first().tap();
      await page.getByTestId("contact-pay").tap();
      await typeAmount(page, "0.25");
      await page.getByTestId("pay-options-fold").tap();
      await page.getByTestId("pay-add-note-toggle").tap();
      await page.getByTestId("pay-note").fill("For the plumber");
      await page.getByTestId("pay-add-note-done").tap();
      await closeOptionSheets(page);
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await page.getByTestId("pay-confirm-contact").waitFor({ timeout: 20_000 });
      await settle(page);
      return { review: await measure(page, "pay-confirm") };
    },
  },
  {
    name: "accept",
    scenario: "dashpay-registered",
    run: async (page) => {
      await page.getByTestId("shortcut-send").tap();
      await page.getByTestId("pay-address").tap();
      await page.getByTestId("pay-picker-row").filter({ has: page.locator(".contact-row-name", { hasText: "Grace Hopper" }) }).first().tap();
      await typeAmount(page, "0.02");
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await page.getByTestId("pay-confirm-accept").waitFor({ timeout: 20_000 });
      await settle(page);
      return { review: await measure(page, "pay-confirm") };
    },
  },
  {
    name: "wallet",
    scenario: "two-wallets",
    run: async (page) => {
      await page.evaluate((n) => {
        const f = window.__dwFixture!;
        f.world.wallets[1].summary = { ...f.world.wallets[1].summary, name: n, customName: n };
        f.emit({ kind: "walletCreated", network: f.world.launch.network.dirName, walletId: f.world.wallets[1].summary.walletId });
      }, "Household savings account");
      await sendForm(page);
      await page.getByTestId("pay-address").tap();
      await page.getByTestId("pay-wallet-row").first().tap();
      await page.getByTestId("pay-recipient-chip").waitFor();
      await typeAmount(page, "0.1");
      await page.getByTestId("pay-options-fold").tap();
      await page.getByTestId("pay-add-note-toggle").tap();
      await page.getByTestId("pay-note").fill("Rent for December");
      await page.getByTestId("pay-add-note-done").tap();
      await closeOptionSheets(page);
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      await page.getByTestId("pay-confirm-wallet").waitFor({ timeout: 20_000 });
      await settle(page);
      return { review: await measure(page, "pay-confirm") };
    },
  },
  {
    name: "request",
    scenario: "funded",
    run: async (page) => {
      await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
      await page.getByTestId("open-uri-input").fill(`dash:${ADDRESS}?amount=9&r=https://shop.example/pr/1042`);
      await page.getByTestId("open-uri-open").tap();
      await page.getByTestId("pay-request").waitFor();
      await settle(page);
      const panel = await measure(page, "pay-request");
      await page.getByTestId("pay-request-review").tap();
      await page.getByTestId("pay-confirm-request-merchant").waitFor({ timeout: 20_000 });
      await settle(page);
      return { panel, review: await measure(page, "pay-confirm") };
    },
  },
  {
    name: "route",
    scenario: "fiat-testnet-dashpay",
    run: async (page) => {
      await sendForm(page);
      await page.getByTestId("pay-from-fold").tap();
      await page.getByTestId("pay-from-fold-sheet").waitFor();
      await page.getByTestId("pay-from-shielded").tap();
      await page.getByTestId("pay-address").fill(ADDRESS);
      await typeAmount(page, "0.1");
      await expect(page.getByTestId("pay-continue")).toBeEnabled({ timeout: 15_000 });
      await page.getByTestId("pay-continue").tap();
      await expect(page.getByTestId("pay-route-sheet")).toBeVisible();
      await settle(page);
      return { review: await measure(page, "pay-route-sheet") };
    },
  },
  {
    name: "pending",
    scenario: "two-step-ready",
    run: async (page) => {
      await page.locator('[data-txid="route:route-1"]').tap();
      await page.getByTestId("route-sheet").getByTestId("route-sheet-to").waitFor();
      await settle(page);
      return { review: await measure(page, "route-sheet") };
    },
  },
  ...(["unknown", "rejected", "sent"] as const).map((broadcast): State => ({
    name: `result-${broadcast}`,
    scenario: "funded",
    run: async (page) => {
      if (broadcast !== "sent") await page.evaluate(`window.__dwFixture.world.send.broadcast=${JSON.stringify(broadcast)}`);
      await sendForm(page);
      await page.getByTestId("pay-address").fill(ADDRESS);
      await page.getByTestId("compact-title").tap();
      await typeAmount(page, "0.25");
      await page.getByTestId("pay-fee-line").waitFor();
      await page.getByTestId("pay-continue").tap();
      const send = page.getByTestId("pay-confirm-send");
      await expect(send).toBeEnabled({ timeout: 15_000 });
      await send.tap();
      await page.getByTestId("pay-result").waitFor();
      await settle(page);
      if (broadcast === "rejected") {
        await page.getByTestId("pay-result-error-toggle").tap();
        await page.getByTestId("pay-result-error-code").waitFor();
        await settle(page);
      }
      return { result: await measure(page, "pay-result") };
    },
  })),
];


/** What `lang` does to `sheet` that English does not, on the same screen. */
function grows(where: string, en: Sheet, sheet: Sheet): string[] {
  if (!en || !sheet) return en === sheet ? [] : [`${where}: drawn in one language only`];
  const out: string[] = [];
  if (sheet.h > en.h + 0.5) out.push(`${where}: the sheet ${en.h} → ${sheet.h} px`);
  if (sheet.titleLines > en.titleLines) out.push(`${where}: the title ${en.titleLines} → ${sheet.titleLines} lines`);
  const enRows = new Map(en.rows.map((r) => [r.key, r]));
  for (const r of sheet.rows) {
    const e = enRows.get(r.key);
    if (!e) {
      out.push(`${where}: row ${r.key} not drawn in English`);
      continue;
    }
    const at = `${where}: ${r.key} "${r.label}"`;
    if (r.h > e.h + 0.5) out.push(`${at} row ${e.h} → ${r.h} px`);
    if (r.labelLines > e.labelLines) out.push(`${at} label ${e.labelLines} → ${r.labelLines} lines`);
    if (r.valueLines > e.valueLines) out.push(`${at} value ${e.valueLines} → ${r.valueLines} lines`);
    if (r.valueFont < e.valueFont - 0.01) out.push(`${at} value ${e.valueFont} → ${r.valueFont} px`);
    if (r.shown !== null && e.shown !== null && r.shown < e.shown) out.push(`${at} ${e.shown} → ${r.shown} characters shown`);
  }
  const enButtons = new Map(en.buttons.map((b) => [b.id, b]));
  for (const b of sheet.buttons) {
    const e = enButtons.get(b.id);
    if (!e) continue;
    const at = `${where}: button ${b.id} "${b.text}"`;
    // Never lower or another size; higher only where a shorter sentence above it takes fewer lines than English's.
    if (b.top > e.top + 0.5 || Math.abs(b.h - e.h) > 0.5) out.push(`${at} at ${b.top}+${b.h}, English ${e.top}+${e.h}`);
    if (b.lines > 1) out.push(`${at} ${b.lines} lines`);
    if (b.font < e.font - 0.01) out.push(`${at} ${e.font} → ${b.font} px`);
  }
  return out;
}

async function measureAll(page: Page, project: string, state: State, lang: string, width: number, height: number, scale: string): Promise<Measured> {
  await page.setViewportSize({ width, height });
  await openPhone(page, state.scenario, "light", `&textScale=${scale}${lang === "en" ? "" : `&lang=${lang}`}${state.extra ?? ""}`, os(project));
  await settle(page);
  return state.run(page);
}

const SIZES = [
  [360, 640],
  [390, 844],
] as const;

for (const state of STATES)
  for (const [width, height] of SIZES)
    for (const scale of ["1", "1.3"])
      test(`${state.name} at ${width} × ${height}, text ${scale}: no locale grows a row, the sheet or its buttons past English`, async ({ page }, info) => {
        test.setTimeout(15 * 60_000);
        const en = await measureAll(page, info.project.name, state, "en", width, height, scale);
        const found: string[] = [];
        for (const lang of LANGS) {
          const got = await measureAll(page, info.project.name, state, lang, width, height, scale);
          for (const part of Object.keys(en)) found.push(...grows(`${lang} ${part}`, en[part], got[part]));
        }
        expect(found).toEqual([]);
      });

// Send's words by how the wallet unlocks (the device's and the passphrase's name a method): one line, English's box.
for (const unlock of ["pin", "device", "passphrase", "biometric"])
  test(`a ${unlock} wallet's Send at 360 × 640, text 1.3: one line and English's box in every locale`, async ({ page }, info) => {
    test.setTimeout(10 * 60_000);
    const state: State = { ...SEND_ONLY, extra: `&unlock=${unlock}` };
    const en = await measureAll(page, info.project.name, state, "en", 360, 640, "1.3");
    const found: string[] = [];
    for (const lang of LANGS) {
      const got = await measureAll(page, info.project.name, state, lang, 360, 640, "1.3");
      found.push(...grows(`${lang} ${unlock}`, en.review, got.review));
    }
    expect(found).toEqual([]);
  });
