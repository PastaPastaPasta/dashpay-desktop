import { expect, test } from "./base";
import { placesSeen, RECIPIENTS, watchPlaces } from "../send-order";
import { openPhone, settle } from "./phone";

// Send on a phone keeps the amount above From whoever is paid: a tap aimed before the recipient was read lands on
// what it was aimed at.

for (const [kind, scenario, text] of RECIPIENTS)
  for (const target of ["amount", "from"] as const)
    test(`${kind}: a tap where ${target === "amount" ? "the amount" : "From"} was before it was read still lands on it`, async ({ page }, info) => {
      await openPhone(page, scenario, "light", "", info.project.name.startsWith("android") ? "android" : "ios");
      await page.getByTestId("tab-money").tap();
      await page.getByTestId("money-send").tap();
      await page.getByTestId("pay-address").waitFor();
      await settle(page);
      const at = (await page.getByTestId(target === "amount" ? "pay-amount" : "pay-from-fold").boundingBox())!;
      await watchPlaces(page, '[data-testid="pay-from-fold"]');
      await page.getByTestId("pay-address").fill(text);
      await expect(page.getByTestId("pay-recipient-clear")).toBeVisible();
      await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
      if (target === "amount") {
        await expect(page.getByTestId("pay-amount")).toBeFocused();
        await expect(page.getByTestId("amount-keypad")).toBeVisible();
      } else {
        await expect(page.getByTestId("pay-from-fold-sheet")).toBeVisible();
      }
      await settle(page);
      const seen = await placesSeen(page);
      expect(seen.amount, "the amount's place in every frame").toHaveLength(1);
      expect(seen.from, "From's place in every frame").toHaveLength(1);
    });
