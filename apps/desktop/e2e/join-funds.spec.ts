import { expect, test, type Page } from "@playwright/test";
import { LANGUAGES } from "../src/i18n";
import { seriousAxeViolations } from "./axe";
import { setDash, setShielded } from "./dashpay";
import { fixtureUrl, fontsReady, trackPageErrors } from "./helpers";
import { overflow } from "./pseudo";

// Joining DashPay without the Dash for it: the Join page says what to add and leads to Receive, no
// step suggests funds the wallet lacks, and Dash that arrives turns the page into the usual one.

const NO_SHIELDED = { balance: "0", notes: undefined };

async function open(page: Page, scenario: string, extra = "") {
  const errors = trackPageErrors(page);
  await page.goto(fixtureUrl(scenario, "light", extra));
  await page.getByTestId("toolbar").waitFor();
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "joinDashPay" }));
  await expect(page.getByTestId("page-joinDashPay")).toBeVisible();
  await fontsReady(page);
  return errors;
}

const shortfall = (page: Page) => page.getByTestId("join-shortfall");
const create = (page: Page) => page.getByTestId("join-create");
const receive = (page: Page) => page.getByTestId("join-receive");

/** Where the page's controls are. */
const places = (page: Page) =>
  page.evaluate(() =>
    [".join-intro", ".join-actions > :first-child", '[data-testid="join-invitation"]', '[data-testid="join-faq"]', '[data-testid="join-readiness"]'].map((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return [s, r.x, r.y, r.width, r.height];
    }),
  );

test("with no Dash the page says what to add, and its button opens Receive", async ({ page }) => {
  const errors = await open(page, "empty-activity");
  await expect(shortfall(page)).toHaveText("Add about 0.031 tDASH to create a username.");
  await expect(create(page)).toHaveCount(0);
  await expect(page.getByTestId("join-shielded-readiness")).toHaveCount(0);
  await expect(page.getByTestId("join-invitation")).toBeEnabled();
  await page.getByTestId("join-advanced").click();
  await expect(page.getByTestId("join-identity-only")).toBeDisabled();
  expect(await seriousAxeViolations(page)).toEqual([]);
  await expect(receive(page)).toHaveText("Receive Dash");
  await receive(page).click();
  await expect(page.getByTestId("page-receive")).toBeVisible();
  expect(errors).toEqual([]);
});

test("with some Dash it says how much more", async ({ page }) => {
  await open(page, "empty-activity");
  await setDash(page, 1_500_000);
  await expect(shortfall(page)).toHaveText("Add about 0.016 tDASH more to create a username.");
  await expect(receive(page)).toBeVisible();
});

test("Dash that arrives turns the page into the usual one, and nothing moves", async ({ page }) => {
  await open(page, "empty-activity");
  await expect(shortfall(page)).toBeVisible();
  const before = await places(page);
  await receive(page).focus();
  await setDash(page, 3_100_000, true);
  await expect(shortfall(page)).toHaveText("Your Dash is arriving. You can create a username once it confirms.");
  await expect(create(page)).toHaveCount(0);
  expect(await places(page)).toEqual(before);
  await setDash(page, 3_100_000);
  await expect(create(page)).toBeEnabled();
  await expect(create(page)).toBeFocused();
  await expect(shortfall(page)).toHaveCount(0);
  await expect(page.getByText("Your Dash is arriving.")).toBeHidden();
  expect(await places(page)).toEqual(before);
  await create(page).click();
  // What the page asked for pays the next step's price, or shields the tip's amount.
  await expect(page.getByTestId("privacy-tip")).toContainText("0.03 tDASH");
  await expect(page.getByTestId("registration-source-total")).toHaveText("0.0300226 tDASH");
});

test("the payment step never suggests shielding Dash the wallet lacks", async ({ page }) => {
  await open(page, "empty-activity");
  await setDash(page, 3_100_000);
  await create(page).click();
  await expect(page.getByTestId("privacy-shield-first")).toBeEnabled();
  await setDash(page, 0);
  await expect(page.getByTestId("registration-no-funds")).toHaveText("Add about 0.031 tDASH to create a username.");
  await expect(page.getByTestId("registration-pay-with").getByRole("heading")).toHaveText("Pay for your username");
  for (const id of ["privacy-tip", "privacy-shield-first", "privacy-without", "registration-next", "registration-source-cost"]) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.getByTestId("registration-cancel")).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);
  await page.getByTestId("registration-receive").click();
  await expect(page.getByTestId("page-receive")).toBeVisible();
});

test("Shielded funds that rest are waited for, with no Dash to shield or pay from", async ({ page }) => {
  await open(page, "empty-activity");
  await setShielded(page, { balance: "10000000000", notes: undefined, restingUntil: 1_900_000_000 });
  await expect(page.getByTestId("join-shielded-readiness-summary")).toHaveText("Your Shielded funds need a little longer before they can pay.");
  await create(page).click();
  await expect(page.getByTestId("privacy-tip")).toHaveAttribute("data-kind", "resting");
  await expect(page.getByTestId("privacy-shield-first")).toHaveCount(0);
  await expect(page.getByTestId("privacy-without")).toHaveCount(0);
});

test("a Platform balance that can pay keeps Create username, and is the source offered", async ({ page }) => {
  await open(page, "empty");
  await setShielded(page, NO_SHIELDED);
  await expect(page.getByTestId("join-shielded-readiness")).toHaveCount(0);
  await expect(shortfall(page)).toHaveCount(0);
  await create(page).click();
  await expect(page.getByTestId("pay-with-platform").getByRole("radio")).toBeChecked();
  await expect(page.getByTestId("privacy-shield-first")).toHaveCount(0);
  await expect(page.getByTestId("privacy-advanced")).toHaveCount(0);
  await page.getByTestId("registration-next").click();
  await expect(page.getByTestId("registration-name-field")).toBeVisible();
});

for (const [width, height] of [[1280, 820], [920, 600]] as const)
  test(`the lines and the button fit in every language (${width}x${height})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await open(page, "empty-activity");
    for (const { tag } of LANGUAGES) {
      await page.evaluate((l) => window.__dwFixture!.setLanguage(l), tag);
      for (const [duffs, confirming] of [[0, false], [1_500_000, false], [3_100_000, true], [3_100_000, false]] as const) {
        await setDash(page, duffs, confirming);
        await expect(duffs === 3_100_000 && !confirming ? create(page) : receive(page)).toBeVisible();
        expect(await overflow(page), `${tag} ${duffs}`).toEqual([]);
      }
    }
  });
