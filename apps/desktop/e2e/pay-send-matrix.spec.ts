import { expect, test, type Locator, type Page } from "@playwright/test";
import { artifactPath, authorize, fixtureUrl, fontsReady, FUNCTIONAL_THEMES, trackPageErrors, type Theme } from "./helpers";

const ADDRESSES = {
  core: "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf",
  shielded: "tdash1zq0k8yv6m2e3x9n4c5w7a8s0d2f4g6h8j0k2l4m6n8p0q2r4s6t8u0v2w4x6y8z0a2c4e6g8j0m2",
  platform: "tdash1kq7r3m9x2v5c8n4z6w0e2t4y6u8p0s2a4d6f8h",
} as const;
type Dest = keyof typeof ADDRESSES;
const SOURCES = ["core", "mixed", "shielded", "platform"] as const;
type Source = (typeof SOURCES)[number];

/** How the form pays `source` → `dest` (sendMatrix.ts). */
const HOW: Record<`${Source}→${Dest}`, "direct" | "twoStep" | "moveFirst"> = {
  "core→core": "direct", "core→shielded": "direct", "core→platform": "moveFirst",
  "mixed→core": "direct", "mixed→shielded": "moveFirst", "mixed→platform": "moveFirst",
  "shielded→core": "twoStep", "shielded→shielded": "direct", "shielded→platform": "moveFirst",
  "platform→core": "twoStep", "platform→shielded": "moveFirst", "platform→platform": "direct",
};

/** With the signing window open, a payment's grant may need no passphrase. */
async function grantIfAsked(page: Page, after: Locator) {
  const sheet = page.getByTestId("grant-sheet");
  await expect(sheet.or(after).first()).toBeVisible();
  if (await sheet.isVisible()) await authorize(page);
}

async function payTo(page: Page, scenario: string, theme: Theme, address: string, amount = "", extra = "") {
  await page.goto(fixtureUrl(scenario, theme, extra));
  await page.getByTestId("hero-amount").waitFor();
  await page.getByTestId("sidebar-pay").click();
  if (amount) await page.getByTestId("pay-amount").fill(amount);
  await page.getByTestId("pay-address").fill(address);
  await expect(page.getByText("Checking recipient…")).toHaveCount(0);
}

for (const theme of FUNCTIONAL_THEMES) {
  for (const dest of Object.keys(ADDRESSES) as Dest[]) {
    test(`SEND-MATRIX every source can be picked for a ${dest} address (${theme})`, async ({ page }, info) => {
      const errors = trackPageErrors(page);
      await payTo(page, "coinjoin-mixing", theme, ADDRESSES[dest]);
      for (const source of SOURCES) {
        const row = page.getByTestId(`pay-from-${source}`);
        const radio = row.getByRole("radio");
        await expect(radio).toBeEnabled();
        await radio.check();
        await expect(radio).toBeChecked();
        const how = HOW[`${source}→${dest}`];
        await expect(page.getByTestId("pay-route-warning")).toHaveCount(0);
        await expect(page.getByTestId(`pay-from-${source}-next`)).toHaveCount(how === "moveFirst" ? 1 : 0);
        if (how === "moveFirst") await expect(page.getByTestId(`pay-from-${source}-reason`)).toContainText("directly");
        await fontsReady(page);
        await page.screenshot({ path: artifactPath(info, `send-matrix-${theme}-${source}-to-${dest}.png`), fullPage: true });
      }
      expect(errors).toEqual([]);
    });
  }

  for (const source of ["shielded", "platform"] as const) {
    test(`SEND-MATRIX ${source} to a Dash address takes one authorization (${theme})`, async ({ page }) => {
      const errors = trackPageErrors(page);
      await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
      await page.getByTestId(`pay-from-${source}`).getByRole("radio").check();
      await expect(page.getByTestId("pay-continue")).toBeEnabled();
      await expect(page.getByTestId("pay-address-form")).not.toContainText(/directly|step [12]|merchant/i);
      if (source === "shielded") await page.getByTestId("pay-amount").press("Enter");
      else await page.getByTestId("pay-continue").click();
      const sheet = page.getByTestId("pay-route-sheet");
      await expect(page.getByTestId("pay-route-confirm-to")).toHaveText(ADDRESSES.core);
      await expect(page.getByTestId("pay-route-confirm-amount")).toContainText("0.1");
      await expect(sheet).not.toContainText(/credit|step [12]|finish/i);
      await page.evaluate(() => { window.__dwFixture!.world.sendRoutePaysAfterMs = null; });
      await page.getByTestId("pay-route-go").click();
      await authorize(page);
      // One sheet from Send to the result: sending, then sent, with no card behind it meanwhile.
      const progress = page.getByTestId("pay-route-progress");
      await expect(progress).toHaveAttribute("data-state", "sending");
      await expect(sheet).toContainText("Sending payment");
      await expect(page.getByTestId("pay-route-row")).toHaveCount(0);
      expect(await page.evaluate(() => window.__dwFixture!.payRoute("route-1"))).toBe(true);
      await expect(progress).toHaveAttribute("data-state", "sent");
      await expect(sheet).toContainText("Payment sent");
      await expect(page.getByTestId("pay-route-progress-text")).toHaveText(`Sent to ${ADDRESSES.core}`);
      await expect(sheet).not.toContainText(/credit|step [12]|finish|resume/i);
      await expect(page.getByTestId("pay-route-done")).toBeFocused();
      await page.getByTestId("pay-route-done").click();
      await expect(sheet).toHaveCount(0);
      // Done leaves nothing of the payment on Send.
      await expect(page.getByTestId("pay-routes")).toHaveCount(0);
      await expect(page.getByTestId("pay-amount")).toHaveValue("");
      const calls = await page.evaluate(() => window.__dwFixture!.calls);
      expect(calls.filter((call) => call === "authorize_set")).toHaveLength(1);
      expect(calls.filter((call) => call === "send_route_start")).toHaveLength(1);
      expect(calls.filter((call) => call === "send_route_dismiss")).toHaveLength(1);
      expect(errors).toEqual([]);
    });
  }

  test(`SEND-MATRIX a payment lands on its own, and Escape on its result leaves nothing behind (${theme})`, async ({ page }) => {
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    // The fixture pays it a moment later, as the engine does: no click in between.
    await expect(page.getByTestId("pay-route-progress")).toHaveAttribute("data-state", "sent");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_dismiss"))).toHaveLength(1);
  });

  test(`SEND-MATRIX a payment that lands before Send's own answer shows sent at once, and Done leaves nothing behind (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    // The engine answers Start only once its own records are settled; the recipient is paid before.
    await page.evaluate(() => {
      const fixture = window.__dwFixture!;
      (window as unknown as { releaseStart: () => void }).releaseStart = fixture.hold("send_route_start");
    });
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sent");
    await expect(page.getByTestId("pay-route-progress-text")).toHaveText(`Sent to ${ADDRESSES.core}`);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_start"))).toHaveLength(1);
    await page.getByTestId("pay-route-done").click();
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    // Start still runs: the paid route is forgotten when it ends, and its card never shows meanwhile.
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_dismiss"))).toHaveLength(0);
    await page.evaluate(() => (window as unknown as { releaseStart: () => void }).releaseStart());
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_dismiss").length)).toBe(1);
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    await expect(page.getByTestId("pay-amount")).toHaveValue("");
    // The next payment's confirmation starts clean.
    await page.getByTestId("pay-amount").fill("0.1");
    await page.getByTestId("pay-address").fill(ADDRESSES.core);
    await page.getByTestId("pay-from-platform").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await expect(page.getByTestId("pay-route-confirm")).toBeVisible();
    await expect(page.getByTestId("pay-route-refused")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const code of ["internal", "platform.unavailable"]) test(`SEND-MATRIX a payment that landed stays sent when Send's own answer fails with ${code} (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.evaluate((failure) => {
      const fixture = window.__dwFixture!;
      fixture.world.sendRouteStartFailure = { code: failure, message: "settling failed", data: null } as never;
      (window as unknown as { releaseStart: () => void }).releaseStart = fixture.hold("send_route_start");
    }, code);
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sent");
    await page.evaluate(() => (window as unknown as { releaseStart: () => void }).releaseStart());
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_routes").length)).toBeGreaterThan(2);
    // Neither "status unknown" nor the confirmation with Send on it again.
    await expect(progress).toHaveAttribute("data-state", "sent");
    await expect(page.getByTestId("pay-route-sheet")).toContainText("Payment sent");
    await expect(page.getByTestId("pay-route-go")).toHaveCount(0);
    await page.getByTestId("pay-route-done").click();
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_dismiss").length)).toBe(1);
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_start"))).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a payment that fails as it lands stays sent, before the sheet's next read (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.evaluate(() => {
      const fixture = window.__dwFixture!;
      fixture.world.sendRoutePaysAfterMs = null;
      fixture.world.sendRouteStartFailure = { code: "internal", message: "settling failed", data: null } as never;
      (window as unknown as { releaseStart: () => void }).releaseStart = fixture.hold("send_route_start");
    });
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sending");
    // Paid with no event to say so: what the sheet last read still says it is on its way.
    await page.evaluate(() => {
      const routes = Object.values(window.__dwFixture!.world.sendRoutes ?? {})[0]!;
      routes[0] = { ...routes[0]!, state: { kind: "sent", txid: "5e".repeat(32) }, auto: { kind: "off" } };
      (window as unknown as { releaseStart: () => void }).releaseStart();
    });
    await expect(progress).toHaveAttribute("data-state", "sent");
    await expect(page.getByTestId("pay-route-sheet")).toContainText("Payment sent");
    await expect(page.getByTestId("pay-route-go")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX an earlier payment of the same amount to the same address is not taken for the new one (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await page.evaluate(() => { window.__dwFixture!.world.sendRoutePaysAfterMs = null; });
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(page.getByTestId("pay-route-progress-note")).toHaveText("You can close this. The payment keeps going.");
    await page.getByTestId("pay-route-close").click();
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    await page.evaluate(() => window.__dwFixture!.payRoute("route-1"));
    // The first payment is paid and still on its card.
    await expect(page.getByTestId("pay-route-row")).toContainText("Payment sent.");
    await page.getByTestId("pay-amount").fill("0.1");
    await page.getByTestId("pay-address").fill(ADDRESSES.core);
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.evaluate(() => {
      (window as unknown as { releaseStart: () => void }).releaseStart = window.__dwFixture!.hold("send_route_start");
    });
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    await expect(progress).toHaveAttribute("data-state", "sending");
    const reads = () => page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_routes").length);
    const before = await reads();
    await expect.poll(reads, { timeout: 15_000 }).toBeGreaterThan(before + 1);
    await expect(progress).toHaveAttribute("data-state", "sending");
    await page.evaluate(() => (window as unknown as { releaseStart: () => void }).releaseStart());
    await expect(page.getByTestId("pay-route-progress-note")).toHaveText("You can close this. The payment keeps going.");
    await page.evaluate(() => window.__dwFixture!.payRoute("route-2"));
    await expect(progress).toHaveAttribute("data-state", "sent");
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX with the payments unreadable at Send, the sheet waits for Send's own answer (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.evaluate(() => {
      const fixture = window.__dwFixture!;
      fixture.fail("send_routes", "feature");
      (window as unknown as { releaseStart: () => void }).releaseStart = fixture.hold("send_route_start");
    });
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sending");
    await expect.poll(() => page.evaluate(() => window.__dwFixture!.calls.includes("send_route_start"))).toBe(true);
    await page.evaluate(() => window.__dwFixture!.fail("send_routes", null));
    await page.waitForFunction(() => Object.values(window.__dwFixture!.world.sendRoutes ?? {})[0]?.some((route) => route.state.kind === "sent"));
    const reads = () => page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_routes").length);
    const before = await reads();
    await expect.poll(reads, { timeout: 15_000 }).toBeGreaterThan(before + 1);
    await expect(progress).toHaveAttribute("data-state", "sending");
    await page.evaluate(() => (window as unknown as { releaseStart: () => void }).releaseStart());
    await expect(progress).toHaveAttribute("data-state", "sent");
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a payment keeps one footprint from sending to sent (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-shielded").getByRole("radio").check();
    await page.evaluate(() => { window.__dwFixture!.world.sendRoutePaysAfterMs = null; });
    await expect(page.getByTestId("pay-continue")).toBeEnabled();
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sending");
    await expect(page.getByTestId("pay-route-progress-text")).toHaveText(`Sending to ${ADDRESSES.core}`);
    await expect(page.getByTestId("pay-route-progress-note")).toHaveText("You can close this. The payment keeps going.");
    // Focus stayed in the sheet when Send went away, on the one thing to do there.
    await expect(page.getByTestId("pay-route-close")).toBeFocused();
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-sheet-sending.png`), fullPage: true });
    const sending = await page.getByTestId("pay-route-sheet").boundingBox();
    const closeAt = await page.getByTestId("pay-route-close").boundingBox();
    // The network pays it: the sheet turns to its result where it stands.
    expect(await page.evaluate(() => window.__dwFixture!.payRoute("route-1"))).toBe(true);
    await expect(progress).toHaveAttribute("data-state", "sent");
    await expect(page.getByTestId("pay-route-progress-note")).toHaveText("");
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-sheet-sent.png`), fullPage: true });
    expect(await page.getByTestId("pay-route-sheet").boundingBox()).toEqual(sending);
    expect(await page.getByTestId("pay-route-done").boundingBox()).toEqual(closeAt);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a payment left while it sends goes on in its card (${theme})`, async ({ page }) => {
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-platform").getByRole("radio").check();
    await page.evaluate(() => { window.__dwFixture!.world.sendRoutePaysAfterMs = null; });
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    await expect(page.getByTestId("pay-route-progress")).toHaveAttribute("data-state", "sending");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    const row = page.getByTestId("pay-route-row");
    await expect(row).toHaveAttribute("data-auto", "armed");
    await expect(row).toHaveAttribute("data-state", "moving");
    await expect(page.getByTestId("pay-route-row-to")).toHaveText(ADDRESSES.core);
    await expect(page.getByTestId("pay-route-finish")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_dismiss"))).toHaveLength(0);
  });

  test(`SEND-MATRIX a payment that needs the user says so in its sheet and resumes there (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-platform").getByRole("radio").check();
    await page.evaluate(() => { window.__dwFixture!.world.sendRoutePaysAfterMs = null; });
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    const progress = page.getByTestId("pay-route-progress");
    await expect(progress).toHaveAttribute("data-state", "sending");
    // The funds arrived, but nothing sends them on its own any more (a lock took the authorization).
    await page.evaluate(() => {
      const fixture = window.__dwFixture!;
      const routes = Object.values(fixture.world.sendRoutes!)[0];
      routes[0] = { ...routes[0], state: { kind: "ready" }, arrivedDuffs: routes[0].step1ExpectedDuffs, auto: { kind: "off" } };
      fixture.emit({ kind: "historyChanged", network: fixture.world.launch.network.dirName, walletId: routes[0] && Object.keys(fixture.world.sendRoutes!)[0], txids: [] });
    });
    await expect(progress).toHaveAttribute("data-state", "stopped");
    await expect(page.getByTestId("pay-route-sheet")).toContainText("Payment pending");
    await expect(page.getByTestId("pay-route-progress-text")).toHaveText("Resume this payment to send it to the recipient.");
    await expect(page.getByTestId("pay-route-resume")).toBeFocused();
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-sheet-resume.png`), fullPage: true });
    await page.getByTestId("pay-route-resume").click();
    await grantIfAsked(page, page.locator('[data-testid="pay-route-progress"][data-state="sent"]'));
    await expect(progress).toHaveAttribute("data-state", "sent");
    // Resume's own answer showed it sent: no second Resume, and no refusal under a paid payment.
    await expect(page.getByTestId("pay-route-resume")).toHaveCount(0);
    await expect(page.getByTestId("pay-route-refused")).toHaveCount(0);
    await page.getByTestId("pay-route-done").click();
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "send_route_finish"))).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a payment refused at Send goes back to its confirmation with the reason, and keeps the form (${theme})`, async ({ page }) => {
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-from-platform").getByRole("radio").check();
    await page.getByTestId("pay-continue").click();
    await page.evaluate(() => window.__dwFixture!.fail("send_route_start", "feature"));
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    await expect(page.getByTestId("pay-route-refused")).toBeVisible();
    await expect(page.getByTestId("pay-route-confirm")).toBeVisible();
    await expect(page.getByTestId("pay-route-progress")).toHaveCount(0);
    await expect(page.getByTestId("pay-routes")).toHaveCount(0);
    await page.getByTestId("pay-route-back").click();
    await expect(page.getByTestId("pay-amount")).toHaveValue("0.1");
    await expect(page.getByTestId("pay-address")).toHaveValue(ADDRESSES.core);
  });

  test(`SEND-MATRIX Dash wallet pays a Shielded address with no Shielded balance (${theme})`, async ({ page }) => {
    await payTo(page, "shielded-empty", theme, ADDRESSES.shielded, "0.1");
    await expect(page.getByTestId("pay-from-core").getByRole("radio")).toBeChecked();
    await expect(page.getByTestId("pay-from-core-next")).toHaveCount(0);
    await page.getByTestId("pay-continue").click();
    await expect(page.getByTestId("pay-route-confirm-to")).toHaveText(ADDRESSES.shielded);
    await expect(page.getByTestId("pay-route-confirm-from")).toHaveText("Dash wallet");
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    await expect(page.getByTestId("pay-route-sheet")).toContainText("Payment sent");
    const pool = await page.evaluate(() => window.__dwFixture!.world.pending.shielded!);
    expect(pool.balance).toBe("0");
    expect(pool.activity[0]).toMatchObject({ counterparty: ADDRESSES.shielded, credits: "10000000000", direction: "out" });
  });

  for (const outcome of ["pending", "unknown"]) test(`SEND-MATRIX a Shielded payment with ${outcome} status cannot be submitted twice (${theme})`, async ({ page }) => {
    await payTo(page, "shielded-empty", theme, ADDRESSES.shielded, "0.1", outcome === "unknown" ? "&fail=shield_payment:none" : "");
    if (outcome === "pending") await page.evaluate(() => { window.__dwFixture!.world.pending.shielded!.shield = "proofWaiting"; });
    await page.getByTestId("pay-continue").click();
    await page.getByTestId("pay-route-go").click();
    await authorize(page);
    await expect(page.getByTestId("pay-route-sheet")).toContainText(outcome === "pending" ? "Payment pending" : "Payment status unknown");
    await expect(page.getByTestId("pay-route-back")).toHaveCount(0);
    await page.getByTestId("pay-route-go").click();
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    expect(await page.evaluate(() => window.__dwFixture!.calls.filter((call) => call === "shield_payment"))).toHaveLength(1);
    if (outcome === "pending") {
      await page.getByTestId("sidebar-home").click();
      await expect(page.getByTestId("shielded-unfinished")).toContainText(ADDRESSES.shielded);
      await page.getByTestId("shielded-finish").click();
      await authorize(page);
      await expect(page.getByTestId("shielded-outcome-title")).toHaveText("Payment sent");
      await expect(page.getByTestId("shielded-outcome-text")).toContainText(ADDRESSES.shielded);
      const pool = await page.evaluate(() => window.__dwFixture!.world.pending.shielded!);
      expect(pool.balance).toBe("0");
      expect(pool.activity[0]).toMatchObject({ kind: "sent", counterparty: ADDRESSES.shielded, direction: "out" });
    }
  });

  test(`SEND-MATRIX a refused automatic payment says why and can be resumed (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("two-step-auto-refused", theme));
    await page.getByTestId("hero-amount").waitFor();
    const refused = page.getByTestId("pay-route-row-auto-refused");
    await expect(refused).toHaveText(
      "Couldn't send automatically. The network rejected the transaction. The payment was not sent.",
    );
    await expect(refused).not.toContainText("send.");
    await expect(page.getByTestId("pay-route-cancel")).toBeEnabled();
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-auto-refused.png`), fullPage: true });
    await page.getByTestId("pay-route-finish").click();
    await grantIfAsked(page, page.locator('[data-testid="pay-route-row"][data-state="sent"]'));
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "sent");
    await expect(refused).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX the two-step route pays one recipient, and says to remove the others (${theme})`, async ({ page }) => {
    const errors = trackPageErrors(page);
    await payTo(page, "funded", theme, ADDRESSES.core, "0.1");
    await page.getByTestId("pay-add-recipient").click();
    await page.getByTestId("pay-from-platform").getByRole("radio").check();
    await expect(page.getByTestId("pay-more-2")).toBeVisible();
    await expect(page.getByTestId("pay-continue")).toBeDisabled();
    await expect(page.getByTestId("pay-address-form")).toContainText("Remove the other recipients to send from your Platform balance.");
    await page.getByTestId("pay-amount").press("Enter");
    await expect(page.getByTestId("pay-route-sheet")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a two-step payment a relaunch left ready is offered to finish on Home and pays once (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("two-step-ready", theme));
    await page.getByTestId("hero-amount").waitFor();
    const card = page.getByTestId("pay-routes");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "ready");
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-resume-home.png`), fullPage: true });
    await page.getByTestId("pay-route-finish").click();
    await authorize(page);
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "sent");
    await expect(page.getByTestId("pay-route-finish")).toHaveCount(0);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-sent.png`), fullPage: true });
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a moving two-step payment can be cancelled, and says moved funds go to the Dash wallet (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("two-step-moving", theme));
    await page.getByTestId("hero-amount").waitFor();
    await page.getByTestId("sidebar-pay").click();
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "moving");
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-resume-pay.png`), fullPage: true });
    await page.getByTestId("pay-route-cancel").click();
    await expect(page.getByTestId("pay-route-cancel-ask")).toBeVisible();
    await page.getByTestId("pay-route-cancel-yes").click();
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "cancelled");
    await expect(page.getByTestId("pay-route-row-text")).toHaveText("Payment cancelled. Any funds already withdrawn stay in your Dash wallet.");
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-cancelled.png`), fullPage: true });
    expect(errors).toEqual([]);
  });

  test(`SEND-MATRIX a Finish refused for want of funds says why in plain words, and Finish and Cancel stay (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("two-step-finish-short", theme));
    await page.getByTestId("hero-amount").waitFor();
    await page.getByTestId("pay-route-finish").click();
    await authorize(page);
    const refused = page.getByTestId("pay-route-row-refused");
    await expect(refused).toHaveText("Add funds to your Dash wallet to resume this payment, or cancel it.");
    await expect(refused).not.toContainText("send.");
    await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("pay-route-finish")).toBeEnabled();
    await expect(page.getByTestId("pay-route-cancel")).toBeEnabled();
    await fontsReady(page);
    await page.screenshot({ path: artifactPath(info, `send-route-${theme}-finish-short.png`), fullPage: true });
    expect(errors).toEqual([]);
  });

  const KNOWN: [string, string, string][] = [
    ["two-step-ready-short", "ready", "There are fewer funds available than expected."],
    ["two-step-cancelled-unknown", "cancelled", "Payment cancelled. Any funds that arrive will stay in your Dash wallet."],
    ["two-step-not-moved-unknown", "notMoved", "Nothing was sent to the recipient. Check your Shielded balance before trying again."],
  ];
  for (const [scenario, state, text] of KNOWN) {
    test(`SEND-MATRIX a two-step payment says only what is known: ${scenario} (${theme})`, async ({ page }, info) => {
      const errors = trackPageErrors(page);
      await page.goto(fixtureUrl(scenario, theme));
      await page.getByTestId("hero-amount").waitFor();
      await expect(page.getByTestId("pay-route-row")).toHaveAttribute("data-state", state);
      await expect(page.getByTestId("pay-route-row-text")).toContainText(text);
      await expect(page.getByTestId("pay-route-row-text")).not.toContainText("The funds are in your Dash wallet");
      await fontsReady(page);
      await page.screenshot({ path: artifactPath(info, `send-route-${theme}-${scenario}.png`), fullPage: true });
      expect(errors).toEqual([]);
    });
  }
}

const OWN = ["core", "mixed", "shielded", "platform"] as const;
const OWN_TO = ["core", "mixing", "shielded", "platform"] as const;

for (const theme of FUNCTIONAL_THEMES) {
  test(`SEND-MYSELF Myself opens the move between own balances, and every pair it lists moves or says why (${theme})`, async ({ page }, info) => {
    const errors = trackPageErrors(page);
    await page.goto(fixtureUrl("coinjoin-mixing", theme));
    await page.getByTestId("hero-amount").waitFor();
    await page.getByTestId("sidebar-pay").click();
    const myself = page.getByTestId("pay-myself");
    await expect(myself).toHaveText("Myself");
    await fontsReady(page);
    await page.locator(".pay-recipient-actions").screenshot({ path: artifactPath(info, `send-myself-${theme}-row.png`) });
    await myself.click();
    const sheet = page.getByTestId("transfer-sheet");
    await expect(sheet).toBeVisible();
    // Still on Send: no address was needed, and the form is where it was.
    await expect(page.getByTestId("pay-address")).toHaveValue("");
    await page.screenshot({ path: artifactPath(info, `send-myself-${theme}-open.png`) });
    let pairs = 0;
    for (const from of OWN) {
      await page.getByTestId("transfer-from").click();
      const fromItem = page.getByTestId(`transfer-picker-${from}`);
      if ((await fromItem.count()) === 0) {
        await page.getByTestId("transfer-from").click();
        continue;
      }
      await fromItem.click();
      for (const to of OWN_TO) {
        if (to === from) continue;
        await page.getByTestId("transfer-to").click();
        const toItem = page.getByTestId(`transfer-picker-${to}`);
        if ((await toItem.count()) === 0) {
          await page.getByTestId("transfer-to").click();
          continue;
        }
        await toItem.click();
        pairs += 1;
        // A way to move (an enabled field or button), or the reason it can't: never a dead end.
        await expect
          .poll(async () => (await sheet.locator("input:not([disabled]), .dash-button-filledBlue:not([disabled]), [role=status], .dash-button-why, .field-hint").count()) > 0, { message: `${from} → ${to}` })
          .toBe(true);
      }
    }
    expect(pairs).toBeGreaterThanOrEqual(6);
    expect(errors).toEqual([]);
  });

  test(`SEND-MYSELF a pair that moves first opens that move on Send (${theme})`, async ({ page }) => {
    await page.goto(fixtureUrl("funded", theme));
    await page.getByTestId("hero-amount").waitFor();
    await page.getByTestId("sidebar-pay").click();
    await page.getByTestId("pay-address").fill(ADDRESSES.platform);
    await expect(page.getByText("Checking recipient…")).toHaveCount(0);
    await page.getByTestId("pay-from-core").getByRole("radio").check();
    await page.getByTestId("pay-from-core-next").click();
    await expect(page.getByTestId("transfer-sheet")).toBeVisible();
    await expect(page.getByTestId("transfer-from")).toContainText("Dash wallet");
    await expect(page.getByTestId("transfer-to")).toContainText("Platform");
    await expect(page.getByTestId("page-pay")).toBeVisible();
  });
}
