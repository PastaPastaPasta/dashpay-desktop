import { expect, test, type Page } from "./base";
import { openPhone, settle } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";

// A phone's Home while the wallet's recovery phrase was never backed up: a Back up tile takes the first
// shortcut slot, over the user's own first shortcut, and opens the phrase and its check. No sentence, no
// Remind me tomorrow, no Dismiss. Once the phrase is backed up the tile goes, the user's shortcut comes
// back in its place, and nothing else on Home moves. The editor shows the tile but cannot move or replace it.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");
const LANGS = ["en", "es", "pt-BR", "de", "fr", "it", "ru", "tr", "zh-Hans", "ja", "ko", "ar"] as const;
const tile = (page: Page) => page.getByTestId("shortcut-phrase-backup");

/** Every box on Home that could move, by a name that stays the same while the first slot changes. */
async function homeBoxes(page: Page) {
  return page.evaluate(() => {
    const out: Record<string, number[]> = {};
    const put = (name: string, el: Element | null) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      out[name] = [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 2) / 2);
    };
    put("page", document.querySelector(".page-overview"));
    put("hero", document.querySelector('[data-testid="hero"]'));
    put("card", document.querySelector('[data-testid="shortcut-card"]'));
    document.querySelectorAll('[data-testid="shortcut-card"] .shortcut-item').forEach((el, i) => {
      put(`slot-${i}`, el);
      put(`slot-${i}-icon`, el.querySelector(".shortcut-icon"));
    });
    document.querySelectorAll('[data-testid="home-notices"] > *').forEach((el, i) => put(`notice-${i}`, el));
    document.querySelectorAll(".page-overview .tx-row").forEach((el, i) => i < 6 && put(`row-${i}`, el));
    put("tabs", document.querySelector(".tab-bar"));
    out.scroll = [Math.round(document.scrollingElement?.scrollTop ?? 0)];
    return out;
  });
}

/** Backs up the phrase from the tile: the PIN, the words, the check. */
async function backUp(page: Page) {
  await tile(page).tap();
  await enterPin(page, "recovery-passphrase-pin", PIN);
  const words = await page.getByTestId("recovery-words").locator(".phrase-word").allTextContents();
  await page.getByTestId("recovery-continue").tap();
  for (const slot of await page.getByTestId("verify-slot").all()) {
    const n = Number((await slot.locator(".verify-slot-label").textContent())!.replace(/\D/g, ""));
    await page.getByTestId("verify-chip").filter({ hasText: new RegExp(`^${words[n - 1].trim()}$`) }).first().tap();
  }
  await expect(page.getByTestId("recovery-phrase")).toHaveCount(0);
}

/** Makes the fixture's wallet one whose funds a phrase does not restore, and opens it again. */
async function asFileWallet(page: Page, kind: "no phrase" | "Dash Core address ranges" | "raised lookahead" = "no phrase") {
  await page.getByTestId("hero").waitFor();
  await page.evaluate((k) => {
    const w = window.__dwFixture!.world.wallets[0];
    w.summary = { ...w.summary, ...(k === "no phrase" ? { hasMnemonic: false } : k === "Dash Core address ranges" ? { legacyIssued: true } : { raisedLookahead: true }) };
    (window as unknown as { b?: true }).b = true;
    window.__dwFixture!.relaunch();
  }, kind);
  await page.waitForFunction(() => !(window as unknown as { b?: true }).b && !!document.querySelector('[data-testid="hero"]'));
}

for (const kind of ["phrase", "file"] as const)
  for (const lang of LANGS)
  test(`the ${kind} Back up tile's title is one line in the tile's box at 360×640 and text ×1.3 (${lang})`, async ({ page }, info) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openPhone(page, "funded", "light", `${kind === "phrase" ? "&backup=pending" : ""}&textScale=1.3${lang === "en" ? "" : `&lang=${lang}`}`, os(info.project.name));
    if (kind === "file") await asFileWallet(page);
    await page.getByTestId(`shortcut-${kind}-backup`).waitFor();
    await settle(page);
    const m = await page.evaluate(() => {
      const items = [...document.querySelectorAll<HTMLElement>('[data-testid="shortcut-card"] .shortcut-item')];
      const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { width: Math.round(r.width * 2) / 2, height: Math.round(r.height * 2) / 2 };
      };
      const title = items[0].querySelector<HTMLElement>(".shortcut-title")!;
      const range = document.createRange();
      range.selectNodeContents(title);
      const half = parseFloat(getComputedStyle(title).fontSize) / 2;
      const bottoms = [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.bottom).sort((a, b) => a - b);
      return {
        first: items[0].dataset.testid,
        text: title.textContent,
        lines: bottoms.filter((b, i) => i === 0 || b - bottoms[i - 1] > half).length,
        inside: range.getBoundingClientRect().left >= items[0].getBoundingClientRect().left - 0.5 && range.getBoundingClientRect().right <= items[0].getBoundingClientRect().right + 0.5,
        cut: title.scrollWidth > title.clientWidth + 1,
        tile: box(items[0]),
        others: items.slice(1).map(box),
      };
    });
    expect(m.first).toBe(`shortcut-${kind}-backup`);
    expect(m.lines, `"${m.text}"`).toBe(1);
    expect(m.inside, `"${m.text}"`).toBe(true);
    expect(m.cut, `"${m.text}"`).toBe(false);
    for (const other of m.others) expect(m.tile).toEqual(other);
  });

test("the tile opens the phrase; once it is backed up the user's first shortcut is back and nothing else on Home moved", async ({ page }) => {
  await openPhone(page, "funded", "light", "&backup=pending");
  await tile(page).waitFor();
  await expect(page.getByTestId("home-backup-reminder")).toHaveCount(0);
  await expect(page.getByTestId("home-phrase-backup")).toHaveCount(0);
  await expect(page.getByTestId("shortcut-receive")).toHaveCount(0);
  await expect(tile(page)).toHaveText("Back up");
  // Receive, under the tile, is in the Money button meanwhile.
  await page.getByTestId("tab-money").tap();
  await page.getByTestId("money-receive").tap();
  await page.getByTestId("receive-qr").waitFor();
  await page.getByTestId("compact-back").tap();
  await tile(page).waitFor();
  await settle(page);
  const before = await homeBoxes(page);
  await backUp(page);
  const first = page.locator('[data-testid="shortcut-card"] .shortcut-item').first();
  await expect(first).toHaveAttribute("data-testid", "shortcut-receive");
  await expect(tile(page)).toHaveCount(0);
  // The shortcut that comes back fades in; nothing else on Home animates.
  await expect(first).toHaveAttribute("data-returning", "true");
  await settle(page);
  const after = await homeBoxes(page);
  expect(after).toEqual(before);
});

test("the editor shows the tile in the first slot and changes only the slots after it; the covered shortcut stays saved", async ({ page }) => {
  await openPhone(page, "funded", "light", "&backup=pending");
  await tile(page).waitFor();
  // The bar's Edit button, by keyboard: it opens the editor at the first slot, which the tile holds.
  await page.getByTestId("shortcut-edit").focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("shortcut-editor").waitFor();
  const slot0 = page.getByTestId("shortcut-slot-0");
  await expect(slot0).toBeDisabled();
  await expect(slot0).toContainText("Back up");
  await expect(page.getByTestId("shortcut-slot-1")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("shortcut-move-left")).toBeDisabled();
  // Receive, under the tile, cannot be taken from it; another choice fills the chosen slot.
  await expect(page.getByTestId("shortcut-choice-receive")).toBeDisabled();
  await page.getByTestId("shortcut-choice-activity").tap();
  await expect(page.getByTestId("shortcut-slot-1")).toContainText("Activity");
  await expect(slot0).toContainText("Back up");
  const saved = () => page.evaluate(() => Object.values(window.__dwFixture!.world.settings.ui.homeShortcuts ?? {})[0]);
  await expect.poll(saved).toEqual(["receive", "activity", "scan", "transfer"]);
  await page.getByTestId("shortcut-editor-done").tap();
  await expect(page.getByTestId("shortcut-editor")).toHaveCount(0);
  await backUp(page);
  await expect(page.locator('[data-testid="shortcut-card"] .shortcut-item').first()).toHaveAttribute("data-testid", "shortcut-receive");
  await expect(page.getByTestId("shortcut-activity")).toBeVisible();
});

test("a wallet restored from its phrase has no tile, and the user's first shortcut is first", async ({ page }) => {
  await openPhone(page, "funded");
  await page.getByTestId("hero").waitFor();
  await settle(page);
  await expect(tile(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="shortcut-card"] .shortcut-item').first()).toHaveAttribute("data-testid", "shortcut-receive");
});

test("a wallet with an extra word: the phrase says the word is needed too, and the page never holds the word", async ({ page }) => {
  await openPhone(page, "funded", "light", "&backup=pending");
  await tile(page).waitFor();
  const word = "fixture-extra-word";
  await page.evaluate((w) => {
    const world = window.__dwFixture!.world;
    world.bip39Passphrases = { [world.wallets[0].summary.walletId]: w };
  }, word);
  await tile(page).tap();
  await enterPin(page, "recovery-passphrase-pin", PIN);
  await page.getByTestId("recovery-words").waitFor();
  await expect(page.getByTestId("recovery-bip39")).toHaveText("This wallet also needs your extra word. You need it with your recovery phrase to restore the wallet.");
  expect(await page.evaluate((w) => document.documentElement.outerHTML.includes(w), word)).toBe(false);
});

for (const kind of ["no phrase", "Dash Core address ranges", "raised lookahead"] as const)
  test(`a wallet whose funds a phrase does not restore (${kind}): a Back up tile opens Settings ▸ Backups, until a backup file is made`, async ({ page }) => {
    await openPhone(page, "funded");
    await asFileWallet(page, kind);
    const file = page.getByTestId("shortcut-file-backup");
    await expect(file).toHaveText("Back up");
    await expect(page.locator('[data-testid="shortcut-card"] .shortcut-item').first()).toHaveAttribute("data-testid", "shortcut-file-backup");
    await expect(page.getByTestId("home-backup-reminder")).toHaveCount(0);
    await file.tap();
    await expect(page.getByTestId("settings-backup")).toBeVisible();
    await page.evaluate(() => {
      const id = window.__dwFixture!.world.wallets[0].summary.walletId;
      localStorage.setItem("dashwallet.backup-reminders", JSON.stringify({ [id]: { fundedAt: 1, backedUp: true } }));
    });
    await page.evaluate(() => {
      (window as unknown as { b?: true }).b = true;
      window.__dwFixture!.relaunch();
    });
    await page.waitForFunction(() => !(window as unknown as { b?: true }).b && !!document.querySelector('[data-testid="hero"]'));
    await expect(file).toHaveCount(0);
    await expect(page.locator('[data-testid="shortcut-card"] .shortcut-item').first()).toHaveAttribute("data-testid", "shortcut-receive");
  });
