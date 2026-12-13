import { expect, test, type Locator, type Page } from "@playwright/test";
import { FIXTURE_NOW } from "../../src/fixture/wallet";
import { deliverConnect, quoted } from "../connect";
import { armed, openTransfer, type TransferRoute } from "../helpers";
import { fromMore, openPhone, settle, tab, tapPin } from "./phone";
import { enterPin, FIXTURE_PIN_DIGITS as PIN } from "./pin";
import { expectOnePad } from "./geometry";
import { expectWhole } from "./reach";

// A grant step that draws a PIN pad in a sheet (screens/tools/common.tsx GrantInPlace) takes the
// sheet's place: on a PIN wallet without its biometric, for every sheet that hosts one, the pad and
// the step's Cancel are whole on screen and under nothing at the three phone sizes and both text
// scales; the sheet keeps its height while the step shows; nothing is authorised before the last
// digit and one grant after it; Cancel brings the review back as it was. Pay's own review
// (`pay-confirm-pin`) is the reference.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const SHIELDED = "tdash1zq0k8yv6m2e3x9n4c5w7a8s0d2f4g6h8j0k2l4m6n8p0q2r4s6t8u0v2w4x6y8z0a2c4e6g8j0m2";
const PLATFORM = "tdash1kq7r3m9x2v5c8n4z6w0e2t4y6u8p0s2a4d6f8h";

type Os = "ios" | "android";
const CASES = [
  { project: "iphone-webkit", w: 390, h: 844, extra: "&safeTop=47&safeBottom=34", os: "ios" as Os },
  { project: "iphone-webkit", w: 375, h: 667, extra: "&safeTop=20", os: "ios" as Os },
  { project: "android-chromium", w: 360, h: 740, extra: "&safeTop=24&safeBottom=16", os: "android" as Os },
];
const SCALES = [1, 1.3];

/** The confirming press: the sheet's height and its body's scroll are noted just before it. */
async function press(target: Locator) {
  await expect(target).toBeVisible({ timeout: 20_000 });
  await armed(target);
  await expect(target).toBeEnabled({ timeout: 20_000 });
  await target.evaluate(async (el) => {
    // Once the sheet has slid in: its resting place.
    await Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)));
    const sheet = el.closest<HTMLElement>(".sheet");
    const body = sheet?.querySelector<HTMLElement>(".sheet-body");
    (window as unknown as { __pressed: unknown }).__pressed = sheet
      ? { id: sheet.dataset.testid, height: Math.round(sheet.getBoundingClientRect().height), top: Math.round(sheet.getBoundingClientRect().top), scroll: Math.round(body?.scrollTop ?? 0) }
      : null;
  });
  await target.tap();
}

async function keys(page: Page, amount: string) {
  await page.getByTestId("pay-amount").tap();
  for (const k of amount) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
}

async function sendTo(page: Page, address: string) {
  await page.getByTestId("shortcut-send").tap();
  await page.getByTestId("pay-address").fill(address);
  await page.getByTestId("compact-title").tap();
  await expect(page.getByTestId("pay-recipient-chip")).toBeVisible();
}

async function transfer(page: Page, route: TransferRoute, amount: string | null, go: string, body: string) {
  await openTransfer(page, route);
  if (amount) await page.getByTestId("transfer-amount").fill(amount);
  await page.getByTestId("transfer-continue").tap();
  await expect(page.getByTestId(body)).toHaveAttribute("data-step", "confirm");
  await press(page.getByTestId(go));
}

async function balanceSheet(page: Page, row: "profile-top-up" | "profile-withdraw") {
  await fromMore(page, "profile");
  await page.getByTestId("profile-balance-row").tap();
  await page.getByTestId(row).tap();
}

async function marketName(page: Page, label: string) {
  await fromMore(page, "marketplace");
  await expect(page.getByTestId("marketplace-check")).toHaveText(/All \d+ names checked\./, { timeout: 20_000 });
  const name = page.getByTestId(`marketplace-name-${label}`);
  if (!(await name.isVisible())) await page.getByTestId("marketplace-view-all").tap();
  await name.tap();
  await expect(page.locator(".marketplace-detail")).toContainText(label);
}

type Flow = { scenario: string; clock?: boolean; go: (page: Page) => Promise<void>; pad?: string; cancel?: string };

const FLOWS: Record<string, Flow> = {
  AppConnectSheet: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await page.getByTestId("hero").waitFor();
      await deliverConnect(page, "ok");
      await page.getByTestId("connect-sheet").waitFor();
      await page.locator("[data-testid=connect-body]:not([data-phase=loading])").waitFor();
      await quoted(page);
      await press(page.getByTestId("connect-approve"));
    },
  },
  "TransferSheet-coreToShielded": { scenario: "funded", go: (page) => transfer(page, "coreToShielded", "0.01", "shielded-go", "shielded-body") },
  "TransferSheet-coreToPlatform": { scenario: "funded", go: (page) => transfer(page, "coreToPlatform", "0.5", "platform-fund-go", "platform-fund-body") },
  "TransferSheet-platformToCore": { scenario: "funded", go: (page) => transfer(page, "platformToCore", null, "platform-move-go", "platform-move-body") },
  "TransferSheet-platformToShielded": { scenario: "funded", go: (page) => transfer(page, "platformToShielded", "0.1", "platform-shield-go", "platform-shield-body") },
  WithdrawSheet: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await balanceSheet(page, "profile-withdraw");
      await page.getByTestId("withdraw-next").tap();
      await expect(page.getByTestId("withdraw-quote")).toBeVisible();
      await press(page.getByTestId("withdraw-go"));
    },
  },
  TopUpSheet: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await balanceSheet(page, "profile-top-up");
      await page.getByTestId("topup-next").tap();
      await expect(page.getByTestId("topup-quote")).toBeVisible();
      await press(page.getByTestId("topup-pay"));
    },
  },
  ShieldedSheet: {
    scenario: "funded",
    go: async (page) => {
      await sendTo(page, SHIELDED);
      await keys(page, "0.2");
      await page.getByTestId("pay-continue").tap();
      await press(page.getByTestId("shielded-go"));
    },
  },
  PayFromPlatform: {
    scenario: "funded",
    go: async (page) => {
      await sendTo(page, PLATFORM);
      await keys(page, "0.01");
      await page.getByTestId("pay-continue").tap();
      await press(page.getByTestId("platform-send-go"));
    },
  },
  PayFromBalance: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await tab(page, "contacts");
      await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
      await page.getByTestId("contact-pay").tap();
      await page.getByTestId("pay-from-fold").tap();
      await page.getByTestId("pay-from-platform").tap();
      await keys(page, "0.1");
      await page.getByTestId("pay-continue").tap();
      await press(page.getByTestId("pay-balance-go"));
    },
  },
  SendRoute: {
    scenario: "funded",
    go: async (page) => {
      await sendTo(page, ADDRESS);
      await page.getByTestId("pay-from-fold").tap();
      await page.getByTestId("pay-from-platform").tap();
      await keys(page, "0.1");
      await page.getByTestId("pay-continue").tap();
      await press(page.getByTestId("pay-route-go"));
    },
  },
  RoutePending: {
    scenario: "two-step-ready",
    go: async (page) => {
      await page.locator('[data-txid="route:route-1"]').tap();
      await press(page.getByTestId("route-sheet").getByTestId("route-sheet-finish"));
    },
  },
  MoveMixedSheet: {
    scenario: "coinjoin-move",
    go: async (page) => {
      await fromMore(page, "coinJoin");
      // A phone's CoinJoin page has one way back: free coins open Move to the wallet from it.
      await page.getByTestId("coinjoin-return-open").tap();
      await expect(page.getByTestId("move-mixed-body")).toHaveAttribute("data-step", "confirm");
      await press(page.getByTestId("move-mixed-confirm"));
    },
  },
  ReturnToCoreSheet: {
    scenario: "coinjoin-held",
    go: async (page) => {
      await fromMore(page, "coinJoin");
      await page.getByTestId("coinjoin-return-open").tap();
      await expect(page.getByTestId("return-to-core-body")).toHaveAttribute("data-step", "confirm");
      await press(page.getByTestId("return-to-core-confirm"));
    },
  },
  UnfinishedTransfersSheet: {
    scenario: "recovery-restored-mixed",
    go: async (page) => {
      await page.getByTestId("breakdown-shielded").tap();
      await settle(page);
      await page.getByTestId("balance-info-sheet").getByTestId("unfinished-details").tap();
      await expect(page.getByTestId("unfinished-row")).toHaveCount(3);
      await press(page.getByTestId("unfinished-row-finish").first());
      await press(page.getByTestId("restore-to-self"));
    },
  },
  SourceDetailSheet: {
    scenario: "platform-move-failed-may-land",
    clock: true,
    go: async (page) => {
      await tab(page, "activity");
      await page.getByTestId("tx-list").waitFor();
      await page.locator('button[data-txid="platform:moveToCore:pm-held:mayland"]').tap();
      await page.getByTestId("source-detail").waitFor();
      await page.getByTestId("source-detail-cancel").tap();
      await press(page.getByTestId("platform-cancel-go"));
    },
  },
  "Marketplace-buy": {
    scenario: "dashpay-registered",
    go: async (page) => {
      await marketName(page, "bob-shop");
      await page.getByTestId("marketplace-buy").tap();
      await press(page.getByTestId("marketplace-buy-confirm"));
    },
  },
  "Marketplace-list": {
    scenario: "dashpay-registered",
    go: async (page) => {
      await marketName(page, "alice");
      await page.getByTestId("marketplace-list").tap();
      await page.getByTestId("marketplace-list-price").fill("3");
      await press(page.getByTestId("marketplace-list-confirm"));
    },
  },
  "Marketplace-delist": {
    scenario: "dashpay-registered",
    go: async (page) => {
      await marketName(page, "alice-art");
      await page.getByTestId("marketplace-delist").tap();
      await press(page.getByTestId("marketplace-delist-confirm"));
    },
  },
  "Marketplace-transfer": {
    scenario: "dashpay-registered",
    go: async (page) => {
      await marketName(page, "alice-art");
      await page.getByTestId("marketplace-transfer").tap();
      await page.getByTestId("marketplace-transfer-recipient").fill("@marta");
      await page.getByTestId("marketplace-transfer-next").tap();
      await expect(page.getByTestId("marketplace-transfer-recipient-id")).toBeVisible();
      await press(page.getByTestId("marketplace-transfer-confirm"));
    },
  },
  EditProfileSheet: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await fromMore(page, "profile");
      await page.getByTestId("profile-edit").tap();
      await page.getByTestId("edit-profile-name").fill("Alice L.");
      await press(page.getByTestId("edit-profile-save"));
    },
  },
  TipAddresses: {
    scenario: "dashpay-registered",
    go: async (page) => {
      await fromMore(page, "profile");
      await page.getByTestId("profile-tips").tap();
      await page.getByTestId("tip-core").getByRole("button", { name: "Publish" }).tap();
      await press(page.getByTestId("tip-confirm"));
    },
  },
  ConnectedApps: {
    scenario: "dashpay-connected-apps",
    go: async (page) => {
      await fromMore(page, "settings-advanced");
      const card = page.getByTestId("connected-apps-card");
      await card.waitFor();
      await card.getByTestId("connected-app-row").first().getByTestId("connected-app-disconnect").tap();
      await expect(page.getByTestId("disconnect-fee")).toContainText("DASH.");
      await press(page.getByTestId("disconnect-confirm"));
    },
  },
  RegistrationWedge: {
    scenario: "tools-stuck-funding",
    go: async (page) => {
      await page.evaluate(() => {
        const f = window.__dwFixture!;
        f.world.dashpay.status = { kind: "noIdentity", reason: null };
        const draft = f.world.dashpay.registrations[0].draft;
        f.emit({ kind: "platform", network: f.world.launch.network.dirName, walletId: f.world.wallets[0].summary.walletId, change: { domain: "registration", draft } });
      });
      await tab(page, "contacts");
      await page.getByTestId("join-create").tap();
      await page.getByTestId("registration-name-field").fill("alice-77");
      await expect(page.getByTestId("registration-availability")).toHaveAttribute("data-tone", "ok");
      await page.getByTestId("registration-next").tap();
      const decline = page.getByTestId("instant-offer-decline");
      await expect(decline.or(page.getByTestId("registration-fee"))).toBeVisible();
      if (await decline.isVisible()) await decline.tap();
      await press(page.getByTestId("registration-pay"));
      await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible();
      await tapPin(page, "grant-sheet-pin");
      await expect(page.getByTestId("registration-wedge")).toBeVisible({ timeout: 20_000 });
      await press(page.getByTestId("registration-wedge-ok"));
    },
  },
  "ConfirmSheet (reference)": {
    scenario: "funded",
    pad: "pay-confirm-pin",
    cancel: "pay-confirm-cancel",
    go: async (page) => {
      await sendTo(page, ADDRESS);
      await keys(page, "0.1");
      await page.getByTestId("pay-continue").tap();
      // A PIN wallet without its biometric: the pad is the review's own, shown with it.
    },
  },
};

const grants = (page: Page) => page.evaluate(() => window.__dwFixture!.calls.filter((c) => c.startsWith("authorize")).length);

for (const [name, flow] of Object.entries(FLOWS)) {
  const pad = flow.pad ?? "grant-sheet-pin";
  for (const c of CASES)
    for (const scale of SCALES)
      test(`${name}: the PIN pad is whole, ${c.w}×${c.h}, text ×${scale}`, async ({ page }, info) => {
        test.skip(info.project.name !== c.project, `${c.project} only`);
        test.setTimeout(120_000);
        if (flow.clock) await page.clock.setFixedTime(FIXTURE_NOW);
        if (c.w !== 390 && c.os === "ios") await page.setViewportSize({ width: c.w, height: c.h });
        await openPhone(page, flow.scenario, "light", `&unlock=pin-nobio${c.extra}${scale !== 1 ? `&textScale=${scale}` : ""}`, c.os);
        await flow.go(page);
        await expect(page.getByTestId(`${pad}-keys`)).toBeVisible({ timeout: 20_000 });
        await settle(page);
        await expectWhole(page.getByTestId(pad));
        if (flow.pad) return;
        await expectWhole(page.getByTestId("grant-sheet-cancel"));
        // The height was decided before the step was drawn: the bottom edge never moved, the sheet
        // only grew upward, and the line above the dots is one line, whether or not it shows.
        const pressed = (await page.evaluate(() => (window as unknown as { __pressed: { id: string; height: number; top: number } }).__pressed))!;
        const host = page.locator(".sheet").filter({ has: page.getByTestId(pad) });
        const now = await host.evaluate((s) => ({ id: s.dataset.testid, top: Math.round(s.getBoundingClientRect().top), height: Math.round(s.getBoundingClientRect().height) }));
        if (pressed.id === now.id) {
          expect(now.top + now.height, "the bottom edge").toBe(pressed.top + pressed.height);
          expect(now.height).toBeGreaterThanOrEqual(pressed.height);
        }
        // Grown or not, the sheet stays clear of the status bar and the island: its top no higher
        // than any sheet's highest, the room its scrim keeps.
        const clear = await host.evaluate((s) => {
          const scrim = s.parentElement!;
          return Math.round(s.getBoundingClientRect().top - (scrim.getBoundingClientRect().top + parseFloat(getComputedStyle(scrim).paddingTop)));
        });
        expect(clear, "the sheet's top under the scrim's top room").toBeGreaterThanOrEqual(0);
        const line = page.getByTestId("grant-sheet-line");
        const lh = await line.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
        expect(Math.abs((await line.boundingBox())!.height - lh)).toBeLessThanOrEqual(1);
      });

  if (flow.pad) continue;
  test(`${name}: the step keeps the sheet's height, authorises once at the last digit, and Cancel restores the review`, async ({ page }, info) => {
    test.skip(info.project.name !== "iphone-webkit", "one phone");
    test.setTimeout(120_000);
    if (flow.clock) await page.clock.setFixedTime(FIXTURE_NOW);
    await openPhone(page, flow.scenario, "light", "&unlock=pin-nobio&safeTop=47&safeBottom=34");
    await flow.go(page);
    await expect(page.getByTestId(`${pad}-keys`)).toBeVisible({ timeout: 20_000 });
    await settle(page);
    const pressed = (await page.evaluate(() => (window as unknown as { __pressed: { id: string; height: number; top: number; scroll: number } }).__pressed))!;
    const host = await page.locator(".sheet").filter({ has: page.getByTestId(pad) }).getAttribute("data-testid");
    const place = () =>
      page.getByTestId(host!).evaluate((s) => ({ id: s.dataset.testid, height: Math.round(s.getBoundingClientRect().height), top: Math.round(s.getBoundingClientRect().top), scroll: Math.round(s.querySelector<HTMLElement>(".sheet-body")!.scrollTop) }));
    const during = await place();
    // The step never pulls the sheet down: it keeps the review's height, or grows it upward by what
    // the pad needs and no more (another sheet's question that asked may close first).
    if (pressed.id === host) {
      expect(during.height).toBeGreaterThanOrEqual(pressed.height - 1);
      expect(during.top + during.height).toBe(pressed.top + pressed.height);
      const content = await page.getByTestId(host!).evaluate((s) => {
        const body = s.querySelector<HTMLElement>(".sheet-body")!;
        return body.scrollHeight - body.clientHeight;
      });
      expect(content, "the step does not scroll").toBeLessThanOrEqual(1);
    }
    // Cancel: the review as it was, the sheet where it was.
    await page.getByTestId("grant-sheet-cancel").tap();
    await expect(page.getByTestId(`${pad}-keys`)).toHaveCount(0);
    await settle(page);
    const back = await place();
    if (pressed.id === host) expect({ height: back.height, top: back.top, scroll: back.scroll }).toEqual({ height: pressed.height, top: pressed.top, scroll: pressed.scroll });
  });
}

test("a grant's PIN: nothing is authorised before its last digit, and one grant after it", async ({ page }) => {
  await openPhone(page, "dashpay-registered", "light", "&unlock=pin-nobio");
  await FLOWS.AppConnectSheet.go(page);
  await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible();
  await expectOnePad(page, "grant-sheet-pin");
  const asked = await grants(page);
  await enterPin(page, "grant-sheet-pin", PIN.slice(0, 5));
  expect(await grants(page)).toBe(asked);
  await enterPin(page, "grant-sheet-pin", PIN.slice(5));
  await expect.poll(() => grants(page)).toBe(asked + 1);
});

test("a grant's PIN step: its box is one box empty, typing, after a wrong PIN and while it waits", async ({ page }) => {
  const open = async (failed: number) => {
    await openPhone(page, "dashpay-registered", "light", `&unlock=pin-nobio&pinFailed=${failed}`);
    if (failed === 0) await page.evaluate(() => void (window.__dwFixture!.world.phone!.pinWaitUntil = null));
    await FLOWS["Marketplace-buy"].go(page);
    await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible();
    await settle(page);
  };
  const sheet = page.locator(".sheet").filter({ has: page.getByTestId("grant-sheet-pin") });
  const boxes = async () => ({ sheet: await sheet.boundingBox(), keys: await page.getByTestId("grant-sheet-pin-keys").boundingBox(), cancel: await page.getByTestId("grant-sheet-cancel").boundingBox() });
  await open(0);
  const empty = await boxes();
  await enterPin(page, "grant-sheet-pin", "12");
  expect(await boxes()).toEqual(empty);
  await enterPin(page, "grant-sheet-pin", "0000");
  await expect(page.getByTestId("grant-sheet-pin-status")).toHaveText(/Wrong PIN/);
  await settle(page);
  expect(await boxes()).toEqual(empty);
  // A wait the phone reports: the countdown is the same line.
  await open(4);
  await expect(page.getByTestId("grant-sheet-pin-status")).toHaveText(/Try again in/);
  expect(await boxes()).toEqual(empty);
});

test("a sheet grows to its PIN step with its own easing in 200 ms or less, and at once under reduced motion", async ({ page }) => {
  for (const motion of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion: motion });
    await openPhone(page, "dashpay-registered", "light", "&unlock=pin-nobio");
    await page.evaluate(() => {
      (window as unknown as { __grows: unknown[] }).__grows = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
        if (this.classList.contains("sheet") && Array.isArray(frames) && frames.some((f) => "height" in f))
          (window as unknown as { __grows: unknown[] }).__grows.push({ frames, options });
        return animate.call(this, frames, options);
      };
    });
    await FLOWS["Marketplace-buy"].go(page);
    await expect(page.getByTestId("grant-sheet-pin-keys")).toBeVisible();
    await settle(page);
    const grows = (await page.evaluate(() => (window as unknown as { __grows: { options: KeyframeAnimationOptions }[] }).__grows))!;
    if (motion === "reduce") expect(grows).toEqual([]);
    else {
      expect(grows).toHaveLength(1);
      expect(grows[0].options.duration).toBeLessThanOrEqual(200);
      expect(grows[0].options.easing?.replace(/\b0\./g, ".")).toBe("cubic-bezier(.2, .8, .2, 1)");
    }
  }
});
