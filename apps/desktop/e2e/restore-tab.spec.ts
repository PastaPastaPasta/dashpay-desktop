import { expect, test, type Page } from "@playwright/test";
import { PREFIX_END_PHRASE, SPANISH_PHRASE } from "../src/fixture/vault";
import { fixtureUrl } from "./helpers";

// Restore's Tab in the window: a window narrow enough for the compact layout draws no suggestions for
// a finished phrase, so Tab moves on and the text stays as typed; a wide window keeps its chips and
// its Tab as before.

async function restoreWith(page: Page, text: string) {
  await page.goto(fixtureUrl("no-wallet", "light"));
  await page.getByTestId("onboarding-restore").click();
  const input = page.getByTestId("restore-input");
  await input.fill(text);
  await input.focus();
  return input;
}

const fieldFocused = (page: Page) => page.getByTestId("restore-input").evaluate((el) => el === document.activeElement);

test.describe("a narrow window", () => {
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 600, height: 900 }));

  for (const phrase of [PREFIX_END_PHRASE, SPANISH_PHRASE])
    test(`a valid phrase ending "${phrase.split(" ").at(-1)}": Tab leaves its text as typed and moves on`, async ({ page }) => {
      const input = await restoreWith(page, phrase);
      await expect(page.locator("html")).toHaveAttribute("data-layout", "compact");
      await expect(page.getByTestId("restore-valid")).toHaveCount(1);
      await expect(page.getByTestId("restore-suggestion")).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect.poll(() => fieldFocused(page)).toBe(false);
      expect(await input.inputValue()).toBe(phrase);
      await expect(page.getByTestId("restore-finish")).toBeEnabled();
    });

  test("a word still being typed: Tab completes the first suggestion", async ({ page }) => {
    const input = await restoreWith(page, "address army metal bo");
    await page.keyboard.press("Tab");
    await expect(input).toHaveValue("address army metal board ");
  });
});

test("a wide window keeps its suggestions for a finished phrase, and Tab takes the first", async ({ page }) => {
  const input = await restoreWith(page, PREFIX_END_PHRASE);
  await expect(page.locator("html")).not.toHaveAttribute("data-layout", "compact");
  await expect(page.getByTestId("restore-suggestion").first()).toHaveText("act");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue(`${PREFIX_END_PHRASE} `);
});
