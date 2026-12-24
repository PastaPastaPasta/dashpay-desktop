import { expect, test, type Page } from "@playwright/test";
import { payFrom, payFromDashWallet } from "./dashpay";
import { authorize, fixtureUrl, trackPageErrors } from "./helpers";
import { anotherAfterPaying, closedOnTheNameStep, closesAfterPaying, closesAtConfirm, INVITED, ownVoteStillAnswers, PAID, stopsBeforePaying, uncheckedOnTheNameStep } from "./voteClosed";

// A username vote takes new contenders only at its start: a name whose vote is closed, or could not be read, is never
// offered nor paid for, whatever pays; and what a registration says when its vote closed on the way.

const go = (page: Page, route: "joinDashPay" | "profile") => page.evaluate((r) => window.__dwFixture!.shellCommand({ kind: "navigate", route: r }), route);
const join = async (page: Page, pay: (page: Page) => Promise<void>) => {
  await go(page, "joinDashPay");
  await page.getByTestId("join-create").click();
  await pay(page);
};
const press = (page: Page) => (testId: string) => page.getByTestId(testId).click();
const pay = (page: Page) => () => authorize(page, page.getByTestId("registration-pay"));

interface Way {
  scenario: string;
  extra?: string;
  /** To the name step. */
  name: (page: Page) => Promise<void>;
  /** What a registration says once its vote closed after the payment; `null`: this way makes no identity. */
  paid: string | null;
}

const WAYS: Record<string, Way> = {
  "from the Dash wallet": { scenario: "dashpay-no-identity", extra: "&network=mainnet", name: (page) => join(page, payFromDashWallet), paid: PAID },
  "from Shielded": { scenario: "dashpay-no-identity", name: (page) => join(page, (p) => payFrom(p, "shielded")), paid: PAID },
  "from Platform": { scenario: "dashpay-no-identity", name: (page) => join(page, (p) => payFrom(p, "platform")), paid: PAID },
  "for another username": {
    scenario: "dashpay-one-username",
    name: async (page) => {
      await go(page, "profile");
      await page.getByTestId("profile-add-username").click();
    },
    paid: null,
  },
  "from an invitation": {
    scenario: "invitation-contested",
    name: async (page) => {
      await page.getByTestId("saved-links").getByTestId("saved-link-open").first().click();
      await page.getByTestId("claim-accept").click();
    },
    paid: INVITED,
  },
};

async function open(page: Page, { scenario, extra, name }: Way) {
  const errors = trackPageErrors(page);
  await page.goto(fixtureUrl(scenario, "light", extra ?? ""));
  await page.getByTestId("toolbar").waitFor();
  await name(page);
  await page.getByTestId("registration-name-field").waitFor();
  return errors;
}

/** A registration of "wilma", which the network votes on, started. */
async function start(page: Page) {
  await page.getByTestId("registration-name-field").fill("wilma");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await page.getByTestId("registration-next").click();
  await page.getByTestId("instant-offer-decline").click();
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  await pay(page)();
  await expect(page.getByTestId("registration-screen")).toBeVisible();
}

for (const [who, way] of Object.entries(WAYS)) {
  test(`a closed vote is not offered ${who}`, async ({ page }) => {
    const errors = await open(page, way);
    await closedOnTheNameStep(page);
    await uncheckedOnTheNameStep(page, press(page));
    await expect(page.getByTestId("registration-name-field")).toBeFocused();
    expect(errors).toEqual([]);
  });

  test(`a vote that closes at Confirm is refused unpaid ${who}`, async ({ page }) => {
    const errors = await open(page, way);
    await closesAtConfirm(page, "wilma", press(page), pay(page));
    expect(errors).toEqual([]);
  });

  if (way.paid !== null) {
    test(`a registration that waited for a closed vote stops unpaid ${who}`, async ({ page }) => {
      const errors = await open(page, way);
      await start(page);
      await stopsBeforePaying(page, press(page));
      expect(errors).toEqual([]);
    });

    test(`a vote that closed after the payment says where it is, and its identity takes another name ${who}`, async ({ page }) => {
      const errors = await open(page, way);
      await start(page);
      await closesAfterPaying(page, way.paid!);
      await anotherAfterPaying(page, way.paid!, press(page), pay(page));
      expect(errors).toEqual([]);
    });
  }
}

test("the wallet's own open vote is still answered, at no charge", async ({ page }) => {
  test.slow();
  const errors = await open(page, WAYS["for another username"]);
  await ownVoteStillAnswers(page, press(page), pay(page));
  expect(errors).toEqual([]);
});

for (const size of [{ width: 1280, height: 820 }, { width: 920, height: 600 }]) {
  test(`a closed vote's texts fit in every language on the name step and Confirm at ${size.width}`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(size);
    await open(page, WAYS["from the Dash wallet"]);
    await closedOnTheNameStep(page, true);
    await uncheckedOnTheNameStep(page, press(page), true);
    await closesAtConfirm(page, "wilma", press(page), pay(page), true);
  });

  for (const who of ["from the Dash wallet", "from an invitation"])
    test(`a closed vote's texts fit in every language once started ${who} at ${size.width}`, async ({ page }) => {
      test.slow();
      await page.setViewportSize(size);
      await open(page, WAYS[who]);
      await start(page);
      await stopsBeforePaying(page, press(page), true);
      await open(page, WAYS[who]);
      await start(page);
      await closesAfterPaying(page, WAYS[who].paid!, true);
      await anotherAfterPaying(page, WAYS[who].paid!, press(page), pay(page), true);
    });
}
