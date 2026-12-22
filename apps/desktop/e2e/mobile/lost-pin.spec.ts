import { expect, test, type Page } from "./base";
import { seriousAxeViolations } from "../axe";
import { trackPageErrors } from "../helpers";
import { fromMore, leaveAndReturn, openPhone } from "./phone";
import { enterPin } from "./pin";

// The phone lost the key of the open wallet, and nobody wrote its recovery phrase down (`keyGone=1`,
// docs/design/MOBILE-UNLOCK.md): a new PIN is offered once, while the wallet is still open.

const NEW = "246810";
const sheet = (page: Page) => page.getByTestId("lost-pin");
const world = <T,>(page: Page, read: string) => page.evaluate(`window.__dwFixture.world.${read}`) as Promise<T>;
const calls = (page: Page, cmd: string) => page.evaluate((c) => window.__dwFixture!.calls.filter((x) => x === c).length, cmd);

async function setNewPin(page: Page) {
  await enterPin(page, "lost-pin-new", NEW);
  await expect(page.getByRole("heading", { name: "Confirm PIN" })).toBeVisible();
  await enterPin(page, "lost-pin-new", NEW);
}

test.describe.configure({ timeout: 120_000 });

for (const wallet of ["pin-nobio", "device"] as const) {
  test(`a new PIN takes the lost one's place and opens the wallet after a lock (${wallet})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await openPhone(page, "funded", "light", `&unlock=${wallet}&keyGone=1`);
    await expect(sheet(page)).toBeVisible();
    await expect(page.getByTestId("lost-pin-why")).toContainText("write down your recovery phrase");
    await expect(page.getByRole("heading", { name: "New PIN", exact: true })).toBeVisible();
    expect(await seriousAxeViolations(page)).toEqual([]);
    const prompts = await world<number>(page, "phone.prompts");
    await setNewPin(page);
    await expect(sheet(page)).toHaveCount(0);
    expect(await world<number>(page, "phone.prompts")).toBe(prompts + 1);
    // Nothing more is offered, also back from another app.
    await leaveAndReturn(page);
    await expect(page.getByTestId("compact-topbar")).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    await fromMore(page, "lock");
    await page.getByTestId("lock-screen").waitFor();
    await enterPin(page, "lock-pin", NEW);
    await expect(page.getByTestId("lock-screen")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("it is offered once; closed, it does not come back by itself, and Security opens it again", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&keyGone=1");
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole("button", { name: "Close" }).tap();
  await expect(sheet(page)).toHaveCount(0);
  await leaveAndReturn(page);
  await fromMore(page, "settings-security");
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId("settings-change-pin")).toHaveText("Set a new PIN");
  await page.getByTestId("settings-change-pin").tap();
  await expect(sheet(page)).toBeVisible();
  expect(await calls(page, "replace_lost_pin")).toBe(0);
});

test("the phone's prompt cancelled sets nothing and says so", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&keyGone=1&prompt=cancel");
  await setNewPin(page);
  await expect(page.getByTestId("lost-pin-new-status")).toHaveText("Cancelled. Nothing changed.");
  await expect(sheet(page)).toBeVisible();
  expect(await world<boolean>(page, "phone.pinInvalidated")).toBe(true);
});

test("a backed-up wallet whose key is lost is offered no new PIN", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&pinInvalidated=1");
  await expect(page.getByTestId("compact-topbar")).toBeVisible();
  await leaveAndReturn(page);
  await fromMore(page, "settings-security");
  await expect(page.getByTestId("settings-change-pin")).toHaveText("Change PIN");
  await expect(sheet(page)).toHaveCount(0);
});
