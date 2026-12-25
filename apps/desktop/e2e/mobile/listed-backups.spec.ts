import { expect, test, type Page } from "./base";
import { FIXTURE_PASSPHRASE } from "../../src/fixture/scenarios";
import { FIXTURE_BACKUP_DIR } from "../../src/fixture/settings";
import { fixtureUrl } from "../helpers";
import { fromMore, horizontalOverflow, openPhone, protectWallet, settle } from "./phone";

// A phone's automatic backups: nobody reaches the app's folder there, so the list itself restores a wallet that
// was removed and saves a copy outside the app (screens/settings/ListedBackups.tsx).

const GONE = "9f3c61d2".padEnd(64, "0");
/** As long as a wallet's name may be, with nowhere to break. */
const LONG = "W".repeat(64);
const rows = (page: Page) => page.getByTestId("listed-backup");
const sheet = (page: Page) => page.getByTestId("listed-backup-sheet");
/** Each row says its wallet whole, inside the row. */
const namesWhole = async (page: Page, wallet: string) => {
  const row = rows(page).filter({ hasText: wallet }).first();
  await expect(row).toBeVisible();
  expect(
    await row.evaluate((el, name) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      let seen = "";
      while (walker.nextNode()) {
        for (let p = walker.currentNode.parentElement!; p !== el; p = p.parentElement!) if (p.scrollWidth > p.clientWidth + 1 && getComputedStyle(p).overflowX !== "visible") return `cut: ${p.textContent}`;
        range.selectNodeContents(walker.currentNode);
        const text = range.getBoundingClientRect();
        if (text.left < box.left || text.right > box.right || text.top < box.top || text.bottom > box.bottom) return `outside: ${walker.currentNode.textContent}`;
        seen += walker.currentNode.textContent;
      }
      return seen.includes(name) ? "" : seen;
    }, wallet),
  ).toBe("");
};
const calls = (page: Page, name: string) => page.evaluate((n) => window.__dwFixture!.calls.filter((c) => c === n).length, name);

/** One backup in the app's own folder, of a wallet that is not in the app; made two days ago under `passphrase`. */
const keepOfRemoved = (page: Page, passphrase = "from then") =>
  page.evaluate(
    ([walletId, pass, dir]) => {
      const { world } = window.__dwFixture!;
      const { settings } = world;
      const at = `${dir}/${walletId}.2026-10-04-09-00.dwbackup`;
      const createdAt = Math.floor(window.__dwFixture!.now.getTime() / 1000) - 2 * 86_400;
      settings.backups.push({ path: at, walletId, createdAt, sizeBytes: 3_190, automatic: true, shared: null });
      settings.files[at] = {
        info: { kind: "dwBackup", network: world.launch.network, walletCount: 1, createdAt, formatVersion: 2 } as never,
        passphrase: pass,
        wallets: [{ walletId, name: "Savings", phrase: "the keys of a file", hasMnemonic: false }],
      };
    },
    [GONE, passphrase, FIXTURE_BACKUP_DIR] as const,
  );

test("a removed wallet comes back from the list, with the passphrase it had then", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await keepOfRemoved(page);
  await fromMore(page, "settings-backups");
  await namesWhole(page, "Removed wallet 9f3c61d2");
  await rows(page).filter({ hasText: "Removed wallet 9f3c61d2" }).tap();
  await expect(sheet(page)).toContainText("Backup of Removed wallet 9f3c61d2");
  await expect(page.getByTestId("listed-backup-made")).toHaveText(/^Made .+ at .+ on Testnet\.$/);
  await expect(page.getByTestId("listed-backup-present")).toHaveCount(0);
  await page.getByTestId("listed-backup-restore").tap();

  await page.getByTestId("settings-import-passphrase").fill(FIXTURE_PASSPHRASE);
  await page.getByTestId("settings-import-run").tap();
  await expect(page.getByTestId("settings-import-error")).toHaveText(/^This passphrase doesn't open the backup\. Try the wallet's last passphrase/);
  await page.getByTestId("settings-import-passphrase").fill("from then");
  await page.getByTestId("settings-import-run").tap();
  await expect(page.getByTestId("settings-import-done-0")).toBeVisible();
  // It has no phrase, and its backup lies inside the app only: Home goes on asking to keep it.
  await expect(page.getByTestId("settings-import-keep-file")).toHaveText("This wallet's backup is only inside the app and goes with it. Save a copy outside the app.");
  await expect(page.getByTestId("settings-import-save-copy")).toBeEnabled();
  await page.getByTestId("settings-import-close").tap();
  expect(await page.evaluate(() => localStorage.getItem("dashwallet.keep-file-read"))).toBeNull();

  await rows(page).filter({ hasText: "Savings" }).tap();
  await expect(page.getByTestId("listed-backup-present")).toHaveText("This wallet is in the app, so there is nothing to restore.");
  await expect(page.getByTestId("listed-backup-restore")).toHaveCount(0);
  await expect(page.getByTestId("listed-backup-save")).toBeEnabled();
});

test("the rows say who made a backup, and an older one of a removed wallet says that a newer one is there", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await keepOfRemoved(page);
  await page.evaluate((walletId) => {
    const { settings } = window.__dwFixture!.world;
    const old = settings.backups.find((b) => b.walletId === walletId)!;
    settings.backups.push({ ...old, path: old.path.replace(/[^/]+$/, "Savings-copy.dwbackup"), createdAt: old.createdAt + 86_400, automatic: false });
  }, GONE);
  await fromMore(page, "settings-backups");
  const gone = rows(page).filter({ hasText: "9f3c61d2" });
  await expect(gone).toHaveCount(2);
  await expect(gone.nth(0)).toContainText("Made by you, ");
  await expect(gone.nth(1)).toContainText("Automatic, ");
  await gone.nth(0).tap();
  await expect(page.getByTestId("listed-backup-restore")).toBeEnabled();
  await expect(page.getByTestId("listed-backup-older")).toHaveCount(0);
  await sheet(page).locator(".sheet-close").tap();
  await gone.nth(1).tap();
  await expect(page.getByTestId("listed-backup-older")).toContainText("A newer backup of this wallet is in the list.");
});

test("a list that can't be read says so, and Remove and Wipe then promise nothing", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await page.evaluate(() => void window.__dwFixture!.fail("backups", "io"));
  await fromMore(page, "settings-backups");
  await expect(page.getByTestId("settings-listed-error")).toBeVisible();
  await fromMore(page, "settings-security");
  await page.getByTestId("settings-wipe").tap();
  await expect(page.getByTestId("settings-wipe-keeps")).toHaveText("Backup files may stay behind.");
});

test("Wipe speaks of backups only where there are some", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await page.evaluate(() => void (window.__dwFixture!.world.settings.backups = []));
  await fromMore(page, "settings-security");
  await page.getByTestId("settings-wipe").tap();
  await page.getByTestId("settings-wipe-sentence").waitFor();
  await settle(page);
  await expect(page.getByTestId("settings-wipe-keeps")).toHaveCount(0);
});

test("too many wrong passphrases are the backup's, with their own wait", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await keepOfRemoved(page);
  await fromMore(page, "settings-backups");
  await rows(page).filter({ hasText: "9f3c61d2" }).tap();
  await page.getByTestId("listed-backup-restore").tap();
  await page.getByTestId("settings-import-passphrase").fill("guess");
  await page.evaluate(() => window.__dwFixture!.fail("restore_backup", "retryAfter"));
  await page.getByTestId("settings-import-run").tap();
  await expect(page.getByTestId("settings-import-error")).toHaveText(/^Too many wrong passphrases for this backup\. Try it again in .+\.$/);
});

test("Back leaves a restore from the list, and picks no other file", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await keepOfRemoved(page);
  await fromMore(page, "settings-backups");
  await rows(page).filter({ hasText: "9f3c61d2" }).tap();
  await page.getByTestId("listed-backup-restore").tap();
  await page.getByTestId("settings-import-back").tap();
  await expect(page.getByTestId("settings-import-file-sheet")).toHaveCount(0);
  expect(await calls(page, "restore_backup")).toBe(0);
});

test("a backup that was damaged since says so and changes nothing", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=passphrase");
  await keepOfRemoved(page);
  await fromMore(page, "settings-backups");
  await rows(page).filter({ hasText: "9f3c61d2" }).tap();
  await page.getByTestId("listed-backup-restore").tap();
  await page.getByTestId("settings-import-passphrase").fill("from then");
  await page.evaluate(() => {
    for (const f of Object.values(window.__dwFixture!.world.settings.files)) if (f.info.kind === "dwBackup") f.wallets = undefined;
  });
  await page.getByTestId("settings-import-run").tap();
  await expect(page.getByTestId("settings-import-error")).toContainText("it is damaged");
  expect(await page.evaluate(() => window.__dwFixture!.world.wallets.length)).toBe(1);
});

for (const [outcome, says, again] of [
  [true, "The backup was saved.", false],
  [null, "Did you save the backup?", true],
  [false, "wasn't saved outside the app", true],
] as const)
  test(`Save a copy hands the backup out and says what is known (${outcome})`, async ({ page }) => {
    await openPhone(page, "funded", "light", "&unlock=passphrase");
    await page.evaluate((o) => void (window.__dwFixture!.world.settings.shareOutcome = o), outcome);
    await fromMore(page, "settings-backups");
    await rows(page).first().tap();
    await page.getByTestId("listed-backup-save").tap();
    await expect(sheet(page)).toContainText(says);
    if (outcome === null) await page.getByTestId("settings-backup-again").tap();
    await expect(page.getByTestId("listed-backup-save")).toHaveCount(again ? 1 : 0);
    expect(await calls(page, "share_backup")).toBe(1);
  });

test("with a PIN, backups from before are there to take, and no card without them", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin");
  await page.evaluate(() => void (window.__dwFixture!.world.settings.backups = []));
  await fromMore(page, "settings-backups");
  await page.getByTestId("settings-phrase-card").waitFor();
  await settle(page);
  await expect(page.getByTestId("settings-listed-backups")).toHaveCount(0);

  await openPhone(page, "funded", "light", "&unlock=pin");
  await keepOfRemoved(page);
  await fromMore(page, "settings-backups");
  await expect(page.getByTestId("settings-listed-backups")).toContainText("Backups in the app");
  await rows(page).filter({ hasText: "9f3c61d2" }).tap();
  await expect(page.getByTestId("listed-backup-restore")).toBeEnabled();
  await expect(page.getByTestId("listed-backup-opens-with")).toContainText("never with the PIN");
});

test("with no wallet left the first screen offers them, only if there are any, and restores one", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openPhone(page, "no-wallet", "light", "&textScale=1.3");
  const toFile = async () => {
    await page.getByTestId("onboarding-advanced").tap();
    await page.getByTestId("onboarding-restore-file").tap();
    await page.getByTestId("restore-file-choose").waitFor();
    await settle(page);
  };
  await toFile();
  await expect(page.getByTestId("restore-file-listed")).toHaveCount(0);

  await openPhone(page, "no-wallet", "light", "&textScale=1.3");
  await keepOfRemoved(page);
  for (const id of ["onboarding-create", "onboarding-restore"]) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
  await toFile();
  await expect(page.getByTestId("restore-file-choose")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("restore-file-listed")).toContainText("Backups on this device");
  expect(await horizontalOverflow(page)).toEqual([]);
  await namesWhole(page, "Removed wallet 9f3c61d2");
  await rows(page).tap();
  await expect(page.getByTestId("restore-file-kind")).toHaveText("Backup of Removed wallet 9f3c61d2");
  await expect(page.getByTestId("restore-file-made")).toHaveText(/^Made .+ on Testnet\.$/);
  await expect(page.getByTestId("restore-file-chosen")).toHaveCount(0);
  await page.getByTestId("restore-file-passphrase").fill("from then");
  await page.getByTestId("restore-file-restore").tap();
  await protectWallet(page);
  await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.wallets.map((w) => w.summary.walletId))).toEqual([GONE]);
});

test("a tablet opens the same sheet from its list", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(fixtureUrl("funded", "light", "&device=ios&unlock=passphrase"));
  await page.getByTestId("hero").waitFor();
  await page.evaluate((name) => {
    const { world, emit } = window.__dwFixture!;
    const { summary } = world.wallets[0];
    summary.name = summary.customName = name;
    emit({ kind: "walletLoadChanged", network: world.launch.network.dirName, walletId: summary.walletId, loaded: true });
  }, LONG);
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "settings" }));
  await keepOfRemoved(page);
  await page.getByText("Backups", { exact: true }).first().click();
  await namesWhole(page, LONG);
  await namesWhole(page, "Removed wallet 9f3c61d2");
  await rows(page).filter({ hasText: "9f3c61d2" }).click();
  await expect(page.getByTestId("listed-backup-save")).toBeVisible();
});
