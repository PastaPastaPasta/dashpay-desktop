import { expect, test } from "@playwright/test";
import { XSS_PAYLOADS } from "../src/fixture/wallet";

// U6: attacker-controlled text (labels, names) renders as text and never runs.
test("XSS payloads in a label, a contact name and the wallet name render as text", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?scenario=xss");
  await page.getByTestId("hero").waitFor();
  await expect(page.getByTestId("toolbar")).toContainText(XSS_PAYLOADS.walletName);
  await expect(page.locator(".tx-row-title").first()).toHaveText(XSS_PAYLOADS.label);
  await expect(page.locator(".tx-row-title", { hasText: XSS_PAYLOADS.contact })).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __xss?: string }).__xss)).toBeUndefined();
  expect(await page.locator('img[src="x"], svg[onload]').count()).toBe(0);
  // Only index.html's own scripts: no inline script, the web view floor's two classic files
  // (#2309), and the bundle's modules under /assets/. An injected script, inline, classic or
  // module, fails here.
  const scripts = await page.locator("script").evaluateAll((all) =>
    all.map((s) => ({ src: s.getAttribute("src"), module: s.getAttribute("type") === "module", text: s.getAttribute("src") ? "" : (s.textContent ?? "") })),
  );
  // A local run against `pnpm dev` (Vite's dev server serves its client as JavaScript; the preview
  // build CI tests answers that path with the page) also has Vite's client, the entry's source and
  // React refresh's inline preamble: only those are left out.
  const dev = ((await page.request.get("/@vite/client")).headers()["content-type"] ?? "").includes("javascript");
  const own = scripts.filter(
    (s) => !(dev && s.module && (s.src === "/@vite/client" || s.src === "/src/main.tsx" || (s.src === null && s.text.includes('"/@react-refresh"')))),
  );
  expect(own.filter((s) => s.src === null)).toEqual([]);
  expect(own.filter((s) => !s.module).map((s) => s.src)).toEqual(["/webview-floor-syntax.js", "/webview-floor.js"]);
  expect(own.filter((s) => s.module && !s.src!.startsWith("/assets/")).map((s) => s.src)).toEqual([]);
  expect(errors).toEqual([]);
});
