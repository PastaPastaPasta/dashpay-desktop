import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Transfer's Max on a phone (#2515): Max reads as on only while the field holds the current maximum for the route and
// its source's balance. When the balance or the route changes, or the amount is edited (even back to the same
// digits), the amount stays as it is and Max is off; Max again fills the new maximum and is on. What Continue asks for
// is then the figure in the field, from every source: never the whole new balance.
test.slow();

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
type Pool = "core" | "shielded" | "platform";
const ROUTES: [Pool, Pool][] = [
  ["core", "shielded"],
  ["core", "platform"],
  ["shielded", "core"],
  ["shielded", "platform"],
  ["platform", "shielded"],
];

async function open(page: Page, project: string) {
  await openPhone(page, "funded", "light", "", os(project));
  // Every command and what it carries, from here on.
  await page.evaluate(() => {
    const w = window as unknown as { __sent: [string, unknown][]; __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> } };
    w.__sent = [];
    const ipc = w.__TAURI_INTERNALS__;
    const invoke = ipc.invoke.bind(ipc);
    ipc.invoke = (c, a, o) => {
      w.__sent.push([c, JSON.parse(JSON.stringify(a ?? null))]);
      return invoke(c, a, o);
    };
  });
  await page.getByTestId("shortcut-transfer").tap();
  await page.getByTestId("amount-keypad").waitFor();
  await settle(page);
}

async function route(page: Page, from: Pool, to: Pool) {
  for (const [end, pool] of [["from", from], ["to", to]] as const) {
    await page.getByTestId(`transfer-${end}`).tap();
    await page.getByTestId(`transfer-picker-${pool}`).tap();
    await settle(page);
  }
  await expect(page.getByTestId("transfer-max")).toBeEnabled({ timeout: 15_000 });
}

const max = (page: Page) => page.getByTestId("transfer-max");
const field = (page: Page) => page.getByTestId("transfer-amount");

async function takeMax(page: Page) {
  await max(page).tap();
  await expect(max(page)).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  const value = await field(page).inputValue();
  expect(value).toMatch(/\d/);
  return value;
}

const figure = (text: string) => Number(text.replace(/[^\d.]/g, ""));

/** The source's balance grows by 0.5 Dash, as a payment arriving would (`grow`), or falls to about half (`fall`). */
async function grow(page: Page, pool: Pool, by: "grow" | "fall" = "grow") {
  await page.evaluate(([pool, by]) => {
    const f = window.__dwFixture!;
    const network = f.world.launch.network.dirName;
    const wallet = f.world.wallets[0];
    const walletId = wallet.summary.walletId;
    if (pool === "core") {
      const c = wallet.coins[0];
      if (by === "grow") wallet.coins.push({ ...c, outpoint: { ...c.outpoint, vout: 77 }, amount: 50_000_000, spendable: true, confirmations: 10 });
      else wallet.coins = wallet.coins.filter((_, i) => i % 2 === 0);
      f.emit({ kind: "balances", network, walletId, balances: null });
    } else if (pool === "shielded") {
      const s = f.world.pending.shielded!;
      s.balance = by === "grow" ? String(BigInt(s.balance) + 50_000_000_000n) : String(BigInt(s.balance) / 2n);
      f.emit({ kind: "platform", network, walletId, change: { domain: "shielded" } } as never);
    } else {
      const p = f.world.pending.platform!;
      p.addresses[0].credits = by === "grow" ? String(BigInt(p.addresses[0].credits) + 50_000_000_000n) : String(BigInt(p.addresses[0].credits) / 2n);
      f.emit({ kind: "platform", network, walletId, change: { domain: "platformAddresses" } } as never);
    }
  }, [pool, by] as const);
}

const duffsOf = (text: string) => Math.round(figure(text) * 1e8);

/** What Continue asks for from here: the amount its quote carries, in duffs (`all` when it asks for everything). */
async function continueAsks(page: Page): Promise<number | "all"> {
  await page.evaluate(() => ((window as unknown as { __sent: unknown[] }).__sent.length = 0));
  await page.getByTestId("transfer-continue").tap();
  const quote = await expect
    .poll(() => page.evaluate(() => (window as unknown as { __sent: [string, { amount?: { kind: string; duffs?: number; credits?: string }; credits?: string }][] }).__sent.find(([c]) => /_quote$/.test(c))?.[1] ?? null))
    .not.toBeNull()
    .then(() => page.evaluate(() => (window as unknown as { __sent: [string, { amount?: { kind: string; duffs?: number; credits?: string }; credits?: string }][] }).__sent.find(([c]) => /_quote$/.test(c))![1]));
  const amount = quote.amount;
  if (amount?.kind === "all") return "all";
  if (amount?.kind === "duffs") return amount.duffs!;
  return Number(BigInt(amount?.credits ?? quote.credits!) / 1000n);
}

for (const [from, to] of ROUTES) {
  test(`${from} → ${to}: the balance grows while Max is on; the amount stays and Max is off, Max again fills the new maximum`, async ({ page }, info) => {
    await open(page, info.project.name);
    await route(page, from, to);
    const first = await takeMax(page);
    await grow(page, from);
    await expect(max(page)).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
    await expect(field(page)).toHaveValue(first);
    const again = await takeMax(page);
    expect(figure(again), `Max again (${again}) against ${first}`).toBeGreaterThan(figure(first));
  });

  test(`${from} → ${to}: Max, then the balance grows: Continue asks for the figure shown, never the whole new balance, and the review says it`, async ({ page }, info) => {
    await open(page, info.project.name);
    await route(page, from, to);
    const first = await takeMax(page);
    await grow(page, from);
    await expect(max(page)).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
    await settle(page);
    expect(await continueAsks(page), "what Continue asks for").toBe(duffsOf(first));
    // The review is of that figure: what arrives is the figure less its fees (from the Dash wallet) or the figure itself.
    const receive = page.getByTestId("transfer-body").locator(".review-summary-amount");
    await expect(receive).toBeVisible({ timeout: 15_000 });
    const arrives = duffsOf(await receive.innerText());
    if (from === "core") expect(arrives).toBeLessThanOrEqual(duffsOf(first));
    else expect(arrives).toBe(duffsOf(first));
  });

  test(`${from} → ${to}: Max, then the balance falls below the figure: the figure stays, Max is off, and Continue waits`, async ({ page }, info) => {
    await open(page, info.project.name);
    await route(page, from, to);
    const first = await takeMax(page);
    await grow(page, from, "fall");
    await expect(max(page)).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
    await expect(field(page)).toHaveValue(first);
    await expect(page.getByTestId("transfer-continue")).toBeDisabled();
  });

  test(`${from} → ${to}: an edit turns Max off, and typing back the same digits does not turn it on; Max again does`, async ({ page }, info) => {
    await open(page, info.project.name);
    await route(page, from, to);
    const first = await takeMax(page);
    await page.getByTestId("amount-key-delete").tap();
    await expect(max(page)).toHaveAttribute("aria-pressed", "false");
    const last = first.slice(-1);
    await page.getByTestId(`amount-key-${last === "." ? "point" : last}`).tap();
    await expect(field(page)).toHaveValue(first);
    await settle(page);
    await expect(max(page)).toHaveAttribute("aria-pressed", "false");
    expect(await takeMax(page)).toBe(first);
  });
}

test("Max on, then the route changes: the new route's Max is off until it is pressed there", async ({ page }, info) => {
  await open(page, info.project.name);
  await route(page, "core", "shielded");
  await takeMax(page);
  await route(page, "core", "platform");
  await expect(max(page)).toHaveAttribute("aria-pressed", "false");
  await takeMax(page);
  await route(page, "shielded", "platform");
  await expect(max(page)).toHaveAttribute("aria-pressed", "false");
  await takeMax(page);
  await route(page, "shielded", "core");
  await expect(max(page)).toHaveAttribute("aria-pressed", "false");
});
