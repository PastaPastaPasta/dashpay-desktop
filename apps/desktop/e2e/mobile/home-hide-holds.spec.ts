import { expect, test, type Page } from "./base";
import { openPhone, settle, tab, tapPin } from "./phone";

// Hiding a phone's balances changes figures only: the card lists the rows it lists with them shown,
// keeps every caption and line with its figures masked, and moves nothing in it or under it in any
// frame. Each figure leaving fades out over the one arriving (120 ms); the leaving copy is out of the
// accessibility tree and gone at its end, and lock, leaving the app or reduced motion swap at once.

const eye = (page: Page) => page.getByTestId("compact-discreet");

/** Where the parts of a phone's figures sit: no digit may be in them while hidden. */
const FIGURES = ".hero-amount, .hero-sub, .breakdown-amounts, .breakdown-subtitle";

type Frame = { t: number; rows: string; boxes: number[]; leaving: number; digits: boolean };

/** One record per painted frame (read in a task after it), from now until `stopFrames`: the card's
 * rows, the boxes of the card, its rows and everything on Home after it, the copies leaving, and
 * whether a digit is drawn in a figure. Every attribute change of a leaving copy is seen too. */
async function startFrames(page: Page) {
  await page.evaluate((figures) => {
    const w = window as unknown as { __frames: Frame[]; __on: boolean; __leavingSeen: boolean };
    type Frame = { t: number; rows: string; boxes: number[]; leaving: number; digits: boolean };
    w.__frames = [];
    w.__on = true;
    w.__leavingSeen = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="hide-leaving"]')) w.__leavingSeen = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
    const read = () => {
      const hero = document.querySelector<HTMLElement>('[data-testid="hero"]');
      if (!hero) return;
      const cells = [...hero.querySelectorAll<HTMLElement>(".breakdown-cell")];
      const page = hero.closest<HTMLElement>(".page-overview") ?? document.body;
      const after = [...page.querySelectorAll<HTMLElement>(":scope > *, .hero-band > *")].filter((el) => hero.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && !hero.contains(el));
      const boxes = [hero, ...cells, ...after].flatMap((el) => {
        const r = el.getBoundingClientRect();
        return [r.top, r.height];
      });
      const digits = [...hero.querySelectorAll<HTMLElement>(figures)].some((el) => /\d/.test(el.textContent ?? ""));
      w.__frames.push({ t: performance.now(), rows: cells.map((c) => c.dataset.testid).join(","), boxes, leaving: hero.querySelectorAll('[data-testid="hide-leaving"]').length, digits });
    };
    const tick = () =>
      requestAnimationFrame(() =>
        setTimeout(() => {
          if (!w.__on) return;
          read();
          tick();
        }, 0),
      );
    read();
    tick();
  }, FIGURES);
}

async function stopFrames(page: Page) {
  await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForTimeout(50);
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __on: boolean; __leavingSeen: boolean };
    w.__on = false;
    return { frames: w.__frames, leavingSeen: w.__leavingSeen };
  });
}

/** Every frame: the same rows, and the card, each row and everything after the card where they were. */
function holdsStill(frames: Frame[]) {
  const first = frames[0];
  for (const f of frames) {
    expect(f.rows, JSON.stringify(frames.map((x) => x.rows))).toBe(first.rows);
    expect(f.boxes.length).toBe(first.boxes.length);
    f.boxes.forEach((v, i) => expect(Math.abs(v - first.boxes[i]), `box ${i}: ${JSON.stringify(frames.map((x) => x.boxes[i]))}`).toBeLessThanOrEqual(0.5));
  }
}

/** No digit of the card's figures in the card, the bar or the accessibility tree. */
async function noFigures(page: Page, shownTexts: string[]) {
  const hero = page.getByTestId("hero");
  const where = await page.evaluate((figures) => {
    const hero = document.querySelector<HTMLElement>('[data-testid="hero"]');
    return { parts: hero ? [...hero.querySelectorAll<HTMLElement>(figures)].map((el) => el.textContent ?? "") : [], card: hero?.textContent ?? "", bar: document.querySelector('[data-testid="compact-topbar"]')?.textContent ?? "" };
  }, FIGURES);
  for (const part of where.parts) expect(part, "a figure part").not.toMatch(/\d/);
  const tree = (await hero.count()) ? await hero.ariaSnapshot() : "";
  for (const text of shownTexts) {
    expect(where.card, `card holds ${text}`).not.toContain(text);
    expect(where.bar, `bar holds ${text}`).not.toContain(text);
    expect(tree, `tree holds ${text}`).not.toContain(text);
  }
}

/** Home's card drawn and at rest: its rows the same for half a second. */
async function ready(page: Page) {
  await page.getByTestId("hero").waitFor();
  await settle(page);
  const rows = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="hero"] .breakdown-cell, [data-testid="hero"] .breakdown-room')].map((c) => c.dataset.testid ?? "room").join(","));
  let last = await rows();
  for (let still = 0; still < 5; ) {
    await page.waitForTimeout(100);
    const now = await rows();
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/** The figures the card shows now (to look for once hidden). */
const shownFigures = (page: Page) =>
  page.evaluate(() => {
    const hero = document.querySelector<HTMLElement>('[data-testid="hero"]')!;
    return [...hero.querySelectorAll<HTMLElement>(".hero-amount .amount, .breakdown-amounts .amount, .breakdown-subtitle, .hero-sub")]
      .flatMap((el) => (el.textContent ?? "").match(/\d[\d.,]*\d|\d/g) ?? [])
      .filter((x) => x.length >= 3);
  });

async function toggleAndHold(page: Page, hide: boolean) {
  await startFrames(page);
  await eye(page).tap();
  const run = await stopFrames(page);
  await expect(eye(page)).toHaveAttribute("aria-pressed", String(hide));
  holdsStill(run.frames);
  expect(run.leavingSeen, "a figure faded").toBe(true);
  return run;
}

for (const [name, size, extra] of [
  ["360 × 640", { width: 360, height: 640 }, ""],
  ["360 × 640, text ×1.3", { width: 360, height: 640 }, "&textScale=1.3"],
  ["390 × 844", { width: 390, height: 844 }, ""],
] as const)
  for (const theme of ["light", "dark"] as const)
    test(`${name}, ${theme}: hiding and showing the balances moves nothing in any frame; hidden, no figure is left`, async ({ page }) => {
      await page.setViewportSize(size);
      await openPhone(page, "shielded-syncing-pending", theme, extra);
      await ready(page);
      await expect(page.getByTestId("breakdown-core")).toContainText("pending");
      const figures = await shownFigures(page);
      expect(figures.length).toBeGreaterThan(2);
      await toggleAndHold(page, true);
      await noFigures(page, figures);
      await expect(page.getByTestId("breakdown-core")).toContainText("pending");
      await toggleAndHold(page, false);
      await expect(page.getByTestId("hero-amount")).toContainText(figures[0]);
    });

// Each state of the card, on every kind of wallet: the rows hidden are the rows shown.
for (const [scenario, extra] of [
  ["funded-shielded-zero", ""],
  ["fiat-testnet-dash-only", ""],
  ["fiat-testnet-home-rows", ""],
  ["two-step-moving", ""],
  ["platform-send-pending", ""],
  ["catching-up-pending-payment", ""],
  ["sync-one-behind", ""],
  ["shielded-syncing", ""],
  ["coinjoin-enabled", ""],
  ["empty", ""],
  ["funded", "&unlock=pin"],
  ["funded", "&unlock=device"],
  ["funded", "&unlock=passphrase"],
] as const)
  test(`${scenario}${extra}: hidden, the card keeps its rows and every box, frame by frame`, async ({ page }) => {
    await openPhone(page, scenario, "light", extra);
    await ready(page);
    const figures = await shownFigures(page);
    await toggleAndHold(page, true);
    await noFigures(page, figures);
    await toggleAndHold(page, false);
  });

test("a pool arriving or emptying while hidden changes the rows as it would shown, on the same read", async ({ page }) => {
  const rows = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="hero"] .breakdown-cell')].map((c) => c.dataset.testid).join(","));
  const shielded = (balance: string) =>
    page.evaluate((balance) => {
      const f = window.__dwFixture!;
      f.world.pending.shielded!.balance = balance;
      f.emit({ kind: "platform", network: "testnet", walletId: f.world.wallets[0].summary.walletId, change: { domain: "shielded" } } as never);
    }, balance);
  const seen: Record<string, string[]> = {};
  for (const hidden of [false, true]) {
    await openPhone(page, "fiat-testnet-dash-only");
    await ready(page);
    if (hidden) await eye(page).tap();
    const steps = [await rows()];
    await shielded("125000000000");
    await expect(page.getByTestId("breakdown-shielded")).toBeVisible();
    await ready(page);
    steps.push(await rows());
    await shielded("0");
    await expect.poll(() => page.getByTestId("breakdown-shielded").innerText()).not.toMatch(/1[.,]25/);
    await ready(page);
    steps.push(await rows());
    seen[String(hidden)] = steps;
  }
  expect(seen.true).toEqual(seen.false);
  expect(seen.true[0]).toBe("");
});

for (const [what, leave] of [
  ["locking", (page: Page) => page.evaluate(() => void window.__dwFixture!.shellCommand({ kind: "lock" }))],
  ["leaving the app", (page: Page) => page.evaluate(() => window.__dwFixture!.shellEvent({ kind: "presence", state: "away" } as never))],
] as const)
  test(`${what} mid-fade drops the leaving figures at once`, async ({ page }) => {
    await openPhone(page, "shielded-syncing-pending");
    await ready(page);
    const figures = await shownFigures(page);
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-testid="compact-discreet"]')!.click());
    await expect(page.locator('[data-testid="hide-leaving"]').first()).toBeAttached();
    await leave(page);
    await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0, { timeout: 100 });
    await noFigures(page, figures);
  });

test("Home drawn again hidden (a tab away and back, a lock and unlock, another wallet) never draws a digit first", async ({ page }) => {
  await openPhone(page, "two-wallets");
  await ready(page);
  await eye(page).tap();
  await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0);
  const back = async (go: () => Promise<void>) => {
    await startFrames(page);
    await go();
    await page.getByTestId("hero").waitFor();
    await settle(page);
    const run = await stopFrames(page);
    expect(run.frames.filter((f) => f.digits), JSON.stringify(run.frames.map((f) => f.digits))).toEqual([]);
    expect(run.leavingSeen).toBe(false);
  };
  await back(async () => {
    await tab(page, "activity");
    await tab(page, "home");
  });
  await back(async () => {
    await page.getByTestId("toolbar-wallet-picker").tap();
    await page.getByTestId(`toolbar-wallet-option-${"b2".repeat(4)}`).tap();
  });
  await back(async () => {
    await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
    await page.getByTestId("lock-screen").waitFor();
    await page.getByTestId("lock-pin-keys").waitFor();
    await tapPin(page, "lock-pin");
  });
  await expect(eye(page)).toHaveAttribute("aria-pressed", "true");
});

test("the names follow at once; reduced motion swaps at once; two presses in one task end shown", async ({ page }) => {
  await openPhone(page, "shielded-syncing-pending");
  await ready(page);
  const figures = await shownFigures(page);
  const right = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="compact-discreet"]')!.click();
    await new Promise<void>((done) => queueMicrotask(done));
    const amount = document.querySelector<HTMLElement>('[data-testid="hero-amount"]')!;
    const live = [...amount.querySelectorAll<HTMLElement>(".hide-layer:not([aria-hidden])")].map((el) => el.textContent ?? "").join("");
    return { live, eye: document.querySelector('[data-testid="compact-discreet"]')!.getAttribute("aria-pressed") };
  });
  expect(right.eye).toBe("true");
  expect(right.live).not.toMatch(/\d/);
  await expect(page.getByTestId("hero-amount")).not.toContainText(figures[0], { timeout: 1_000 });
  await noFigures(page, figures);
  await eye(page).tap();
  await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await stopAfter(page, () => eye(page).tap());
  expect(reduced.leavingSeen).toBe(false);
  holdsStill(reduced.frames);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(eye(page)).toHaveAttribute("aria-pressed", "true");
  await eye(page).tap();
  await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0);
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="compact-discreet"]')!;
    button.click();
    button.click();
  });
  await expect(eye(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[data-testid="hide-leaving"]')).toHaveCount(0);
  await expect(page.getByTestId("hero-amount")).toContainText(figures[0]);
  await expect(page.locator(".hero-amount .hide-layer")).toHaveCount(1);
});

async function stopAfter(page: Page, act: () => Promise<void>) {
  await startFrames(page);
  await act();
  return stopFrames(page);
}
