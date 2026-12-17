import { expect, test, type Page } from "./base";
import { authorize } from "../helpers";
import { openPhone, tab } from "./phone";

// A payment from a balance whose reply was lost, on a phone: when the read after the loss settles it while
// its sheet is open, the sheet says how it settled in place (its words change, nothing moves, nothing under
// a finger turns into an action that pays), and the form behind it says nothing until the sheet is gone.

type Frame = { title: string | null; line: string; height: number | null; top: number | null; close: string | null; buttons: string[] };

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function sample(page: Page) {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    (window as unknown as { __frames: Frame[] }).__frames = frames;
    const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const tick = () => {
      const sheet = q("pay-balance-sheet");
      const r = sheet?.getBoundingClientRect();
      frames.push({
        title: q("pay-balance-outcome-title")?.textContent ?? null,
        line: q("pay-lock-resolve")?.textContent ?? "",
        height: r ? r.height : null,
        top: r ? r.top : null,
        close: (() => {
          const x = sheet?.querySelector(".sheet-close")?.getBoundingClientRect();
          return x && x.width > 0 ? `${Math.round(x.left)},${Math.round(x.top)}` : null;
        })(),
        buttons: [...(q("pay-balance-body")?.querySelectorAll<HTMLElement>(".sheet-actions button") ?? [])].map((b) => {
          const x = b.getBoundingClientRect();
          return `${b.textContent}@${Math.round(x.left)},${Math.round(x.top)},${Math.round(x.width)}`;
        }),
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

for (const [outcome, title, finish] of [["sent", "Payment sent", "Done"], ["notSent", "Payment not sent", "Back to payment"]] as const)
  for (const [w, h] of [[360, 640], [390, 844]] as const)
    for (const scale of ["1", "1.3"])
      test(`lost then ${outcome} at ${w} × ${h}, text ${scale}: the sheet changes only its words, the form says nothing behind it`, async ({ page }, info) => {
        await page.setViewportSize({ width: w, height: h });
        await openPhone(page, "dashpay-registered", "light", `&delay=150${scale === "1" ? "" : `&textScale=${scale}`}`, os(info.project.name));
        await tab(page, "contacts");
        await page.getByTestId("contacts-group-contacts").getByTestId("contact-row").first().tap();
        await page.getByTestId("contact-pay").tap();
        await page.getByTestId("pay-from-fold").tap();
        await page.getByTestId("pay-from-platform").tap();
        await page.getByTestId("pay-amount").tap();
        for (const k of "0.1") await page.getByTestId(`amount-key-${k === "." ? "point" : k}`).tap();
        await page.getByTestId("pay-continue").tap();
        await page.getByTestId("pay-balance-go").waitFor();
        await page.evaluate((o) => {
          const p = window.__dwFixture!.world.pending.platform!;
          p.loseReply = true;
          if (o === "notSent") p.nextPayout = "notSent";
        }, outcome);
        await sample(page);
        await authorize(page, page.getByTestId("pay-balance-go"));
        await expect(page.getByTestId("pay-balance-outcome-title")).toHaveText(title, { timeout: 15_000 });
        // Two frames more: what the settled sheet keeps.
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const frames = await page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
        const shown = frames.filter((f) => f.title !== null);
        for (const f of shown) expect(f.line, `the form's line behind "${f.title}"`).toBe("");
        const unknown = shown.filter((f) => f.title === "Payment status unknown");
        const settled = shown.filter((f) => f.title === title);
        expect(unknown.length + settled.length).toBe(shown.length);
        expect(unknown.length).toBeGreaterThan(0);
        const last = unknown.at(-1)!;
        for (const f of settled) {
          expect(f.height).toBe(last.height);
          expect(f.top).toBe(last.top);
          expect(f.close).toBe(last.close);
          expect(f.buttons.map((b) => b.split("@")[1])).toEqual(last.buttons.map((b) => b.split("@")[1]));
          expect(f.buttons.map((b) => b.split("@")[0])).toEqual(["Show in Activity", finish]);
        }
        expect(last.buttons.map((b) => b.split("@")[0])).toEqual(["Show in Activity", "Close"]);
        expect(last.close).not.toBeNull();
      });
