// Names that come from outside the wallet, on the sheets that ask for an approval: an app's, its tokens', a payment
// link's and a merchant's. The states the window and the phone share.

import type { Page } from "@playwright/test";
import { deliverConnect } from "./connect";
import type { State } from "./sweepStates";

export const LINK_PAYEE = "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf";
export const LINK_NAME = "Zoé's 花店";

export async function openUri(page: Page, uri: string) {
  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "openUri" }));
  await page.getByTestId("open-uri-input").fill(uri);
  await page.getByTestId("open-uri-open").click();
}

/** The review of a payment whose link names the payee. */
export async function reviewLink(page: Page, name = LINK_NAME) {
  await openUri(page, `dash:${LINK_PAYEE}?amount=0.25&label=${encodeURIComponent(name)}`);
  await page.getByTestId("pay-continue").click();
  await page.getByTestId("pay-confirm-address").waitFor();
}

/** A request to sign in from an app without a readable name, whose key can spend two tokens. */
export async function askNameless(page: Page) {
  await deliverConnect(page, "nameless");
  await page.getByTestId("connect-token-line").first().waitFor();
}

export const NAME_STATES: Record<string, State> = {
  "sheet-connect-nameless": { scenario: "dashpay-registered", go: askNameless },
  "sheet-pay-link-name": { scenario: "funded", go: (page) => reviewLink(page) },
};
