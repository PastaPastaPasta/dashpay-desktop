import { expect, test, type Page } from "./base";
import { authorize } from "../helpers";
import { openPhone, settle, tab } from "./phone";

// A payment's sheet whose steps swap in place on a phone (Sheet's `stepKey`, components/sheetMorph.ts
// `stepTravels`): pay a contact from a balance, send from Platform, send from Shielded, and the Shielded route.
// At each step its height travels from the step before to its own in 200 ms, the action row's foot still, and the
// new step takes no press for 200 ms from its first painted frame. Nothing it does presses anything: every press
// the guard drops works when made again.

type Flow = "balance" | "platform" | "shielded" | "route";
const SHEET: Record<Flow, string> = { balance: "pay-balance-sheet", platform: "platform-send-sheet", shielded: "shielded-sheet", route: "pay-route-sheet" };
const GO: Record<Flow, string> = { balance: "pay-balance-go", platform: "platform-send-go", shielded: "shielded-go", route: "pay-route-go" };
const CALL: Record<Flow, string> = { balance: "contact_pay", platform: "platform_send", shielded: "shielded_send", route: "send_route_start" };
const PLATFORM_PAYEE = "tdash1kq7r3m9x2v5c8n4z6w0e2t4y6u8p0s2a4d6f8h";
const SHIELDED_PAYEE = "tdash1zq0k8yv6m2e3x9n4c5w7a8s0d2f4g6h8j0k2l4m6n8p0q2r4s6t8u0v2w4x6y8z0a2c4e6g8j0m2";
const DASH_PAYEE = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

type Frame = { t: number; step: string | null; top: number | null; h: number | null; foot: number | null; behind: number | null; morph: boolean; unarmed: boolean; grant: boolean; leaving: number; fading: boolean; toast: boolean };
type Rec = { frames: Frame[]; clicks: { t: number; target: string }[]; downs: { t: number; type: string; unarmed: boolean }[]; unarmedOff: number[]; calls: string[]; heights: { t: number; from: number; to: number }[] };

// Every height a sheet travels to, as its animation is made; no page error.
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${e.message}\n${e.stack ?? ""}`));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.addInitScript(() => {
    const w = window as unknown as { __heights: { t: number; from: number; to: number }[] };
    w.__heights = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this instanceof HTMLElement && this.classList.contains("sheet") && Array.isArray(keyframes) && keyframes.some((k) => "height" in k))
        w.__heights.push({ t: performance.now(), from: parseFloat(String(keyframes[0].height)), to: parseFloat(String(keyframes.at(-1)!.height)) });
      return animate.call(this, keyframes, options);
    };
  });
});

async function amount(page: Page, v: string) {
  await page.getByTestId("pay-amount").tap();
  for (const k of v) await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
}

/** The flow's sheet at its confirm step, Send ready. */
async function reach(page: Page, flow: Flow, project: string, extra = "") {
  if (flow === "balance") {
    await openPhone(page, "dashpay-registered", "light", extra, os(project));
    await tab(page, "contacts");
    await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").filter({ hasText: "Bob Builder" }).first().tap();
    await page.getByTestId("contact-pay").tap();
    await page.getByTestId("pay-from-fold").tap();
    await page.getByTestId("pay-from-platform").tap();
    await amount(page, "0.1");
  } else {
    await openPhone(page, flow === "route" ? "fiat-testnet-dashpay" : "funded", "light", extra, os(project));
    await page.getByTestId("tab-money").tap();
    await page.getByTestId("money-send").tap();
    if (flow === "route") {
      await page.getByTestId("pay-from-fold").tap();
      await page.getByTestId("pay-from-fold-sheet").waitFor();
      await page.getByText("Shielded balance", { exact: true }).first().tap();
    }
    await page.getByTestId("pay-address").fill(flow === "platform" ? PLATFORM_PAYEE : flow === "shielded" ? SHIELDED_PAYEE : DASH_PAYEE);
    await expect(page.getByText("Checking recipient…")).toHaveCount(0);
    await amount(page, flow === "shielded" ? "0.2" : "0.1");
  }
  await expect(page.getByTestId("pay-continue")).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("pay-continue").tap();
  await expect(page.getByTestId(GO[flow])).toBeEnabled({ timeout: 15_000 });
  await settle(page);
}

/** What the flow's funds call comes to. */
async function outcome(page: Page, flow: Flow, o: string) {
  await page.evaluate(({ flow, o }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window.__dwFixture!.world as any;
    if (flow === "balance") {
      if (o === "lost") w.pending.platform.loseReply = true;
      else w.pending.platform.nextPayout = o;
    } else if (flow === "platform") w.pending.platform.nextSend = o;
    else if (flow === "shielded") {
      if (o !== "done") w.pending.shielded.next = o;
    } else if (o === "unknown") w.sendRouteStartFailure = { code: "platform.broadcast_unknown", message: "the fixture loses the reply", data: null };
  }, { flow, o });
}

/** Every painted frame from now (read in a ResizeObserver a frame callback wakes: after layout, before paint), every
 * click that reaches the page past the sheet's guard, and when the guard let go. */
async function record(page: Page, flow: Flow) {
  await page.evaluate((sheetId) => {
    const W = window as unknown as { __rec: Rec & { run: boolean; calls0: number; t0: number } };
    const t0 = performance.now();
    const rec = { frames: [] as Frame[], clicks: [] as Rec["clicks"], downs: [] as Rec["downs"], unarmedOff: [] as number[], calls: [] as string[], heights: [] as Rec["heights"], run: true, calls0: window.__dwFixture!.calls.length, t0 };
    W.__rec = rec;
    const live = () => [...document.querySelectorAll<HTMLElement>(`[data-testid="${sheetId}"]`)].find((e) => !e.closest(".sheet-leaving")) ?? null;
    const marker = document.createElement("div");
    marker.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
    document.documentElement.appendChild(marker);
    new ResizeObserver(() => {
      if (!rec.run) return;
      const sheet = live();
      const r = sheet?.getBoundingClientRect();
      const act = sheet ? [...sheet.querySelectorAll<HTMLElement>(".sheet-actions")].filter((a) => a.getClientRects().length && !a.closest('[data-testid="grant-sheet"]')).at(-1) : undefined;
      const foot = act?.getBoundingClientRect().bottom;
      const page = document.querySelector<HTMLElement>("main.page");
      // A passphrase field inside anything that fades.
      const fading = [...document.querySelectorAll("input[type=password]")].some((input) => document.getAnimations().some((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return target instanceof Element && target.contains(input) && (a.effect as KeyframeEffect).getKeyframes().some((k) => "opacity" in k);
      }));
      rec.frames.push({
        t: performance.now() - t0,
        step: sheet ? `${sheet.querySelector("[data-step]")?.getAttribute("data-step") ?? ""}|${(sheet.querySelector(".sheet-title")?.textContent ?? "").trim()}` : null,
        top: r ? r.top : null,
        h: r ? r.height : null,
        foot: foot !== undefined && foot <= innerHeight ? foot : null,
        behind: page ? page.getBoundingClientRect().top : null,
        morph: !!sheet?.hasAttribute("data-morph"),
        unarmed: !!sheet?.hasAttribute("data-unarmed"),
        grant: !!document.querySelector('[data-testid="grant-sheet"]'),
        leaving: document.querySelectorAll(".sheet-leaving").length,
        fading,
        toast: !!document.querySelector('[data-testid="toast"], .toast'),
      });
    }).observe(marker);
    let flip = false;
    const tick = () => {
      if (!rec.run) return marker.remove();
      flip = !flip;
      marker.style.width = flip ? "2px" : "1px";
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Each press as it goes down (before anything handles it), and whether the step was new then.
    for (const type of ["pointerdown", "keydown"])
      window.addEventListener(type, () => rec.run && rec.downs.push({ t: performance.now() - t0, type, unarmed: !!live()?.hasAttribute("data-unarmed") }), true);
    // A click on a control that got past every guard reaches the window as it bubbles.
    window.addEventListener("click", (e) => {
      if (!rec.run) return;
      const b = (e.target as Element).closest?.("button, a, input, [role=button]");
      if (b) rec.clicks.push({ t: performance.now() - t0, target: b?.getAttribute("data-testid") ?? b?.textContent?.trim() ?? String(e.target) });
    });
    new MutationObserver(() => {
      const sheet = live();
      if (sheet && !sheet.hasAttribute("data-unarmed")) rec.unarmedOff.push(performance.now() - t0);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-unarmed"] });
  }, SHEET[flow]);
}

async function stop(page: Page): Promise<Rec> {
  return page.evaluate(() => {
    const rec = (window as unknown as { __rec: Rec & { run: boolean; calls0: number; t0: number } }).__rec;
    rec.run = false;
    const heights = (window as unknown as { __heights: { t: number; from: number; to: number }[] }).__heights.filter((h) => h.t >= rec.t0).map((h) => ({ ...h, t: h.t - rec.t0 }));
    return { frames: rec.frames, clicks: rec.clicks, downs: rec.downs, unarmedOff: rec.unarmedOff, calls: window.__dwFixture!.calls.slice(rec.calls0), heights };
  });
}

/** Holds the flow's funds call from now; resolves a release that lets it answer `ms` after it began. */
async function holdCall(page: Page, flow: Flow) {
  await page.evaluate((c) => {
    (window as unknown as { __release: () => void }).__release = window.__dwFixture!.hold(c as never);
  }, CALL[flow]);
  return async (ms: number) => {
    await expect.poll(() => page.evaluate((c) => window.__dwFixture!.calls.includes(c as never), CALL[flow]), { timeout: 15_000 }).toBe(true);
    if (ms > 0) await page.waitForTimeout(ms);
    await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  };
}

test.afterEach(async ({ page }) => {
  // Every way a travel ends takes its mark off: a mark left on would keep a Details panel from measuring for good.
  if (!page.isClosed()) await expect(page.locator("[data-step-travel]"), "a step travel's mark left on").toHaveCount(0);
  expect((page as unknown as { __errors: string[] }).__errors.filter((e) => !/Failed to load resource|Viewport argument key/.test(e))).toEqual([]);
});

/** When `first` was on screen: the next frame's start (a starved engine can take a long frame to paint it). */
const shownAt = (rec: Rec, first: Frame) => rec.frames[rec.frames.indexOf(first) + 1]?.t ?? first.t;
/** The guard's 200 ms, counted from the frame after the step's first, and a frame's slack. */
const GUARD_MAX = 220;

const frame2 = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const isOutcome = (step: string | null) => !!step && !/^(confirm|running)\|/.test(step) && !/\|(Confirm payment|Sending payment)$/.test(step);

/** The travels in `frames`: each from a step change to the frame its travel ended. */
function travels(frames: Frame[]) {
  const shown = frames.filter((f) => f.step !== null && f.top !== null);
  const out: { from: Frame; frames: Frame[]; after: Frame | undefined }[] = [];
  for (let i = 1; i < shown.length; i++) {
    if (shown[i].step === shown[i - 1].step) continue;
    let j = i;
    while (j < shown.length && (shown[j].morph || j === i)) j++;
    out.push({ from: shown[i - 1], frames: shown.slice(i, j), after: shown[j] });
  }
  return out;
}

/** Each travel's top moves one way only, between where it began and where it ends, with no step at its end; the
 * action row's foot and what is behind the sheet never move; no copy of a step, no passphrase field fading. */
function expectTravels(rec: Rec, label: string) {
  const shown = rec.frames.filter((f) => !f.grant && f.step !== null && f.top !== null);
  for (const tr of travels(rec.frames)) {
    const end = tr.after ?? tr.frames.at(-1)!;
    const tops = [tr.from.top!, ...tr.frames.map((f) => f.top!), end.top!];
    const dir = Math.sign(end.top! - tr.from.top!);
    const [lo, hi] = [Math.min(tr.from.top!, end.top!) - 0.5, Math.max(tr.from.top!, end.top!) + 0.5];
    expect(tops.filter((t) => t < lo || t > hi), `${label}: ${tr.frames[0].step}: tops outside the travel`).toEqual([]);
    expect(tops.slice(1).filter((t, i) => (t - tops[i]) * dir < -0.5), `${label}: ${tr.frames[0].step}: tops against the travel`).toEqual([]);
    // Where the travel was headed is where the sheet is once it ends: no snap (a figure fitted after it began, say).
    const aim = rec.heights.filter((h) => h.t <= tr.frames.at(-1)!.t).at(-1);
    if (tr.after && aim && tr.frames.some((f) => f.morph)) expect(Math.abs(tr.after.h! - aim.to), `${label}: ${tr.frames[0].step}: its height past its travel's end`).toBeLessThanOrEqual(1);
  }
  const feet = shown.filter((f) => f.foot !== null && !f.grant).map((f) => f.foot!);
  expect(Math.max(...feet) - Math.min(...feet), `${label}: the action row's foot per frame: ${[...new Set(feet)].join(", ")}`).toBeLessThanOrEqual(1);
  expect([...new Set(rec.frames.map((f) => f.behind))], `${label}: what is behind the sheet`).toHaveLength(1);
  expect(rec.frames.filter((f) => f.leaving > 0 || f.fading), `${label}: a copy, or a passphrase field fading`).toEqual([]);
}

const CASES: { flow: Flow; o: string }[] = [
  { flow: "balance", o: "sent" },
  { flow: "balance", o: "notSent" },
  { flow: "balance", o: "lost" },
  { flow: "platform", o: "done" },
  { flow: "platform", o: "failed" },
  { flow: "platform", o: "refused" },
  { flow: "shielded", o: "done" },
  { flow: "shielded", o: "refused" },
  { flow: "route", o: "sent" },
  { flow: "route", o: "unknown" },
];

for (const { flow, o } of CASES)
  for (const cap of [false, true])
    test(`${flow} ${o}${cap ? ", 360 × 640 ×1.3" : ""}: each step travels from the last, its foot still; its press works once the guard lets go`, async ({ page }, info) => {
      if (cap) await page.setViewportSize({ width: 360, height: 640 });
      await reach(page, flow, info.project.name, cap ? "&textScale=1.3" : "");
      await outcome(page, flow, o);
      await record(page, flow);
      const release = await holdCall(page, flow);
      await authorize(page, page.getByTestId(GO[flow]));
      await release(800);
      await expect.poll(async () => isOutcome((await page.evaluate(() => (window as unknown as { __rec: Rec }).__rec.frames.at(-1)?.step ?? null))), { timeout: 15_000 }).toBe(true);
      await page.waitForTimeout(flow === "route" && o === "sent" ? 2500 : 600);
      await frame2(page);
      const rec = await stop(page);
      expectTravels(rec, `${flow} ${o}`);
      // One funds call, as on main; no click reached the page after Send's.
      expect(rec.calls.filter((c) => c === CALL[flow]), "funds calls").toHaveLength(1);
      expect(rec.clicks.map((c) => c.target), "clicks").toEqual([GO[flow]]);
      const first = rec.frames.find((f) => isOutcome(f.step));
      expect(first, "the outcome's first frame").toBeDefined();
      // A lost payment's result shows as without a step: at its own height in its first frame, nothing travelling,
      // nothing guarded (pay-balance-settles holds it there as it settles).
      if (flow === "balance" && o === "lost") {
        const lost = rec.frames.filter((f) => f.t >= first!.t && f.step !== null);
        expect([...new Set(lost.map((f) => `${f.top}/${f.h}`))], "the lost result per frame").toHaveLength(1);
        expect(lost.filter((f) => f.morph || f.unarmed), "travelling or guarded").toEqual([]);
        return;
      }
      // The outcome took no press until 200 ms from its first painted frame, and took them from then.
      expect(first!.unarmed, "the outcome's first frame is guarded").toBe(true);
      const off = rec.unarmedOff.find((t) => t > first!.t);
      expect(off, "the guard lets go").toBeDefined();
      expect(off! - shownAt(rec, first!), "from the outcome's first painted frame to the guard letting go").toBeLessThanOrEqual(GUARD_MAX);
      expect(await page.getByTestId(SHEET[flow]).getAttribute("data-unarmed")).toBeNull();
    });

/** Holds the sheet's next travel at `at` ms once it starts (its guard holds with it). */
async function holdTravel(page: Page, flow: Flow, at = 80) {
  await page.evaluate(({ sheetId, at }) => {
    new MutationObserver((_, seen) => {
      const panel = document.querySelector<HTMLElement>(`[data-testid="${sheetId}"][data-morph]`);
      if (!panel) return;
      seen.disconnect();
      for (const a of panel.getAnimations({ subtree: true }).filter((a) => !("animationName" in a) && !("transitionProperty" in a))) {
        a.pause();
        a.currentTime = at;
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-morph"] });
  }, { sheetId: SHEET[flow], at });
}

/** The flow at its running step, its travel there over; then the call answers. */
async function toOutcome(page: Page, flow: Flow, release: (ms: number) => Promise<void>) {
  await authorize(page, page.getByTestId(GO[flow]));
  await expect.poll(() => page.evaluate((c) => window.__dwFixture!.calls.includes(c as never), CALL[flow]), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.locator(`[data-testid="${SHEET[flow]}"]:is([data-morph], [data-unarmed])`)).toHaveCount(0);
  await record(page, flow);
  await release(0);
}

/** A tap at the middle of `box`; a mouse press on WebKit, whose touch's click comes too late to tell (a real touch
 * sequence needs Chromium's protocol). */
const press = (page: Page, project: string, box: { x: number; y: number; width: number; height: number }) =>
  project === "iphone-webkit" ? page.mouse.click(box.x + box.width / 2, box.y + box.height / 2) : page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);

/** Resolves the frame `button` shows in the flow's sheet while its step is new. */
const whileNew = (page: Page, flow: Flow, button: string) =>
  page.waitForFunction(({ sheetId, button }) => !!document.querySelector(`[data-testid="${sheetId}"][data-unarmed] [data-testid="${button}"]`), { sheetId: SHEET[flow], button }, { polling: "raf", timeout: 15_000 });

for (const { flow, o, button } of [
  { flow: "platform" as Flow, o: "failed", button: "platform-send-retry" },
  { flow: "balance" as Flow, o: "pending", button: "pay-balance-done" },
  { flow: "route" as Flow, o: "unknown", button: "pay-route-go" },
  { flow: "shielded" as Flow, o: "done", button: "shielded-done" },
])
  test(`${flow} ${o}: a tap on ${button} while the step is new presses nothing; tapped again after, it acts`, async ({ page }, info) => {
    // A loaded engine can take longer than the guard to deliver the tap: the flow is run again until it lands inside.
    let during: Rec | null = null;
    for (let attempt = 0; attempt < 3 && !during; attempt++) {
      await reach(page, flow, info.project.name);
      await outcome(page, flow, o);
      await toOutcome(page, flow, await holdCall(page, flow));
      await whileNew(page, flow, button);
      const box = (await page.getByTestId(button).boundingBox())!;
      await press(page, info.project.name, box);
      await expect(page.locator(`[data-testid="${SHEET[flow]}"][data-unarmed]`)).toHaveCount(0);
      await page.waitForTimeout(300);
      const rec = await stop(page);
      if (rec.downs.some((d) => d.type === "pointerdown" && d.unarmed)) during = rec;
    }
    if (!during) throw new Error("no tap landed while the step was new in three runs");
    expect(during.downs.filter((d) => d.type === "pointerdown").map((d) => d.unarmed), "the tap went down while the step was new").toEqual([true]);
    expect(during.clicks, "clicks while the step was new").toEqual([]);
    expect(during.calls.filter((c) => /^(platform_send_quote|contact_pay|platform_send|shielded_send|send_route_start|send_route_finish)$/.test(c)), "funds calls from the dropped tap").toEqual([]);
    await record(page, flow);
    await page.getByTestId(button).tap();
    await page.waitForTimeout(300);
    expect((await stop(page)).clicks.map((c) => c.target), "the same button pressed again").toContain(button);
  });

for (const { flow, o, done } of [
  { flow: "platform" as Flow, o: "done", done: "platform-send-done" },
  { flow: "balance" as Flow, o: "sent", done: "pay-balance-done" },
  { flow: "shielded" as Flow, o: "done", done: "shielded-done" },
])
  test(`${flow} ${o}: Enter on the focused Done presses nothing while the step is new; a fresh Enter after closes it`, async ({ page }, info) => {
    let during: Rec | null = null;
    for (let attempt = 0; attempt < 3 && !during; attempt++) {
      await reach(page, flow, info.project.name);
      await outcome(page, flow, o);
      await toOutcome(page, flow, await holdCall(page, flow));
      await page.waitForFunction(({ sheetId, done }) => document.activeElement === document.querySelector(`[data-testid="${sheetId}"][data-unarmed] [data-testid="${done}"]`), { sheetId: SHEET[flow], done }, { polling: "raf", timeout: 15_000 });
      await page.keyboard.press("Enter");
      await expect(page.locator(`[data-testid="${SHEET[flow]}"][data-unarmed]`)).toHaveCount(0);
      await page.waitForTimeout(100);
      const rec = await stop(page);
      if (rec.downs.some((d) => d.type === "keydown" && d.unarmed)) during = rec;
    }
    if (!during) throw new Error("no Enter landed while the step was new in three runs");
    expect(during.downs.filter((d) => d.type === "keydown").map((d) => d.unarmed), "Enter went down while the step was new").toEqual([true]);
    expect(during.clicks, "presses while new").toEqual([]);
    await expect(page.getByTestId(SHEET[flow])).toBeVisible();
    await expect(page.getByTestId(done)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(SHEET[flow])).toHaveCount(0);
  });

// A step that lasts less than its travel: the next starts from where the sheet is, one motion, no bounce.
for (const { flow, o } of [
  { flow: "platform" as Flow, o: "failed" },
  { flow: "platform" as Flow, o: "done" },
  { flow: "balance" as Flow, o: "sent" },
  { flow: "shielded" as Flow, o: "done" },
])
  for (const ms of [0, 60, 100])
    test(`${flow} ${o}: running for ${ms} ms, the sheet goes from its confirm's height to its outcome's in one motion`, async ({ page }, info) => {
      await reach(page, flow, info.project.name);
      await outcome(page, flow, o);
      await record(page, flow);
      const release = await holdCall(page, flow);
      await authorize(page, page.getByTestId(GO[flow]));
      await release(ms);
      await expect.poll(async () => isOutcome((await page.evaluate(() => (window as unknown as { __rec: Rec }).__rec.frames.at(-1)?.step ?? null))), { timeout: 15_000 }).toBe(true);
      await page.waitForTimeout(600);
      await frame2(page);
      const rec = await stop(page);
      const shown = rec.frames.filter((f) => !f.grant && f.step !== null && f.top !== null);
      const start = shown.filter((f) => f.step!.startsWith("confirm|")).at(-1)!;
      const end = shown.at(-1)!;
      const tops = shown.slice(shown.indexOf(start)).map((f) => f.top!);
      const [lo, hi] = [Math.min(start.top!, end.top!) - 0.5, Math.max(start.top!, end.top!) + 0.5];
      expect(tops.filter((t) => t < lo || t > hi), `tops past either end (${start.top} → ${end.top})`).toEqual([]);
      const dir = Math.sign(end.top! - start.top!);
      expect(tops.slice(1).filter((t, i) => (t - tops[i]) * dir < -0.5), "tops against the motion").toEqual([]);
      // The outcome's guard counts 200 ms from its own first frame, whatever the steps before it held.
      const first = rec.frames.find((f) => isOutcome(f.step))!;
      const off = rec.unarmedOff.find((t) => t > first.t);
      expect(off! - shownAt(rec, first), "from the outcome's first painted frame to the guard letting go").toBeLessThanOrEqual(GUARD_MAX);
      expect(rec.clicks.map((c) => c.target)).toEqual([GO[flow]]);
    });

const own = (page: Page, flow: Flow) => page.evaluate((sheetId) => {
  const p = document.querySelector<HTMLElement>(`[data-testid="${sheetId}"]`)!;
  const r = p.getBoundingClientRect();
  return { top: r.top, h: r.height, morph: p.hasAttribute("data-morph"), unarmed: p.hasAttribute("data-unarmed"), animations: p.getAnimations({ subtree: true }).filter((a) => !("animationName" in a) && !("transitionProperty" in a) && a.playState !== "finished").length, style: p.getAttribute("style") };
}, SHEET[flow]);

for (const how of ["away", "resize"] as const)
  test(`platform failed: ${how === "away" ? "leaving the app" : "the screen's height changing"} mid-travel ends the travel at once at the sheet's own height`, async ({ page }, info) => {
    await reach(page, "platform", info.project.name);
    await outcome(page, "platform", "failed");
    const release = await holdCall(page, "platform");
    await authorize(page, page.getByTestId(GO.platform));
    await expect.poll(() => page.evaluate((c) => window.__dwFixture!.calls.includes(c as never), CALL.platform), { timeout: 15_000 }).toBe(true);
    await page.waitForTimeout(500);
    await holdTravel(page, "platform");
    // Leaving the app is timed in the page, in the outcome's first moment, while its guard certainly holds.
    if (how === "away")
      await page.evaluate((sheetId) => {
        const W = window as unknown as { __away: { before: boolean; after: boolean; morph: boolean } | null };
        W.__away = null;
        new MutationObserver((_, seen) => {
          const panel = document.querySelector<HTMLElement>(`[data-testid="${sheetId}"][data-morph]`);
          if (!panel) return;
          seen.disconnect();
          const before = panel.hasAttribute("data-unarmed");
          window.__dwFixture!.shellEvent({ kind: "presence", state: "away" });
          window.__dwFixture!.shellEvent({ kind: "presence", state: "front" });
          // The shell's word reaches the sheets within a frame; the guard's own 200 ms are far off.
          requestAnimationFrame(() => requestAnimationFrame(() => (W.__away = { before, after: panel.hasAttribute("data-unarmed"), morph: panel.hasAttribute("data-morph") })));
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-morph"] });
      }, SHEET.platform);
    await release(0);
    await expect(page.getByTestId("platform-send-outcome-title")).toBeVisible({ timeout: 15_000 });
    if (how === "away") {
      await expect.poll(() => page.evaluate(() => (window as unknown as { __away: unknown }).__away)).not.toBeNull();
      expect(await page.evaluate(() => (window as unknown as { __away: unknown }).__away), "guarded and travelling before, neither after").toEqual({ before: true, after: false, morph: false });
    } else {
      await expect(page.locator(`[data-testid="${SHEET.platform}"][data-morph]`)).toHaveCount(1, { timeout: 15_000 });
      const v = page.viewportSize()!;
      await page.setViewportSize({ width: v.width, height: v.height - 120 });
    }
    await frame2(page);
    const at = await own(page, "platform");
    expect(at.morph, "travelling").toBe(false);
    expect(at.animations, "animations left").toBe(0);
    expect(at.style ?? "").toBe("");
    await expect(page.getByTestId(SHEET.platform)).not.toHaveAttribute("data-unarmed");
    await page.getByTestId("platform-send-done").tap();
    await expect(page.getByTestId(SHEET.platform)).toHaveCount(0);
  });

test("platform failed: a lock mid-travel takes the sheet, its travel and its guard; nothing is left listening", async ({ page }, info) => {
  await reach(page, "platform", info.project.name);
  await outcome(page, "platform", "failed");
  const release = await holdCall(page, "platform");
  await authorize(page, page.getByTestId(GO.platform));
  await expect.poll(() => page.evaluate((c) => window.__dwFixture!.calls.includes(c as never), CALL.platform), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(500);
  await holdTravel(page, "platform");
  await release(0);
  await expect(page.locator(`[data-testid="${SHEET.platform}"][data-morph]`)).toHaveCount(1, { timeout: 15_000 });
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
  await expect(page.locator(".sheet[data-morph], .sheet[data-unarmed]")).toHaveCount(0);
});

test("shielded unknown: the pending send still closes with its toast in one frame, nothing travelling", async ({ page }, info) => {
  await reach(page, "shielded", info.project.name);
  await outcome(page, "shielded", "unknown");
  await record(page, "shielded");
  const release = await holdCall(page, "shielded");
  await authorize(page, page.getByTestId(GO.shielded));
  await release(800);
  await expect(page.getByTestId(SHEET.shielded)).toHaveCount(0, { timeout: 15_000 });
  await frame2(page);
  const rec = await stop(page);
  const i = rec.frames.findIndex((f) => f.step === null && f.toast);
  expect(i, "the toast's frame").toBeGreaterThan(0);
  expect(rec.frames[i - 1].step ?? "", "the frame before it").toMatch(/^running\|/);
  expect(rec.frames.filter((f) => f.step !== null && /^done\|/.test(f.step)), "a pending outcome painted").toEqual([]);
  expect(rec.frames.filter((f) => f.leaving > 0)).toEqual([]);
});

test("under reduced motion a step does not travel, and still takes no press for 200 ms", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let got: Rec | null = null;
  for (let attempt = 0; attempt < 3 && !got; attempt++) {
    await reach(page, "platform", info.project.name);
    await outcome(page, "platform", "failed");
    await toOutcome(page, "platform", await holdCall(page, "platform"));
    await whileNew(page, "platform", "platform-send-retry");
    const box = (await page.getByTestId("platform-send-retry").boundingBox())!;
    await press(page, info.project.name, box);
    await expect(page.locator(`[data-testid="${SHEET.platform}"][data-unarmed]`)).toHaveCount(0);
    await frame2(page);
    const r = await stop(page);
    if (r.downs.some((d) => d.type === "pointerdown" && d.unarmed)) got = r;
  }
  if (!got) throw new Error("no tap landed while the step was new in three runs");
  const rec = got;
  expect(rec.frames.filter((f) => f.morph), "frames travelling").toEqual([]);
  expect(rec.heights, "height animations").toEqual([]);
  expect(rec.downs.filter((d) => d.type === "pointerdown").map((d) => d.unarmed)).toEqual([true]);
  expect(rec.clicks).toEqual([]);
  const first = rec.frames.find((f) => isOutcome(f.step))!;
  expect(first.unarmed).toBe(true);
  expect(rec.unarmedOff.find((t) => t > first.t)! - shownAt(rec, first)).toBeLessThanOrEqual(GUARD_MAX);
});

// Enter held from the grant's passphrase field: it submits once; the repeats press nothing on any step.
for (const { flow, o } of [
  { flow: "balance" as Flow, o: "sent" },
  { flow: "balance" as Flow, o: "notSent" },
  { flow: "platform" as Flow, o: "done" },
  { flow: "platform" as Flow, o: "failed" },
  { flow: "shielded" as Flow, o: "done" },
  { flow: "shielded" as Flow, o: "refused" },
  { flow: "route" as Flow, o: "sent" },
  { flow: "route" as Flow, o: "unknown" },
])
  test(`${flow} ${o}: Enter held from the passphrase field pays once and presses nothing after`, async ({ page }, info) => {
    await reach(page, flow, info.project.name, "&unlock=passphrase");
    await outcome(page, flow, o);
    await record(page, flow);
    await page.getByTestId(GO[flow]).tap();
    const field = page.getByTestId("grant-sheet").locator("input[type=password]");
    await field.waitFor({ timeout: 15_000 });
    await field.fill("demo");
    await field.focus();
    await page.keyboard.down("Enter");
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(30);
      await page.keyboard.down("Enter");
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(flow === "route" ? 2500 : 800);
    const rec = await stop(page);
    expect(rec.calls.filter((c) => c === CALL[flow]), "funds calls").toHaveLength(1);
    expect(rec.clicks.map((c) => c.target).filter((t) => t !== GO[flow] && t !== "grant-sheet-submit"), "presses after the passphrase").toEqual([]);
    expectTravels(rec, `${flow} ${o}`);
  });

// The outcome's Details panel measures the room above it once the sheet is at its own height: opened (and closed and
// opened again) while the sheet holds and travels, it neither loops nor leaves the sheet anywhere but its height.
// (Of the four flows only pay-a-contact's outcome has one on a phone; Shielded's Details is a sheet of its own.)
for (const { flow, o, toggle } of [{ flow: "balance" as Flow, o: "sent", toggle: "pay-balance-details-toggle" }])
  for (const cap of [false, true])
    test(`${flow} ${o}${cap ? ", 360 × 640 ×1.3" : ""}: Details opened while the outcome holds and travels measures once it lands`, async ({ page }, info) => {
      if (cap) await page.setViewportSize({ width: 360, height: 640 });
      await reach(page, flow, info.project.name, cap ? "&textScale=1.3" : "");
      await outcome(page, flow, o);
      const release = await holdCall(page, flow);
      await authorize(page, page.getByTestId(GO[flow]));
      // As the outcome commits (its hold), 150 ms in and 250 ms in (its travel), the toggle is clicked from the page.
      await page.evaluate(({ sheetId, toggle }) => {
        new MutationObserver((_, seen) => {
          const panel = document.querySelector<HTMLElement>(`[data-testid="${sheetId}"][data-step-travel]`);
          const t = panel?.querySelector<HTMLElement>(`[data-testid="${toggle}"]`);
          if (!panel || !t) return;
          seen.disconnect();
          t.click();
          setTimeout(() => panel.querySelector<HTMLElement>(`[data-testid="${toggle}"]`)?.click(), 150);
          setTimeout(() => panel.querySelector<HTMLElement>(`[data-testid="${toggle}"]`)?.click(), 250);
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-step-travel"] });
      }, { sheetId: SHEET[flow], toggle });
      await record(page, flow);
      await release(400);
      await expect(page.getByTestId(toggle)).toHaveAttribute("aria-expanded", "true", { timeout: 15_000 });
      await expect(page.locator("[data-step-travel]")).toHaveCount(0);
      await page.waitForTimeout(300);
      await frame2(page);
      const rec = await stop(page);
      expect(rec.heights.length, "travels").toBeGreaterThan(0);
      expectTravels(rec, `${flow} ${o} with Details`);
      await expect(page.getByTestId("screen-error")).toHaveCount(0);
      // Open, its panel is inside the sheet and the screen.
      const fits = await page.evaluate(({ sheetId, toggle }) => {
        const sheet = document.querySelector<HTMLElement>(`[data-testid="${sheetId}"]`)!.getBoundingClientRect();
        const panel = document.getElementById(document.querySelector(`[data-testid="${toggle}"]`)!.getAttribute("aria-controls")!)!.getBoundingClientRect();
        return panel.top >= sheet.top - 0.5 && panel.bottom <= Math.min(sheet.bottom, innerHeight) + 0.5;
      }, { sheetId: SHEET[flow], toggle });
      expect(fits, "the open Details inside the sheet").toBe(true);
    });

/** A press on the dimming above the sheet. */
const pressDimming = async (page: Page, flow: Flow, project: string) => {
  const top = (await page.getByTestId(SHEET[flow]).boundingBox())!.y;
  const at = { x: 20, y: Math.max(4, top / 2), width: 0, height: 0 };
  await press(page, project, at);
};

// Outside a step's guard, the dimming does what it does on main: closes a sheet that may close, and not one held open.
test("balance: the dimming does not close the sheet while it sends, and closes its outcome once the guard is over", async ({ page }, info) => {
  await reach(page, "balance", info.project.name);
  await outcome(page, "balance", "notSent");
  const release = await holdCall(page, "balance");
  await authorize(page, page.getByTestId(GO.balance));
  await expect(page.locator(`[data-testid="${SHEET.balance}"]:not([data-unarmed], [data-morph]) [data-testid="pay-balance-body"][data-step="running"]`)).toHaveCount(1, { timeout: 15_000 });
  await pressDimming(page, "balance", info.project.name);
  await page.waitForTimeout(300);
  await expect(page.getByTestId(SHEET.balance), "held open while it sends").toBeVisible();
  await release(0);
  await expect(page.locator(`[data-testid="${SHEET.balance}"]:not([data-unarmed], [data-morph]) [data-testid="pay-balance-outcome-title"]`)).toHaveCount(1, { timeout: 15_000 });
  await pressDimming(page, "balance", info.project.name);
  await expect(page.getByTestId(SHEET.balance)).toHaveCount(0);
});

test("platform: the dimming takes a sending sheet away once the guard is over, as on main", async ({ page }, info) => {
  await reach(page, "platform", info.project.name);
  await outcome(page, "platform", "done");
  const release = await holdCall(page, "platform");
  await authorize(page, page.getByTestId(GO.platform));
  await expect(page.locator(`[data-testid="${SHEET.platform}"]:not([data-unarmed], [data-morph]) [data-testid="platform-send-body"][data-step="running"]`)).toHaveCount(1, { timeout: 15_000 });
  await pressDimming(page, "platform", info.project.name);
  await expect(page.getByTestId(SHEET.platform)).toHaveCount(0);
  await release(0);
});

// A lost payment that settles changes only its words, as on main: nothing moves, nothing is guarded, Done takes the
// first press as it settles.
test("balance lost then sent: as it settles the sheet stays put, and Done takes the first press", async ({ page }, info) => {
  await reach(page, "balance", info.project.name, "&delay=150");
  await outcome(page, "balance", "lost");
  await authorize(page, page.getByTestId(GO.balance));
  await expect(page.getByTestId("pay-balance-outcome-title")).toHaveAttribute("data-state", "lost", { timeout: 15_000 });
  await page.waitForTimeout(400);
  await record(page, "balance");
  await page.waitForFunction(() => document.querySelector('[data-testid="pay-balance-outcome-title"]:not([data-state="lost"])'), undefined, { polling: "raf", timeout: 15_000 });
  const box = (await page.getByTestId("pay-balance-done").boundingBox())!;
  await press(page, info.project.name, box);
  await expect(page.getByTestId(SHEET.balance)).toHaveCount(0);
  const rec = await stop(page);
  const shown = rec.frames.filter((f) => f.step !== null);
  expect([...new Set(shown.map((f) => `${f.top}/${f.h}/${f.foot}`))], "the sheet per frame").toHaveLength(1);
  expect(shown.filter((f) => f.morph || f.unarmed), "travelling or guarded").toEqual([]);
  expect(rec.heights, "travels").toEqual([]);
  expect(rec.clicks.map((c) => c.target)).toEqual(["pay-balance-done"]);
});

// Every way a travel ends takes its mark off (the after-each check reads it): here the sheet closing while it travels.
test("platform failed: the sheet closed mid-travel leaves no travel and no mark", async ({ page }, info) => {
  await reach(page, "platform", info.project.name);
  await outcome(page, "platform", "failed");
  const release = await holdCall(page, "platform");
  await authorize(page, page.getByTestId(GO.platform));
  await expect.poll(() => page.evaluate((c) => window.__dwFixture!.calls.includes(c as never), CALL.platform), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(500);
  await holdTravel(page, "platform");
  await release(0);
  await expect(page.locator(`[data-testid="${SHEET.platform}"][data-step-travel]`)).toHaveCount(1, { timeout: 15_000 });
  // Its × from the page: a press would wait for the guard.
  await page.evaluate((sheetId) => document.querySelector<HTMLElement>(`[data-testid="${sheetId}"] .sheet-close`)!.click(), SHEET.platform);
  await expect(page.getByTestId(SHEET.platform)).toHaveCount(0);
});
