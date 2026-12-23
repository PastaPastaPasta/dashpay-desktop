import { expect, test, type Page } from "./base";
import { LANGUAGES } from "../../src/i18n";
import { setDash, setShielded } from "../dashpay";
import { trackPageErrors } from "../helpers";
import { horizontalOverflow, openPhone, settle, tab } from "./phone";

// Joining DashPay without the Dash for it, on a phone (e2e/join-funds.spec.ts).

async function open(page: Page, scenario = "empty-activity") {
  const errors = trackPageErrors(page);
  await openPhone(page, scenario);
  await tab(page, "contacts");
  await page.getByTestId("join-intro").waitFor();
  await settle(page);
  return errors;
}

const places = (page: Page) =>
  page.evaluate(() =>
    [".join-intro", ".join-actions > :first-child", '[data-testid="join-invitation"]', '[data-testid="join-faq"]'].map((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return [s, r.x, r.y, r.width, r.height];
    }),
  );

test("with no Dash: what to add and Receive Dash; Dash that arrives moves nothing and the username is next", async ({ page }) => {
  const errors = await open(page);
  const line = page.getByTestId("join-shortfall");
  await expect(line).toContainText("to create a username.");
  await expect(line).toContainText("0.031");
  await expect(page.getByTestId("join-create")).toHaveCount(0);
  await expect(page.getByTestId("join-shielded-readiness")).toHaveCount(0);
  const before = await places(page);
  await setDash(page, 1_500_000);
  await expect(line).toContainText("0.016");
  expect(await places(page)).toEqual(before);
  await setDash(page, 3_100_000, true);
  await expect(line).toHaveText("Your Dash is arriving. You can create a username once it confirms.");
  expect(await places(page)).toEqual(before);
  await setDash(page, 3_100_000);
  await expect(page.getByTestId("join-create")).toBeEnabled();
  expect(await places(page)).toEqual(before);
  await page.getByTestId("join-create").tap();
  await expect(page.getByTestId("registration-name-field")).toBeVisible();
  expect(errors).toEqual([]);
});

test("Receive Dash opens Receive", async ({ page }) => {
  await open(page);
  await page.getByTestId("join-receive").tap();
  await expect(page.getByTestId("page-receive")).toBeVisible();
});

test("a Platform balance that alone can pay is chosen without asking", async ({ page }) => {
  await open(page, "empty");
  await setShielded(page, { balance: "0", notes: undefined });
  await page.getByTestId("join-create").tap();
  await expect(page.getByTestId("registration-name-field")).toBeVisible();
});

for (const [width, height] of [[390, 844], [320, 568]] as const)
  test(`the lines and the button fit in every language (${width}x${height})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await open(page);
    for (const { tag } of LANGUAGES) {
      await page.evaluate((l) => window.__dwFixture!.setLanguage(l), tag);
      for (const [duffs, confirming] of [[0, false], [1_500_000, false], [3_100_000, true]] as const) {
        await setDash(page, duffs, confirming);
        await expect(page.getByTestId("join-receive")).toBeVisible();
        expect(await horizontalOverflow(page), `${tag} ${duffs}`).toEqual([]);
      }
    }
  });
