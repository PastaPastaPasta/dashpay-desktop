import { expect, test, type Page } from "@playwright/test";
import { openPhone, settle } from "./phone";

// A merchant's payment request on a phone (B2-10): who is paid, the amount once, on one edge; no
// status chip and no certificate sentence. A request nobody vouches for keeps its warning line.

const ADDRESS = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
const os = (name: string) => (name.startsWith("android") ? "android" : "ios");

async function openRequest(page: Page, project: string, uri: string) {
  await openPhone(page, "funded", "light", "", os(project));
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill(uri);
  await page.getByTestId("open-uri-open").tap();
  await page.getByTestId("pay-request").waitFor();
  await settle(page);
}

test("a checked request: Send to is the certificate's name, the amount once, no chip, one edge", async ({ page }, info) => {
  await openRequest(page, info.project.name, `dash:${ADDRESS}?amount=9&r=https://shop.example/pr/1042`);
  const panel = page.getByTestId("pay-request");
  await expect(page.getByTestId("pay-request-merchant")).toContainText("Send to");
  await expect(page.getByTestId("pay-request-name")).toHaveText("Example Shop Ltd");
  await expect(panel).not.toContainText(/verified/i);
  await expect(page.getByTestId("pay-request-verified-note")).toHaveCount(0);
  await expect(page.getByTestId("pay-request-host")).toHaveCount(0);
  await expect(page.getByTestId("pay-request-total")).toHaveCount(0);
  await expect(page.getByTestId("pay-request-output-0")).toHaveCount(0);
  await expect(page.getByTestId("pay-request-memo")).toContainText("Order #A-1042");
  await expect(panel.locator(".amount-number")).toHaveCount(1);
  await expect(page.getByTestId("pay-request-back")).toHaveCount(0);
  // One left edge: the title and every row's label start where the card's content starts.
  const edges = await panel.evaluate((p) => [p.querySelector("h2")!, ...p.querySelectorAll(".detail-label")].map((e) => Math.round(e.getBoundingClientRect().left)));
  expect(new Set(edges).size, `edges ${edges}`).toBe(1);
  // The review still shows every address the request pays, before the PIN.
  await page.getByTestId("pay-request-review").tap();
  await expect(page.getByTestId("pay-confirm")).toBeVisible();
  await expect(page.getByTestId("pay-confirm")).toContainText(ADDRESS.slice(0, 8));
  await expect(page.getByTestId("pay-confirm")).not.toContainText(/verified/i);
});

test("an unchecked request: Send to is the host, its warning line kept, never the word unverified", async ({ page }, info) => {
  await openRequest(page, info.project.name, "dash:?r=https://unsigned.example/invoice/19");
  const panel = page.getByTestId("pay-request");
  await expect(page.getByTestId("pay-request-merchant")).toContainText("unsigned.example");
  await expect(page.getByTestId("pay-request-unverified-note")).toHaveText("Nobody confirms who sent this request. Send only if you trust unsigned.example.");
  await expect(panel).not.toContainText(/verified/i);
  await page.getByTestId("pay-request-review").tap();
  await expect(page.getByTestId("pay-confirm-request-unverified")).toBeVisible();
  await expect(page.getByTestId("pay-confirm-request-merchant")).not.toContainText(/verified/i);
});
