import { expect, test, type Locator, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { fromMore, openPhone, settle } from "./phone";

// Tools, the marketplace and masternode keys on a phone (audit C-47 … C-54): each test is the
// audit's own measurement.

const box = async (l: Locator) => (await l.boundingBox())!;
const lineHeight = (l: Locator) => l.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));

async function tool(page: Page, tab: string, ready: string, scenario = "funded") {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await openPhone(page, scenario);
  await fromMore(page, `tools-${tab}`);
  await page.getByTestId(ready).first().waitFor();
  await settle(page);
}

test("Information: the block hash is one line with a copy button; heights have separators (C-47)", async ({ page }) => {
  await tool(page, "information", "tools-information");
  const chain = page.getByTestId("information-block-chain");
  await expect(chain).toContainText(/\d,\d{3},\d{3}/);
  const hash = chain.locator(".address-line");
  await expect(hash).toHaveCount(1);
  expect((await box(hash)).height).toBeLessThanOrEqual((await lineHeight(hash)) + 1);
  await expect(chain.locator(".copy-button")).toHaveCount(1);
});

test("a tool's group title is the small header above its card, as in Settings; Peers repeats no title (C-48)", async ({ page }) => {
  await tool(page, "information", "tools-information");
  for (const id of ["information-general", "information-network"]) {
    const title = page.getByTestId(id).locator(".ph-group-title");
    const card = page.getByTestId(id).locator(".tool-card");
    expect((await box(title)).y + (await box(title)).height).toBeLessThanOrEqual((await box(card)).y);
    expect(await title.evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight])).toEqual(["13px", "500"]);
  }
  await fromMore(page, "tools-peers");
  await page.getByTestId("peers-table").waitFor();
  await expect(page.getByTestId("peers-card").locator(".ph-group-title")).toHaveCount(0);
});

test("Sign/Verify: Sign is the full-width primary, Clear the quieter secondary under it, both 44 pt or more (C-49)", async ({ page }) => {
  await tool(page, "signVerify", "tools-signVerify");
  const sign = await box(page.getByTestId("sign-sign"));
  const card = await box(page.getByTestId("sign-card").locator(".tool-card"));
  expect(sign.width).toBeGreaterThanOrEqual(card.width - 2 * 16 - 1);
  expect(sign.height).toBeGreaterThanOrEqual(44);
  expect((await box(page.getByTestId("sign-clear"))).height).toBeGreaterThanOrEqual(44);
  // Enabled or not, the primary keeps the primary's fill; the secondary is the tinted one, under it.
  const fill = (id: string) => page.getByTestId(id).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await fill("sign-sign")).not.toBe(await fill("sign-clear"));
  expect((await box(page.getByTestId("sign-clear"))).y).toBeGreaterThan(sign.y + sign.height - 1);
});

test("Coin Selection's dates read as the app's dates (C-50)", async ({ page }) => {
  await tool(page, "coinSelection", "coin-table");
  const text = await page.getByTestId("coin-table").innerText();
  expect(text).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{2}/);
  expect(text).toMatch(/[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}/);
});

test("Coin selection states every coin exactly, with its unit, in figures that line up; a change coin says so once (C2-35)", async ({ page }) => {
  await tool(page, "coinSelection", "coin-table");
  const titles = page.getByTestId("coin-table").locator(".data-list-title .coin-amount-exact");
  expect(await titles.count()).toBeGreaterThan(2);
  for (const title of await titles.all()) {
    await expect(title).toHaveText(/^\d[\d,]*\.\d{8}\s*t?DASH$/);
    expect(await title.evaluate((e) => getComputedStyle(e).fontVariantNumeric)).toContain("tabular-nums");
  }
  for (const total of await page.locator(".coin-group-total .coin-amount-exact").all()) await expect(total).toHaveText(/^\d[\d,]*\.\d{8}\s*t?DASH$/);
  const subtitles = await page.getByTestId("coin-table").locator(".data-list-subtitle").allInnerTexts();
  expect(subtitles.filter((s) => /change/i.test(s)).length).toBeGreaterThan(0);
  for (const s of subtitles) expect(s).not.toMatch(/\(change\)/);
});

test("Repair's rescan start is one value row that opens its choices (C-51)", async ({ page }) => {
  await tool(page, "repair", "repair-rescan-choices");
  await expect(page.getByTestId("repair-rescan-choices").locator('input[type="radio"]')).toHaveCount(0);
  await page.getByTestId("repair-from").tap();
  await page.getByTestId("repair-from-sheet").waitFor();
  await page.getByTestId("repair-from-year").tap();
  await expect(page.getByTestId("repair-from")).toContainText("year");
});

test("Console's log is as tall as what it holds; a loaded PSBT keeps each address on one line (C-52)", async ({ page }) => {
  await tool(page, "console", "console-log");
  const log = page.getByTestId("console-log");
  const fill = await log.evaluate((e) => e.scrollHeight - [...e.children].reduce((h, c) => h + c.getBoundingClientRect().height, 0));
  expect(fill).toBeLessThanOrEqual(60);
  await fromMore(page, "tools-psbt");
  await page.getByTestId("psbt-paste").fill(Buffer.from("psbt\xffunsigned", "latin1").toString("base64"));
  await page.getByTestId("psbt-load-text").tap();
  await page.getByTestId("psbt-lines").waitFor();
  const lines = page.getByTestId("psbt-lines").locator(".address-line");
  expect(await lines.count()).toBeGreaterThan(0);
  for (const l of await lines.all()) expect((await box(l)).height).toBeLessThanOrEqual((await lineHeight(l)) + 1);
  await expect(page.getByTestId("psbt-lines").locator("..").locator(".psbt-footer > .dash-button-filledBlue")).toHaveCount(1);
});

test("the marketplace's view switch runs the width, its segments equal (C-53)", async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await openPhone(page, "dashpay-registered");
  await fromMore(page, "marketplace");
  const view = page.getByTestId("marketplace-view");
  await view.waitFor();
  await settle(page);
  const search = await box(page.getByTestId("marketplace-search"));
  const v = await box(view);
  expect(Math.abs(v.width - search.width)).toBeLessThanOrEqual(48);
  const widths = await view.locator(".segment").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
});

test("masternode keys: equal role segments, whole rows with a chevron, Reveal full width without an ellipsis (C-54)", async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await openPhone(page, "mn-list");
  await fromMore(page, "masternodes");
  await page.getByTestId("mn-page-more").tap();
  await page.getByRole("menuitem", { name: /Masternode keys/ }).tap();
  await page.getByTestId("mn-keys").waitFor();
  await settle(page);
  const widths = await page.getByTestId("mn-keys-roles").locator(".segment").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  const row = await box(page.getByTestId("mn-key-0"));
  const show = await box(page.getByTestId("mn-key-0-show"));
  expect(show.width).toBeGreaterThanOrEqual(row.width - 1);
  await expect(page.getByTestId("mn-key-0-show").locator(".ph-item-chevron")).toBeVisible();
  await page.getByTestId("mn-key-0-show").tap();
  const reveal = page.getByTestId("mn-key-0-reveal");
  await reveal.waitFor();
  await expect(reveal).not.toHaveText(/…|\.\.\.$/);
  // As wide as the panel's own column.
  const room = await reveal.evaluate((e) => e.parentElement!.clientWidth - parseFloat(getComputedStyle(e.parentElement!).paddingLeft) - parseFloat(getComputedStyle(e.parentElement!).paddingRight));
  expect((await box(reveal)).width).toBeGreaterThanOrEqual(room - 1);
});

test("Send's Address book picker: titled by the row that opened it, on one line, over the one 44 pt search (C2-44)", async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await openPhone(page, "funded");
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").tap();
  await page.getByTestId("pay-shortcut-address-book").tap();
  await page.getByTestId("address-book-picker").waitFor();
  await settle(page);
  const title = page.locator("#address-book-picker-title");
  await expect(title).toHaveText("Address book");
  const lines = await title.evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
  expect(Math.round(lines)).toBe(1);
  const search = (await page.getByTestId("address-book-search").boundingBox())!;
  expect(search.height).toBeGreaterThanOrEqual(44);
});
