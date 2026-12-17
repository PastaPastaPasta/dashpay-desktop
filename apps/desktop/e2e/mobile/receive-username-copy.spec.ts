import { expect, test, type Page } from "./base";
import { fromMore, openPhone, settle } from "./phone";

// Receive's @username copies on a tap, as the address does: the username, confirmed in place (the check and a line
// for a screen reader, no toast), the line keeping its box, its tap as tall as a tap target.

const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function receiveWithUsername(page: Page, project: string, theme: "light" | "dark" = "light") {
  await page.addInitScript(() => {
    const w = window as unknown as { __clip: string[] };
    w.__clip = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => w.__clip.at(-1) ?? "", writeText: async (t: string) => void w.__clip.push(t) } });
  });
  await openPhone(page, "dashpay-registered", theme, "", os(project));
  await fromMore(page, "settings-advanced");
  await page.getByTestId("settings-username-in-requests").check();
  await page.getByTestId("compact-back").tap();
  await page.getByTestId("tab-home").tap();
  await page.getByTestId("shortcut-receive").tap();
  await expect(page.getByTestId("receive-username")).toHaveText(/^@\S+$/);
  await settle(page);
}

test("a tap copies the username, said in place with no toast", async ({ page }, info) => {
  await receiveWithUsername(page, info.project.name);
  const line = page.getByTestId("receive-username");
  const username = (await line.innerText()).trim().replace(/^@/, "");
  await line.tap();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __clip: string[] }).__clip)).toEqual([username]);
  await expect(line).toHaveAttribute("data-copied");
  await expect(line.getByTestId("copied")).toBeVisible();
  await expect(page.getByTestId("receive-username-status")).toHaveText("Copied");
  await expect(page.locator(".toast, [data-testid^='toast']")).toHaveCount(0);
});

test("the line keeps its box, centred under the code, and its tap is a full target", async ({ page }, info) => {
  await receiveWithUsername(page, info.project.name);
  const m = await page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('[data-testid="receive-username"]')!;
    const text = line.querySelector(".receive-username-text")!.getBoundingClientRect();
    const qr = document.querySelector('[data-testid="receive-qr"]')!.getBoundingClientRect();
    const box = line.getBoundingClientRect();
    const hits = [-20, 20].map((dy) => line.contains(document.elementFromPoint(text.left + text.width / 2, box.top + box.height / 2 + dy)));
    return { height: box.height, lineHeight: parseFloat(getComputedStyle(line).lineHeight), textCentre: text.left + text.width / 2, qrCentre: qr.left + qr.width / 2, hits };
  });
  expect(m.height, "the line's height").toBeCloseTo(m.lineHeight, 0);
  expect(Math.abs(m.textCentre - m.qrCentre), "the username centred under the code").toBeLessThanOrEqual(1);
  expect(m.hits, "a tap 20 px above and below its centre lands on it").toEqual([true, true]);
});
