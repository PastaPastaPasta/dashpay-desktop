import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "../helpers";

// A tablet in landscape: the regular layout's PIN lock on a short screen, with no lock report, a
// one-line report and a report of three. Nothing on it overlaps anything else, and every control can
// be brought on screen and pressed: the lock scrolls when it is taller than the screen, and the pad's
// gaps give before its keys or any text do.

async function tabletLock(page: Page, size: { width: number; height: number }, items: number, scale: string, os: "ios" | "android") {
  await page.setViewportSize(size);
  await page.goto(fixtureUrl(items ? "lock-report-omitted" : "funded", "light", `&device=${os}&unlock=pin-nobio&prompt=cancel&textScale=${scale}`));
  // The wallet is open first, so the lock screen has its Quick receive and Scan to pay to lay out.
  await expect(page.getByTestId("page-home")).toBeVisible({ timeout: 20_000 });
  if (items) await page.evaluate((n) => {
    const w = window.__dwFixture!.world;
    w.cut = { flows: w.cut.flows.slice(0, n), flowsOmitted: 0 };
  }, items);
  await expect.poll(async () => {
    await page.evaluate(() => window.__dwFixture?.shellCommand({ kind: "lock" }));
    return page.getByTestId("lock-screen").count();
  }, { timeout: 20_000 }).toBe(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact");
  await page.evaluate(() => {
    window.__dwFixture!.shellEvent({ kind: "presence", state: "away" });
    window.__dwFixture!.shellEvent({ kind: "presence", state: "front" });
  });
  await expect(page.getByTestId("lock-pin-keys")).toBeVisible();
  await expect(page.getByTestId("lock-quick")).toBeVisible();
  if (items) await expect(page.getByTestId("lock-report-flow")).toHaveCount(items);
  await page.evaluate(() => document.fonts.ready);
}

/** Every painted block on the lock against every other: none may intersect. */
async function overlaps(page: Page) {
  return page.getByTestId("lock-screen").evaluate((root) => {
    const sel = ".pin-lock-brand, #lock-title, [data-testid=lock-pin-dots], [data-testid=lock-error], [data-testid=lock-forgot], [data-testid=lock-report], [data-testid=lock-quick], .pin-lock-pad";
    const boxes = [...root.querySelectorAll<HTMLElement>(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.textContent !== null;
    }).map((el) => ({ el, id: el.dataset.testid ?? el.id ?? el.className, r: el.getBoundingClientRect() }));
    const out: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 0.5 && h > 0.5) out.push(`${a.id} ~ ${b.id} (${h.toFixed(1)} px)`);
    }
    return out;
  });
}

/** Every control, once scrolled into view, is the thing a press at its centre lands on. */
async function unreachable(page: Page) {
  const out: string[] = [];
  for (const control of await page.getByTestId("lock-screen").locator("button:visible").all()) {
    await control.scrollIntoViewIfNeeded();
    const ok = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight + 0.5) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === el || el.contains(hit));
    });
    if (!ok) out.push((await control.getAttribute("data-testid")) ?? (await control.innerText()));
  }
  return out;
}

const SIZES = [{ width: 960, height: 600 }, { width: 1024, height: 600 }, { width: 1280, height: 720 }, { width: 1024, height: 480 }];
for (const size of SIZES)
  for (const items of [0, 1, 3])
    for (const scale of ["1", "1.3"])
      test(`a ${size.width} × ${size.height} tablet lock, ${items} report item(s), text ${scale}: nothing overlaps, every control reachable`, async ({ page }, info) => {
        test.skip(info.project.name === "iphone-chromium", "two engines are enough here");
        await tabletLock(page, size, items, scale, info.project.name === "android-chromium" ? "android" : "ios");
        expect(await overlaps(page)).toEqual([]);
        expect(await unreachable(page)).toEqual([]);
        // The keys keep their size: only the gaps give on a short screen.
        const key = (await page.getByTestId("lock-pin-key-5").boundingBox())!;
        expect(key.height).toBeGreaterThanOrEqual(47.5);
      });
