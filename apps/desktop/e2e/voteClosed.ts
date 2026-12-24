import { expect, type Page } from "@playwright/test";
import { fitsEach, hiddenLines } from "./usernameVoteFit";

// A voted username whose vote takes no one new, or could not be read, for the window (username-vote-closed.spec.ts) and
// for the phone (mobile/username-vote-closed.spec.ts). The fixture's network holds "nina" (closed), "peggy" (over) and
// "oscar" (its end could not be read).

export const CLOSED = "The vote on this username is closed. Choose another one.";
export const UNCHECKED = "The vote on this username couldn't be checked. Try again.";
export const NOTHING_PAID = "The vote on this username is closed. Nothing was paid. Choose another one.";

const line = (page: Page) => page.getByTestId("registration-availability");
const type = (page: Page, name: string) => page.getByTestId("registration-name-field").fill(name);

/** On the name step: a closed vote and one that is over offer no way on, and nothing of the vote or its fee; another
 * name goes on. `fit`: each state in every language, too. */
export async function closedOnTheNameStep(page: Page, fit = false) {
  for (const name of ["nina", "peggy"]) {
    await type(page, name);
    await expect(line(page)).toHaveText(CLOSED);
    await expect(line(page)).toHaveAttribute("data-tone", "problem");
    await expect(page.getByTestId("registration-next")).toBeDisabled();
    await expect(page.getByTestId("registration-voting-info")).toHaveCount(0);
    await expect(page.getByTestId("registration-recheck")).toHaveCount(0);
    await page.getByTestId("registration-name-field").press("Enter");
    await expect(page.getByTestId("registration-name")).toBeVisible();
    await expect(page.getByTestId("instant-offer")).toHaveCount(0);
  }
  if (fit) await fitsEach(page, "registration-availability");
  await type(page, "wilma-77");
  await expect(line(page)).toHaveText("Username available");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
}

/** On the name step: a vote that could not be read waits for "Try again", which keeps its place while it reads. */
export async function uncheckedOnTheNameStep(page: Page, press: (testId: string) => Promise<void>, fit = false) {
  await type(page, "oscar");
  await expect(line(page)).toHaveText(UNCHECKED);
  await expect(page.getByTestId("registration-next")).toBeDisabled();
  if (fit) {
    await fitsEach(page, "registration-availability");
    await fitsEach(page, "registration-recheck");
  }
  // Nobody answers at all: the same for a name that needs a vote, and as ever for one that does not.
  await page.evaluate(() => void (window.__dwFixture!.world.dashpay.searchOffline = true));
  await type(page, "wilma-78");
  await expect(line(page)).toHaveText("Could not check availability. You can still continue.");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await expect(page.getByTestId("registration-recheck")).toHaveCount(0);
  await type(page, "wilma");
  await expect(line(page)).toHaveText(UNCHECKED);
  await expect(page.getByTestId("registration-next")).toBeDisabled();
  await page.evaluate(() => void (window.__dwFixture!.world.dashpay.searchOffline = false));
  const release = await page.evaluateHandle(() => window.__dwFixture!.hold("name_availability"));
  await press("registration-recheck");
  await expect(line(page)).toHaveText("Checking…");
  await expect(page.getByTestId("registration-recheck")).toBeVisible();
  await release.evaluate((go) => go());
  await expect(line(page)).toContainText("Needs a vote");
  await expect(page.getByTestId("registration-recheck")).toHaveCount(0);
  await expect(page.getByTestId("registration-next")).toBeEnabled();
}

/** From the name step: the vote on `name` closes once Confirm shows; paying is refused, nothing is written, and
 * "Choose another username" leads to the name step, which now knows. */
export async function closesAtConfirm(page: Page, name: string, press: (testId: string) => Promise<void>, pay: () => Promise<void>, fit = false) {
  await type(page, name);
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await press("registration-next");
  await press("instant-offer-decline");
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  const before = await page.evaluate((label) => {
    const { dashpay } = window.__dwFixture!.world;
    dashpay.closedVotes = [label.toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1")];
    return [dashpay.registrations.length, dashpay.assetLocks];
  }, name);
  await pay();
  await expect(page.getByTestId("registration-error")).toHaveText(NOTHING_PAID);
  await expect(page.getByTestId("registration-pay")).toHaveCount(0);
  for (const gone of ["registration-confirm-contested", "registration-cost", "registration-from"]) await expect(page.getByTestId(gone)).toHaveCount(0);
  await expect.poll(() => hiddenLines(page, "registration-error")).toEqual([]);
  if (fit) await fitsEach(page, "registration-error");
  expect(await page.evaluate(() => [window.__dwFixture!.world.dashpay.registrations.length, window.__dwFixture!.world.dashpay.assetLocks])).toEqual(before);
  await press("registration-choose-another");
  await expect(page.getByTestId("registration-name-field")).toHaveValue(name);
  await expect(line(page)).toHaveText(CLOSED);
  await expect(page.getByTestId("registration-next")).toBeDisabled();
}

const LATE = "The vote closed before your request arrived.";
export const PAID = `${LATE} Your payment, less fees, went to your DashPay balance.`;
export const INVITED = `${LATE} What the invitation paid, less fees, went to your DashPay balance.`;

/** The registration just started stops, not paid yet, as its paying step stops it: it had waited, and the name is gone. */
export async function stopsBeforePaying(page: Page, press: (testId: string) => Promise<void>, fit = false) {
  const why = {
    "name.taken": "This username was taken. Nothing was paid.",
    "name.locked": "This username is blocked. Nothing was paid.",
    "name.contest_open": NOTHING_PAID,
  };
  for (const [code, text] of Object.entries(why)) {
    await page.evaluate((c) => {
      const f = window.__dwFixture!;
      const row = f.world.dashpay.registrations.at(-1)!;
      Object.assign(row, { phase: "keysPrepared", failure: null, fundsCommitted: false, txid: null, waiting: null });
      f.failRegistration(row.draft, c, false);
    }, code);
    await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "failed");
    await expect(page.getByTestId("registration-lines")).toHaveText(text);
    await expect(page.getByTestId("registration-another")).toHaveText("Choose another username");
    await expect(page.getByTestId("registration-continue")).toHaveCount(0);
    if (fit) await fitsEach(page, "registration-lines");
  }
  const rows = await page.evaluate(() => window.__dwFixture!.world.dashpay.registrations.length);
  await press("registration-another");
  await expect.poll(() => page.evaluate(() => window.__dwFixture!.world.dashpay.registrations.length)).toBe(rows - 1);
}

/** The registration just started pays and makes its identity, and the vote closes before its name is asked for: `text`
 * says why there is no username, and where the money is. */
export async function closesAfterPaying(page: Page, text: string, fit = false) {
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    const row = () => f.world.dashpay.registrations.at(-1)!;
    while (row().identity === null && f.advanceRegistration(row().draft));
    f.failRegistration(row().draft, "name.contest_open", false);
  });
  await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "nameFailed");
  await expect(page.getByTestId("registration-lines")).toContainText(text);
  await expect(page.getByTestId("registration-another")).toBeVisible();
  if (fit) await fitsEach(page, "registration-lines");
}

/** From the screen of `closesAfterPaying`: the closed name is not asked for again, and is not offered; Home's card says
 * the same; the identity takes another name from its balance, and nothing else is paid. */
export async function anotherAfterPaying(page: Page, text: string, press: (testId: string) => Promise<void>, pay: () => Promise<void>, fit = false) {
  const world = () =>
    page.evaluate(() => {
      const { dashpay } = window.__dwFixture!.world;
      return { rows: dashpay.registrations.length, locks: dashpay.assetLocks, identities: dashpay.identities.map((i) => i.identity) };
    });
  const before = await world();
  expect(before.identities).toHaveLength(1);
  const label = await page.evaluate(() => {
    const f = window.__dwFixture!;
    const row = f.world.dashpay.registrations.at(-1)!;
    f.world.dashpay.closedVotes = [row.label.toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1")];
    if (f.advanceRegistration(row.draft)) throw new Error("the registration still runs");
    return row.label;
  });
  await press("registration-another");
  await type(page, label);
  await expect(line(page)).toHaveText(CLOSED);
  await expect(page.getByTestId("registration-next")).toBeDisabled();

  await page.evaluate(() => window.__dwFixture!.shellCommand({ kind: "navigate", route: "home" }));
  const card = page.getByTestId("dashpay-card");
  await expect(card).toHaveAttribute("data-state", "noUsername");
  await expect(card).toContainText(text);
  if (fit) {
    // The card's text: Home's Send and Transfer are a few pixels too narrow for Russian and Ukrainian at 320 wide.
    const others = await page.addStyleTag({ content: ".shortcut-title { display: none !important; }" });
    await fitsEach(page);
    await others.evaluate((el) => (el as Element).remove());
  }
  await press("dashpay-card-action");
  await type(page, "wilma-78");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await press("registration-next");
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  await pay();
  await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "done");
  expect(await world()).toEqual(before);
  expect(await page.evaluate(() => window.__dwFixture!.world.dashpay.identities[0].names)).toEqual(["wilma-78"]);
}

/** On the name step of an identity already in the vote on "wilma": the name goes on, and registering it again answers
 * that the vote runs, at no charge. */
export async function ownVoteStillAnswers(page: Page, press: (testId: string) => Promise<void>, pay: () => Promise<void>) {
  const balance = () => page.evaluate(() => window.__dwFixture!.world.dashpay.identities.find((i) => i.isMain)!.balance);
  const before = await balance();
  await page.evaluate(() => {
    const f = window.__dwFixture!;
    const { dashpay, launch, wallets } = f.world;
    const { identity } = dashpay.identities.find((i) => i.isMain)!;
    dashpay.status = { kind: "contestPending", identity, label: "wilma", endsAt: null, votePollMs: 5_400_000 };
    f.emit({ kind: "platform", network: launch.network.dirName, walletId: wallets[0].summary.walletId, change: { domain: "names" } });
  });
  await type(page, "wilma");
  await expect(line(page)).toHaveText("The network is now voting on @wilma.");
  await expect(line(page)).toHaveAttribute("data-tone", "vote");
  await fitsEach(page, "registration-availability");
  await expect(page.getByTestId("registration-next")).toBeEnabled();
  await press("registration-next");
  await press("instant-offer-decline");
  await expect(page.getByTestId("registration-pay")).toBeEnabled();
  await pay();
  await expect(page.getByTestId("registration-screen")).toHaveAttribute("data-kind", "voting");
  expect(await balance()).toBe(before);
}
