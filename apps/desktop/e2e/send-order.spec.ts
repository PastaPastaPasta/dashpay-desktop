import { expect, test } from "@playwright/test";
import { fixtureUrl, fontsReady, SHELL_WIDTHS, trackPageErrors } from "./helpers";
import { placesSeen, RECIPIENTS, watchPlaces } from "./send-order";

// Send keeps the amount above From whoever is paid: a click aimed before the recipient was read lands on what it was aimed at.

for (const [kind, scenario, text] of RECIPIENTS)
  test(`${kind}: a click where the amount or a balance was before it was read still lands on it`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize(SHELL_WIDTHS.default);
    await page.goto(fixtureUrl(scenario, "light"));
    await page.getByTestId("toolbar").waitFor();
    await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "pay" }));
    await page.getByTestId("pay-from-core-balance").waitFor();
    await fontsReady(page);
    const middle = async (id: string) => {
      const b = (await page.getByTestId(id).boundingBox())!;
      return [b.x + b.width / 3, b.y + b.height / 2] as const;
    };
    const amount = await middle("pay-amount");
    const mixed = await middle("pay-from-mixed");
    await watchPlaces(page, '[data-testid="pay-from-core"]');
    await page.getByTestId("pay-address").fill(text);
    await expect(page.getByTestId("pay-recipient-clear")).toBeVisible();
    await page.mouse.click(...amount);
    await expect(page.getByTestId("pay-amount")).toBeFocused();
    await page.keyboard.type("0.01");
    await expect(page.getByTestId("pay-amount")).toHaveValue("0.01");
    await page.mouse.click(...mixed);
    await expect(page.getByTestId("pay-from-mixed").getByRole("radio")).toBeChecked();
    await expect(page.getByTestId("pay-amount")).toHaveValue("0.01");
    const seen = await placesSeen(page);
    expect(seen.amount, "the amount's place in every frame").toHaveLength(1);
    expect(seen.from, "the balances' place in every frame").toHaveLength(1);
    expect(errors).toEqual([]);
  });
