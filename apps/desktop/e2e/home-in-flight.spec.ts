import { expect, test, type Page } from "@playwright/test";
import { authorize, fixtureUrl, openTransfer } from "./helpers";
import { run } from "./transfer";

// Home's total while money moves between the wallet's own balances, on the fixture: a lock's coins
// leave the Dash wallet once proved and the total keeps them in flight; a move back to the Dash wallet
// arrives there as pending. Nothing reads higher or lower than the money the wallet holds.

const FUNDED = "32.04698287 tDASH";

test("a move from Shielded to the Dash wallet keeps the total: it arrives as Dash pending", async ({ page }) => {
  await page.goto(fixtureUrl("funded", "light"));
  const hero = page.getByTestId("hero-amount");
  await expect(hero).toHaveAccessibleName(FUNDED);
  await openTransfer(page, "shieldedToCore");
  await page.getByTestId("transfer-amount").fill("0.5");
  await page.getByTestId("transfer-continue").click();
  await authorize(page, page.getByTestId("shielded-go"));
  await page.getByTestId("shielded-done").click();
  await expect(page.getByTestId("breakdown-core")).toContainText("0.70 pending");
  // Only the move's fee (0.00275191) left the wallet; on the base the total dropped to 31.54.
  await expect(hero).toHaveAccessibleName("32.04423096 tDASH");
});

test("a proved lock on its way to Platform or Shielded is counted once", async ({ page }) => {
  for (const scenario of ["paddr-fund-resume-ended", "shielded-syncing-pending"]) {
    await page.goto(fixtureUrl(scenario, "light"));
    await expect(page.getByTestId("breakdown-core")).toContainText("29.89");
  }
  await page.goto(fixtureUrl("paddr-fund-resume-ended", "light"));
  await expect(page.getByTestId("hero-amount")).toHaveAccessibleName(FUNDED);
});

const duffsOf = (name: string | null) => Math.round(Number((name ?? "").replace(/[^\d.]/g, "")) * 1e8);

// The four routes the engine reports apart (`incoming_transfers`): held on their way, Home's total keeps the
// money and the destination says pending; landed, it is in the destination and the total is unchanged.
for (const [route, to] of [["platformToCore", "core"], ["platformToShielded", "shielded"], ["shieldedToPlatform", "platform"], ["shieldedToCore", "core"]] as const) {
  test(`${route}: on its way, the total keeps it and ${to} says pending; landed, nothing moves`, async ({ page }) => {
    await page.goto(fixtureUrl("funded", "light"));
    const hero = page.getByTestId("hero-amount");
    await expect(hero).toHaveAccessibleName(FUNDED);
    await page.evaluate(() => window.__dwFixture!.deferArrivals());
    await run(page, route);
    await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "home" }));
    const arriving = await page.evaluate(() => window.__dwFixture!.world.incoming!.arrivals.reduce((sum, a) => sum + a.transfer.duffs, 0));
    expect(arriving).toBeGreaterThan(0);
    // The destination's caption counts what is on its way (Dash says it apart from its own 0.20 still confirming).
    const caption = page.getByTestId(`breakdown-${to}`);
    const word = to === "core" ? "arriving" : "pending";
    await expect(caption).toContainText(word);
    const pendingShown = async () => duffsOf(new RegExp(`([\\d.,]+) ${word}`).exec(await caption.innerText())?.[1] ?? "0");
    await expect.poll(pendingShown).toBeGreaterThanOrEqual(Math.floor(arriving / 1_000_000) * 1_000_000);
    const held = duffsOf(await hero.innerText());
    // Only the move's fees left the wallet.
    expect(duffsOf(FUNDED) - held).toBeGreaterThanOrEqual(0);
    expect(duffsOf(FUNDED) - held).toBeLessThan(1_000_000);
    const reads = () => page.evaluate(() => window.__dwFixture!.calls.filter((c) => c === "incoming_transfers").length);
    const before = await reads();
    await page.evaluate(() => window.__dwFixture!.landIncoming());
    // Landed: the list is read again after the destination's new reading, and the total has not moved.
    await expect.poll(reads).toBeGreaterThan(before);
    await expect(caption).not.toContainText(word);
    await expect.poll(async () => duffsOf(await hero.innerText())).toBe(held);
    await page.waitForTimeout(300);
    expect(duffsOf(await hero.innerText())).toBe(held);
  });
}

/** Pauses the page's clock 100 ms past its own time. A loaded page can take longer than that to take the call, its
 * clock already past the point ("Cannot fast-forward to the past"): then 100 ms past its time again. */
async function pauseSoon(page: Page) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
    } catch (e) {
      if (attempt >= 5 || !String(e).includes("fast-forward to the past")) throw e;
    }
  }
}

test("the total waits a second at most for its first reading of what is on its way, so a quick one never jumps", async ({ page }) => {
  await page.clock.install();
  await page.goto(fixtureUrl("funded", "light", "&hold=incoming_transfers"));
  await page.getByTestId("hero").waitFor();
  await pauseSoon(page);
  // Settling, as while a balance is read: no figure, and never "unavailable".
  await expect(page.getByTestId("hero-amount")).toHaveAttribute("data-settling", "");
  await expect(page.getByTestId("hero")).not.toContainText("unavailable");
  await page.evaluate(() => window.__dwFixture!.release("incoming_transfers"));
  await page.clock.resume();
  await expect(page.getByTestId("hero-amount")).not.toHaveAttribute("data-settling", "");
  await expect(page.getByTestId("hero-amount")).toHaveAccessibleName(FUNDED);
});

test("a slow reading of what is on its way holds the total one second, no more", async ({ page }) => {
  await page.clock.install();
  await page.goto(fixtureUrl("funded", "light", "&hold=incoming_transfers"));
  await page.getByTestId("hero").waitFor();
  await pauseSoon(page);
  await expect(page.getByTestId("hero-amount")).toHaveAttribute("data-settling", "");
  await page.clock.runFor(1_100);
  await expect(page.getByTestId("hero-amount")).not.toHaveAttribute("data-settling", "");
  await expect(page.getByTestId("hero-amount")).toHaveAccessibleName(FUNDED);
});
