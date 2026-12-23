import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_PASSPHRASE } from "../src/fixture/scenarios";
import { fixtureUrl, network, trackPageErrors } from "./helpers";

// The network goes while the app is open (src/api/queryDefaults.ts): what dw-app answers by itself is still
// read, what it can't answer says so, and the network's return heals it without a restart.

const lock = (page: Page) => page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "lock" }));
async function unlock(page: Page) {
  await page.getByTestId("lock-field").fill(FIXTURE_PASSPHRASE);
  await page.getByTestId("lock-field").press("Enter");
}

for (const when of ["before the lock", "at the lock screen"] as const)
  test(`a wallet opens with no network, gone ${when}`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("locked", "light"));
    await unlock(page);
    await expect(page.getByTestId("hero")).toBeVisible();
    if (when === "before the lock") await network(page, false);
    await lock(page);
    await expect(page.getByTestId("lock-field")).toBeVisible();
    await network(page, false);
    await unlock(page);
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    await expect(page.getByTestId("hero")).toContainText("32.04698287");
    expect(errors).toEqual([]);
  });

test("a page opened with no network reads what the app has", async ({ page }) => {
  await page.goto(fixtureUrl("dashpay-registered", "light"));
  await expect(page.getByTestId("hero")).toBeVisible();
  await network(page, false);
  await page.getByTestId("sidebar-contacts").click();
  await expect(page.getByTestId("contacts-list").locator("li, [role=option], button").first()).toBeVisible();
});

test("contacts that can't be read with no network say so, never that there are none, and come with the network", async ({ page }) => {
  await page.goto(fixtureUrl("dashpay-registered", "light"));
  await expect(page.getByTestId("hero")).toBeVisible();
  await network(page, false);
  await page.evaluate(() => window.__dwFixture!.fail("dashpay_contacts", "none"));
  await page.getByTestId("sidebar-contacts").click();
  await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();
  await page.evaluate(() => window.__dwFixture!.fail("dashpay_contacts", null));
  await network(page, true);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
});
