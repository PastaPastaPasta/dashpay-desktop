import { fontsReady } from "../helpers";
import { LANGS } from "../languageFit";
import { hiddenLines, holdsWhilePriced, walkVote } from "../usernameVoteFit";
import { expect, test, type Page } from "./base";
import { openPhone, tab } from "./phone";

// The vote, its fee and the money at risk fit in every shipped language on a phone, a small one too.

const join = async (page: Page, name: string) => {
  await tab(page, "contacts");
  await page.getByTestId("join-create").tap();
  await page.getByTestId("registration-name-field").fill(name);
};

/** As long as a voted name gets. */
const LONG = "satoshi-nakamoto-xo";

const WAYS: Record<string, { scenario: string; extra?: string; voted: string; name: (page: Page, name: string) => Promise<void> }> = {
  "of a new identity": { scenario: "dashpay-no-identity", extra: "&mainnetLook=1", voted: "satoshi-fan", name: join },
  "from the DashPay balance": {
    scenario: "dashpay-one-username",
    voted: "diana",
    name: async (page, name) => {
      await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "profile" }));
      await page.getByTestId("profile-usernames-row").tap();
      await page.getByTestId("profile-usernames-row-sheet").getByTestId("profile-add-username").tap();
      await page.getByTestId("registration-name-field").fill(name);
    },
  },
  "from an invitation": {
    scenario: "invitation-contested",
    voted: "diana",
    name: async (page, name) => {
      await page.getByTestId("home-invitation-card").locator("button, a").first().tap();
      await page.getByTestId("claim-accept").tap();
      await page.getByTestId("registration-name-field").fill(name);
    },
  },
  "with no known end": { scenario: "dashpay-no-identity", voted: "carol", name: join },
};
const osOf = (project: string) => (project.startsWith("android") ? "android" : "ios");

for (const [way, { scenario, extra, voted, name }] of Object.entries(WAYS)) {
  for (const width of [390, 320])
    test(`a voted username ${way} fits in every language at ${width}`, async ({ page }, info) => {
      test.slow();
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await openPhone(page, scenario, "light", extra ?? "", osOf(info.project.name));
      await name(page, voted);
      await walkVote(page, (testId) => page.getByTestId(testId).tap(), width === 390);
    });

  // At 320x568 a few languages' last two lines need scrolling where a cost card holds the warning.
  if (voted !== "carol")
    for (const [width, height, under] of [[375, 667, 0], [360, 640, 0], [320, 568, way === "from an invitation" ? 0 : 2]])
      test(`the warning of a voted username ${way} shows above the actions at ${width}x${height}${under ? " but for two lines at most" : ""}, with an instant username and a long name`, async ({ page }, info) => {
        test.slow();
        await page.setViewportSize({ width, height });
        await openPhone(page, scenario, "light", "", osOf(info.project.name));
        await name(page, LONG);
        await page.getByTestId("registration-next").tap();
        await page.getByTestId("instant-offer-create").tap();
        await page.getByTestId("registration-next").tap();
        const pays = way === "of a new identity" ? ["core", "shielded", "platform"] : [null];
        const hidden: string[] = [];
        for (const source of pays) {
          if (source !== null) {
            await page.getByTestId("registration-source").tap();
            await page.getByTestId("registration-source-sheet").getByTestId(`pay-with-${source}`).tap();
            await expect(page.getByTestId("registration-source-sheet")).toHaveCount(0);
            await page.locator("main").evaluate((el) => el.scrollTo(0, 0));
          }
          await expect(page.getByTestId("registration-pay")).toBeEnabled();
          for (const lang of [...LANGS, "en"]) {
            await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
            await expect(page.locator("html")).toHaveAttribute("lang", lang);
            await fontsReady(page);
            expect(await page.locator("main").evaluate((el) => el.scrollTop)).toBe(0);
            const lines = await hiddenLines(page, "registration-confirm-contested");
            if (lines.length > under) hidden.push(`${source ?? ""} ${lang} ${lines.join(", ")}`);
          }
        }
        expect(hidden).toEqual([]);
      });
}

test("a voted username's fee arrives on the name step and nothing moves, in every language", async ({ page }, info) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 640 });
  await openPhone(page, "dashpay-no-identity", "light", "", osOf(info.project.name));
  await tab(page, "contacts");
  await page.getByTestId("join-create").tap();
  await holdsWhilePriced(page, ["alice", "carol"]);
});

for (const way of ["of a new identity", "from the DashPay balance"])
  test(`what pays for a voted username ${way} is whole on Confirm in every language, at a large text size too`, async ({ page }, info) => {
    test.slow();
    const cut: string[] = [];
    await page.setViewportSize({ width: 320, height: 640 });
    await openPhone(page, WAYS[way].scenario, "light", "", osOf(info.project.name));
    await WAYS[way].name(page, WAYS[way].voted);
    await page.getByTestId("registration-next").tap();
    await page.getByTestId("instant-offer-decline").tap();
    const value = page.locator(".registration-pay-with-row .ph-item-value");
    for (const scale of [1, 1.3]) {
      await page.evaluate((s) => document.documentElement.style.setProperty("--compact-text-scale", String(s)), scale);
      for (const lang of [...LANGS, "en"]) {
        await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await fontsReady(page);
        if (!(await value.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1))) cut.push(`${lang} ×${scale} ${await value.textContent()}`);
      }
    }
    expect(cut).toEqual([]);
  });
