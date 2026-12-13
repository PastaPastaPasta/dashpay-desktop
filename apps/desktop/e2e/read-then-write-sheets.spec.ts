import { expect, test, type Page } from "@playwright/test";
import { IDENTITY } from "../src/fixture/dashpay";
import { common } from "../src/i18n/catalog/common";
import { authorize, fixtureUrl, trackPageErrors } from "./helpers";

// Four sheets that read before they write: while the read runs the sheet closes and Cancel or Back
// works, a read left behind starts nothing, and a read the engine ended without an answer says so in
// one line. Once the grant is asked for, the write holds the sheet open as before.

type Command = Parameters<NonNullable<Window["__dwFixture"]>["hold"]>[0];

/** Holds the next `command`'s answer until `release`. */
const hold = (page: Page, command: Command) =>
  page.evaluate((c) => {
    const w = window as unknown as { __held?: Record<string, () => void> };
    (w.__held ??= {})[c] = window.__dwFixture!.hold(c);
  }, command);
const release = (page: Page, command: Command) => page.evaluate((c) => (window as unknown as { __held: Record<string, () => void> }).__held[c](), command);
const calls = (page: Page) => page.evaluate(() => [...window.__dwFixture!.calls]);
const asked = async (page: Page, command: string) => (await calls(page)).filter((c) => c === command).length;

/** The next `command` ends as the engine ends a read past its bound. */
const timesOut = (page: Page, command: Command) =>
  page.evaluate((command) => {
    const ipc = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = ipc.invoke.bind(ipc);
    let done = false;
    ipc.invoke = (c, a, o) => {
      if (c !== command || done) return invoke(c, a, o);
      done = true;
      return Promise.reject({ code: "platform.timeout", message: "e2e: no answer within the bound", data: null });
    };
  }, command);

const close = (page: Page, sheet: string) => page.getByTestId(`${sheet}-header`).locator(".sheet-close");

test.describe("transfer a name", () => {
  async function open(page: Page) {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("dashpay-registered", "light"));
    await page.getByTestId("toolbar-wallet-picker").click();
    await page.getByTestId("toolbar-menu-marketplace").click();
    await page.getByTestId("marketplace-view-all").click();
    await page.getByTestId("marketplace-name-alice-art").click();
    await page.getByTestId("marketplace-transfer").click();
    await page.getByTestId("marketplace-transfer-recipient").fill("@marta");
    return errors;
  }

  test("finding the recipient (read): closable, Cancel works, a left read shows nothing; no answer is one line", async ({ page }) => {
    const errors = await open(page);
    await hold(page, "identity_find");
    await page.getByTestId("marketplace-transfer-next").click();
    await expect(page.getByTestId("marketplace-transfer-next")).toBeDisabled();
    await expect(close(page, "marketplace-transfer-sheet")).toBeEnabled();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("marketplace-transfer-sheet")).toHaveCount(0);
    await release(page, "identity_find");
    await expect(page.getByTestId("marketplace-transfer-sheet")).toHaveCount(0);

    await page.getByTestId("marketplace-transfer").click();
    await page.getByTestId("marketplace-transfer-recipient").fill("@marta");
    await timesOut(page, "identity_find");
    await page.getByTestId("marketplace-transfer-next").click();
    await expect(page.getByTestId("marketplace-transfer-not-found")).toHaveText(common.tookTooLong);
    await expect(page.getByTestId("marketplace-transfer-next")).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("giving it (write): once the grant is asked for, the sheet is held until the transfer ends", async ({ page }) => {
    const errors = await open(page);
    await page.getByTestId("marketplace-transfer-next").click();
    await expect(page.getByTestId("marketplace-transfer-recipient-id")).toHaveText(IDENTITY.marta);
    await hold(page, "marketplace_transfer");
    await authorize(page, page.getByTestId("marketplace-transfer-confirm"));
    await expect.poll(() => asked(page, "marketplace_transfer")).toBe(1);
    await expect(close(page, "marketplace-transfer-sheet")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();
    await release(page, "marketplace_transfer");
    await expect(page.getByTestId("marketplace-outcome")).toHaveText("alice-art was transferred.");
    expect(errors).toEqual([]);
  });
});
