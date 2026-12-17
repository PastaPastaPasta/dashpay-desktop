import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// Transfer's Max on a phone (#2515): Max reads as on only while the field holds the current maximum for the route and
// its source's balance. When the balance or the route changes, or the amount is edited (even back to the same
// digits), the amount stays as it is and Max is off; Max again fills the new maximum and is on.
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

/** The source's balance grows by 0.5 Dash, as a payment arriving would. */
async function grow(page: Page, pool: Pool) {
  await page.evaluate((pool) => {
    const f = window.__dwFixture!;
    const network = f.world.launch.network.dirName;
    const wallet = f.world.wallets[0];
    const walletId = wallet.summary.walletId;
    if (pool === "core") {
      const c = wallet.coins[0];
      wallet.coins.push({ ...c, outpoint: { ...c.outpoint, vout: 77 }, amount: 50_000_000, spendable: true, confirmations: 10 });
      f.emit({ kind: "balances", network, walletId, balances: null });
    } else if (pool === "shielded") {
      const s = f.world.pending.shielded!;
      s.balance = String(BigInt(s.balance) + 50_000_000_000n);
      f.emit({ kind: "platform", network, walletId, change: { domain: "shielded" } } as never);
    } else {
      const p = f.world.pending.platform!;
      p.addresses[0].credits = String(BigInt(p.addresses[0].credits) + 50_000_000_000n);
      f.emit({ kind: "platform", network, walletId, change: { domain: "platformAddresses" } } as never);
    }
  }, pool);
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
