import { expect, test, type Page } from "./base";
import { SECOND_PHRASE } from "../../src/fixture/vault";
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

test("a new PIN that could not be saved says so, sends nobody to a restart, and is set again", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&keyGone=1");
  await expect(sheet(page)).toBeVisible();
  const key = page.getByTestId("lost-pin-new").getByRole("button", { name: "5", exact: true });
  // Once the sheet has slid in.
  let before = await key.boundingBox();
  await expect(async () => {
    await expect(key).toBeInViewport({ ratio: 1, timeout: 100 });
    const last = before;
    before = await key.boundingBox();
    expect(before).toEqual(last);
  }).toPass({ intervals: [150] });
  await page.evaluate(() => (window.__dwFixture!.world.phone!.vaultFull = true));
  await setNewPin(page);
  const error = sheet(page).getByRole("alert").filter({ hasText: "wasn't saved" });
  await expect(error).toHaveText("The new PIN wasn't saved. Try again. If it fails again, free up space on this phone.");
  await expect(sheet(page)).not.toContainText(/reopen|restart/i);
  expect(await seriousAxeViolations(page)).toEqual([]);
  // The pad starts over on the same sheet, with nothing of it off the screen.
  await expect(page.getByRole("heading", { name: "New PIN", exact: true })).toBeVisible();
  await expect(error).toBeInViewport({ ratio: 1 });
  expect(await key.boundingBox()).toEqual(before);
  expect(await world<string>(page, "lock.state")).toBe("unlocked");
  await page.evaluate(() => (window.__dwFixture!.world.phone!.vaultFull = false));
  await setNewPin(page);
  await expect(sheet(page)).toHaveCount(0);
});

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

test("the phone's prompt cancelled sets nothing and says so, and the next try is typed from the start", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&keyGone=1&prompt=cancel");
  await setNewPin(page);
  await expect(page.getByTestId("lost-pin-new-status")).toHaveText("Cancelled. Nothing changed.");
  await expect(page.getByRole("heading", { name: "New PIN", exact: true })).toBeVisible();
  expect(await world<boolean>(page, "phone.pinInvalidated")).toBe(true);
  await page.evaluate(() => window.__dwFixture!.setPromptAnswers(["ok"]));
  await setNewPin(page);
  await expect(sheet(page)).toHaveCount(0);
  expect(await world<boolean>(page, "phone.pinInvalidated")).toBe(false);
});

test("a key lost while the wallet is open is noticed on the return to the app, with no prompt", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio");
  await expect(page.getByTestId("compact-topbar")).toBeVisible();
  const prompts = await world<number>(page, "phone.prompts");
  await page.evaluate(() => {
    const world = window.__dwFixture!.world;
    world.phraseBackups = Object.fromEntries(world.lock.walletsWithSecrets.map((id) => [id, "pending" as const]));
    world.phone!.pinInvalidated = true;
  });
  await expect(sheet(page)).toHaveCount(0);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(sheet(page)).toBeVisible();
  expect(await world<number>(page, "phone.prompts")).toBe(prompts);
});

test("a link that takes its place only puts it off", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&keyGone=1");
  await expect(sheet(page)).toBeVisible();
  await page.evaluate(() => window.__dwFixture!.deliverLinks([{ kind: "addContact", identity: "11111111111111111111111111111111", username: "alice" }]));
  await expect(page.getByTestId("page-contacts")).toBeAttached();
  await expect(sheet(page)).toBeVisible();
  await setNewPin(page);
  await expect(sheet(page)).toHaveCount(0);
});

for (const [backedUp, text] of [
  [false, "Set a new PIN in Security first, then add the wallet."],
  [true, "This phone can no longer open your wallet once it locks. Restore it with its recovery phrase first."],
] as const) {
  test(`a wallet is not added while the key is lost, and says what to do first (${backedUp ? "backed up" : "never backed up"})`, async ({ page }) => {
    await openPhone(page, "funded", "light", `&unlock=pin-nobio&${backedUp ? "pinInvalidated" : "keyGone"}=1`);
    if (!backedUp) await sheet(page).getByRole("button", { name: "Close" }).tap();
    await fromMore(page, "settings-wallets");
    await page.getByTestId("settings-add-wallet").tap();
    await page.getByTestId("onboarding-restore").tap();
    await page.getByTestId("restore-input").fill(SECOND_PHRASE);
    await page.getByTestId("restore-finish").tap();
    await expect(page.getByText(text)).toBeVisible();
    expect(await world<number>(page, "lock.walletsWithSecrets.length")).toBe(1);
  });
}

test("a backed-up wallet whose key is lost is offered no new PIN", async ({ page }) => {
  await openPhone(page, "funded", "light", "&unlock=pin-nobio&pinInvalidated=1");
  await expect(page.getByTestId("compact-topbar")).toBeVisible();
  await leaveAndReturn(page);
  await fromMore(page, "settings-security");
  await expect(page.getByTestId("settings-change-pin")).toHaveText("Change PIN");
  await expect(sheet(page)).toHaveCount(0);
});
