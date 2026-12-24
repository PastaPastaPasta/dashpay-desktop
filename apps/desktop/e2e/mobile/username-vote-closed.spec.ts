import { authorize } from "../helpers";
import { anotherAfterPaying, closedOnTheNameStep, closesAfterPaying, closesAtConfirm, INVITED, ownVoteStillAnswers, PAID, stopsBeforePaying, uncheckedOnTheNameStep } from "../voteClosed";
import { expect, test, type Page } from "./base";
import { openPhone, tab } from "./phone";
import { UNNAMED_EXPECTED } from "./unnamed";

// The phone's part of username-vote-closed.spec.ts: every state in every language, and no line about the money under the
// action bar.

const WAYS: Record<string, { scenario: string; paid: string | null; name: (page: Page) => Promise<void> }> = {
  "of a new identity": {
    scenario: "dashpay-no-identity",
    paid: PAID,
    name: async (page) => {
      await tab(page, "contacts");
      await page.getByTestId("join-create").tap();
    },
  },
  "from the DashPay balance": {
    scenario: "dashpay-one-username",
    paid: null,
    name: async (page) => {
      await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "profile" }));
      await page.getByTestId("profile-usernames-row").tap();
      await page.getByTestId("profile-usernames-row-sheet").getByTestId("profile-add-username").tap();
    },
  },
  "from an invitation": {
    scenario: "invitation-contested",
    paid: INVITED,
    name: async (page) => {
      await page.getByTestId("home-invitation-card").locator("button, a").first().tap();
      await page.getByTestId("claim-accept").tap();
    },
  },
};

const osOf = (project: string) => (project.startsWith("android") ? "android" : "ios");
/** A username paid from the DashPay balance opens its PIN step with no words of its own, as it did before this spec. */
const UNNAMED = { type: UNNAMED_EXPECTED, description: "platformOp@registration-confirm" };
const press = (page: Page) => (testId: string) => page.getByTestId(testId).tap();
const pay = (page: Page) => () => authorize(page, page.getByTestId("registration-pay"));

async function start(page: Page) {
  await page.getByTestId("registration-name-field").fill("wilma");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await page.getByTestId("registration-next").tap();
  await page.getByTestId("instant-offer-decline").tap();
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  await pay(page)();
  await expect(page.getByTestId("registration-screen")).toBeVisible();
}

for (const [way, { scenario, paid, name }] of Object.entries(WAYS))
  for (const [width, height] of [[390, 844], [320, 568]]) {
    test(`a closed vote ${way} is not offered nor paid for, in every language at ${width}x${height}`, async ({ page }, info) => {
      test.slow();
      if (paid === null) info.annotations.push(UNNAMED);
      await page.setViewportSize({ width, height });
      await openPhone(page, scenario, "light", "", osOf(info.project.name));
      await name(page);
      await closedOnTheNameStep(page, true);
      await uncheckedOnTheNameStep(page, press(page), true);
      await closesAtConfirm(page, "wilma", press(page), pay(page), true);
    });

    if (paid === null) continue;
    test(`a registration ${way} that waited for a closed vote stops unpaid, in every language at ${width}x${height}`, async ({ page }, info) => {
      test.slow();
      await page.setViewportSize({ width, height });
      await openPhone(page, scenario, "light", "", osOf(info.project.name));
      await name(page);
      await start(page);
      await stopsBeforePaying(page, press(page), true);
    });

    test(`a registration ${way} whose vote closed says what became of the money, in every language at ${width}x${height}`, async ({ page }, info) => {
      test.slow();
      // The next name is paid from the DashPay balance, as above.
      info.annotations.push(UNNAMED);
      await page.setViewportSize({ width, height });
      await openPhone(page, scenario, "light", "", osOf(info.project.name));
      await name(page);
      await start(page);
      await closesAfterPaying(page, paid, true);
      await anotherAfterPaying(page, paid, press(page), pay(page), true);
    });
  }

test("the wallet's own open vote is still answered, at no charge", async ({ page }, info) => {
  test.slow();
  info.annotations.push(UNNAMED);
  const { scenario, name } = WAYS["from the DashPay balance"];
  await openPhone(page, scenario, "light", "", osOf(info.project.name));
  await name(page);
  await ownVoteStillAnswers(page, press(page), pay(page));
});
