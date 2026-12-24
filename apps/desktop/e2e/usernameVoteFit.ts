import { expect, type Page } from "@playwright/test";
import { fontsReady } from "./helpers";
import { expectLanguagesFit, LANGS } from "./languageFit";

// A voted username's screens in every shipped language, for the window (username-vote-fit.spec.ts) and for the phone.

/** Each language drawn once on the screen now open, its fonts loaded: one that loads on first use would be measured
 * in the fallback's widths. */
async function drawEach(page: Page) {
  for (const lang of [...LANGS, "en"]) {
    await page.evaluate((tag) => window.__dwFixture!.setLanguage(tag), lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await fontsReady(page);
  }
}

/** The screen now open holds its text in each language, and the element `inView` is whole in sight. */
export async function fitsEach(page: Page, inView?: string) {
  await drawEach(page);
  await expectLanguagesFit(page, async (lang) => {
    if (inView) await expect(page.getByTestId(inView), lang).toBeInViewport({ ratio: 1 });
  });
  await page.evaluate(() => window.__dwFixture!.setLanguage("en"));
}

/** From the name step with a voted name typed: that step, the offer, Confirm and its Details. */
export async function walkVote(page: Page, press: (testId: string) => Promise<void>) {
  await expect(page.getByTestId("registration-voting-info")).toBeVisible();
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await fitsEach(page, "registration-availability");
  await press("registration-next");
  await page.getByTestId("instant-offer").waitFor();
  await fitsEach(page, "instant-offer-create");
  await press("instant-offer-decline");
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  await fitsEach(page, "registration-confirm-contested");
  await press("registration-cost-details");
  await page.getByTestId("registration-cost-details-sheet").waitFor();
  await fitsEach(page);
}
