import { expect, test } from "./base";
import { fromMore, horizontalOverflow, openPhone } from "./phone";

// #2095 on a phone: My profile ▸ Usernames ▸ Use a private key.

for (const extra of ["", "&lang=de", "&lang=ar"]) {
  test(`a username moves here from the Usernames sheet, and every step fits${extra}`, async ({ page }) => {
    await openPhone(page, "dashpay-one-username", "light", extra);
    await fromMore(page, "profile");
    await page.getByTestId("profile-usernames-row").tap();
    expect(await horizontalOverflow(page)).toEqual([]);
    await page.getByTestId("old-identity-open").tap();
    const sheet = page.getByTestId("old-identity-sheet");
    await page.getByTestId("old-identity-key").fill("fixture-key-master");
    await page.getByTestId("old-identity-find").tap();
    await expect(page.getByTestId("old-identity-problem")).not.toBeEmpty();
    expect(await horizontalOverflow(page)).toEqual([]);
    await page.getByTestId("old-identity-key").fill("fixture-key-dave");
    await page.getByTestId("old-identity-find").tap();
    await page.getByTestId("old-identity-name").first().tap();
    expect(await horizontalOverflow(page)).toEqual([]);
    await page.getByTestId("old-identity-move").tap();
    await expect(page.getByTestId("old-identity-done")).toBeVisible();
    expect(await horizontalOverflow(page)).toEqual([]);
    await page.getByTestId("old-identity-finish").tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("profile-usernames-row-sheet").getByTestId("profile-name-row")).toHaveCount(2);
  });
}
