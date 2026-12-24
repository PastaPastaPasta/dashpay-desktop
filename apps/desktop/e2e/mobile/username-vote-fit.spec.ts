import { walkVote } from "../usernameVoteFit";
import { test, type Page } from "./base";
import { openPhone, tab } from "./phone";

// The vote, its fee and the money at risk fit in every shipped language on a phone, a small one too.

const join = async (page: Page, name: string) => {
  await tab(page, "contacts");
  await page.getByTestId("join-create").tap();
  await page.getByTestId("registration-name-field").fill(name);
};

const WAYS: Record<string, { scenario: string; extra?: string; name: (page: Page) => Promise<void> }> = {
  "of a new identity": { scenario: "dashpay-no-identity", extra: "&mainnetLook=1", name: (page) => join(page, "satoshi-fan") },
  "from the DashPay balance": {
    scenario: "dashpay-one-username",
    name: async (page) => {
      await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "profile" }));
      await page.getByTestId("profile-usernames-row").tap();
      await page.getByTestId("profile-usernames-row-sheet").getByTestId("profile-add-username").tap();
      await page.getByTestId("registration-name-field").fill("diana");
    },
  },
  "from an invitation": {
    scenario: "invitation-contested",
    name: async (page) => {
      await page.getByTestId("home-invitation-card").locator("button, a").first().tap();
      await page.getByTestId("claim-accept").tap();
      await page.getByTestId("registration-name-field").fill("diana");
    },
  },
  "with no known end": { scenario: "dashpay-no-identity", name: (page) => join(page, "carol") },
};

for (const [way, { scenario, extra, name }] of Object.entries(WAYS))
  for (const width of [390, 320])
    test(`a voted username ${way} fits in every language at ${width}`, async ({ page }, info) => {
      test.slow();
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await openPhone(page, scenario, "light", extra ?? "", info.project.name.startsWith("android") ? "android" : "ios");
      await name(page);
      await walkVote(page, (testId) => page.getByTestId(testId).tap());
    });
