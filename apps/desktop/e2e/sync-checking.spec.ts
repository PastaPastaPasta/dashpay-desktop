import { expect, test, type Page } from "@playwright/test";
import { fixtureUrl } from "./helpers";

// A start reads through the stored blocks before the sync runs. The window says so while it lasts, and
// no longer once the sync runs, the start failed or was stopped, or the session closed.

const TEXT = "Checking stored blocks…";

/** The engine's next reading: `over` in place of the scenario's, or an event. */
const reading = (page: Page, over: { running?: boolean; checking?: { percent: number | null } | null }) =>
  page.evaluate((over) => {
    const fx = window.__dwFixture!;
    Object.assign(fx.world.sync, over);
    fx.emit({ kind: "sync", network: fx.world.launch.network.dirName, status: { ...fx.world.sync } });
  }, over);

test.beforeEach(async ({ page }) => {
  await page.goto(fixtureUrl("sync-checking-blocks", "light"));
  await page.getByTestId("toolbar").waitFor();
  await expect(page.getByTestId("status-state")).toHaveText(TEXT);
});

test("says how far the check is, and nothing of a percentage without one", async ({ page }) => {
  const bar = page.getByTestId("status-sync-trigger");
  await expect(bar).toContainText("43%");
  await expect(page.getByTestId("hero-sync-line")).toHaveText("Checking blocks");
  await bar.click();
  await expect(page.getByTestId("sync-sheet-state")).toHaveText(`${TEXT} 43%`);
  await reading(page, { checking: { percent: null } });
  await expect(page.getByTestId("sync-sheet-state")).toHaveText(TEXT);
  await expect(bar).not.toContainText("%");
});

test("is gone once the sync runs", async ({ page }) => {
  await reading(page, { running: true, checking: null });
  await expect(page.getByTestId("status-state")).toHaveText("Synchronizing with network…");
  await expect(page.getByText("Checking")).toHaveCount(0);
});

test("is gone once the start failed", async ({ page }) => {
  await reading(page, { checking: null });
  await expect(page.getByTestId("status-state")).toHaveText("Not syncing");
  await expect(page.getByText("Checking")).toHaveCount(0);
});

test("is gone once the session closed", async ({ page }) => {
  await page.evaluate(() => {
    const fx = window.__dwFixture!;
    fx.world.sync.checking = null;
    fx.emit({ kind: "sessionClosed", network: fx.world.launch.network.dirName });
  });
  await expect(page.getByText("Checking")).toHaveCount(0);
});

test("Home says there is no connection, not that blocks are checked, while the device is offline", async ({ page }) => {
  await page.goto(fixtureUrl("sync-checking-blocks", "light", "&offline=1"));
  await expect(page.getByTestId("hero-sync-line")).toHaveText("No connection");
});
