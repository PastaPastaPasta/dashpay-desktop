import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NetworkInfo, ShieldedStatus, PendingPlatformFund, PlatformActivity, SendRouteView } from "../api/generated/types";
import type { PoolReading } from "../format/homeBalance";
import { resetShielded, shieldedFor } from "../shielded/flow";
import { moveFor, resetPlatformMoves } from "../platform/move";
import { fundFor, resetPlatformFunds } from "../platform/fund";
import { resetRecovery } from "../recovery/model";
import { resetTransfers } from "../transfer/model";
import * as PlatformMoveSheet from "./PlatformMoveSheet";
import * as ShieldedSheet from "./ShieldedSheet";
import { TransferAttention } from "./UnfinishedTransfersCard";
import { ShieldedMoveNotices } from "./ShieldedMoveNotice";
import { pendingFinisherFor, resetPendingFinishers } from "../transfer/pendingFinish";
import type { MoveFinisher, MoveLine } from "../transfer/moveFinish";

const reads = vi.hoisted(() => ({
  shielded: null as ShieldedStatus | null,
  funds: [] as PendingPlatformFund[],
  activity: [] as PlatformActivity[],
  activityRead: { isPending: false, isError: false },
  platform: 40_000_000 as PoolReading,
  platformDust: "0",
  routes: [] as SendRouteView[],
}));
vi.mock("../api/queries", async (original) => ({
  ...await original<typeof import("../api/queries")>(),
  useBackend: () => ({ now: () => new Date(1_800_000_000_000) }),
  useSendRoutes: () => ({ data: reads.routes }),
  useShieldedStatus: () => ({ data: reads.shielded }),
  usePendingPlatformFunds: () => ({ data: reads.funds }),
  usePlatformActivity: () => ({ data: reads.activity, ...reads.activityRead, refetch: () => undefined }),
  usePoolBalances: () => ({ shielded: 125_000_000, platform: reads.platform, platformDust: reads.platformDust }),
  useUnfinishedTransfers: () => ({ isSuccess: true, data: { locks: [], complete: true, unread: [], checking: false } }),
}));
vi.mock("../app/ui", async (original) => ({
  ...await original<typeof import("../app/ui")>(),
  useUi: (select: (state: unknown) => unknown) => select({ discreet: false, prefs: { unit: "dash", decimalDigits: 8, language: null } }),
}));
vi.mock("../onboarding/model", async (original) => ({
  ...await original<typeof import("../onboarding/model")>(),
  useModel: (model: unknown) => model,
}));
const network: NetworkInfo = { kind: "testnet", dirName: "testnet", unitName: "tDASH" };
const home = () => {
  // The App shell's driver hands the finisher the lists as read.
  const f = pendingFinisherFor("fixture", { shielded: shieldedFor({} as never, "fixture"), platform: fundFor({} as never, "fixture") });
  f.update({ shields: reads.shielded?.pendingShields ?? [], funds: reads.funds, shieldReady: false });
  return renderToStaticMarkup(createElement(TransferAttention, { walletId: "fixture", network }));
};
const op = (o: Partial<PlatformActivity>): PlatformActivity => ({ id: "op", kind: "moveToCore", state: "pending", credits: "40000000000", address: null, to: "y", expectedDuffs: null, feeCredits: null, at: 1, mayLand: true, estimated: false, ...o });
/** Every Home pool section test id, and text that only an attention row said. */
const POOL_IDS = ["platform-card", "shielded-card", "platform-card-dust", "platform-card-waiting", "platform-card-send-held", "shielded-card-pending", "shielded-unresolved", "shielded-unrecorded", "shielded-card-why", "platform-move-view"];

beforeEach(() => {
  resetShielded();
  resetPlatformMoves();
  resetPlatformFunds();
  resetRecovery();
  resetTransfers();
  resetPendingFinishers();
  reads.shielded = { active: true, protocolVersion: 13, activationVersion: 12, ready: true, balance: "125000000000", pending: "0", pendingShields: [], unresolvedSpends: [], heldSpends: [], held: "0", unrecordedSpends: [], syncedIndex: 4096, lastSyncAt: 1, syncing: false, proverReady: true, spendsAvailable: true, account: "bound", scan: null, lastPassFailed: false };
  reads.funds = [];
  reads.activity = [];
  reads.activityRead = { isPending: false, isError: false };
  reads.platform = 40_000_000;
  reads.platformDust = "0";
  reads.routes = [];
});

/** What a reader of `html` hears: its text, tags dropped (an amount's mark speaks its unit's name). */
const spoken = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

function expectNoPoolSection(html: string) {
  for (const id of POOL_IDS) expect(html).not.toContain(`data-testid="${id}"`);
}

describe("Home has no Platform or Shielded pool section", () => {
  it("has no pool card components left to render", () => {
    expect(Object.keys(PlatformMoveSheet)).not.toContain("PlatformMoveCard");
    expect(Object.keys(ShieldedSheet)).not.toContain("ShieldedCard");
  });

  it.each<[string, () => void]>([
    ["the normal state", () => {}],
    ["Platform dust only, 0.004005 tDASH", () => {
      reads.platform = 0;
      reads.platformDust = "400500000";
    }],
    ["a move Platform has not confirmed", () => {
      reads.activity = [op({})];
    }],
    ["a payment from Platform that may still go through", () => {
      reads.activity = [op({ kind: "send", state: "failed" })];
    }],
    ["Activity still being read", () => {
      reads.activityRead = { isPending: true, isError: false };
    }],
    ["a move running", () => {
      moveFor({} as never, "fixture").running = true;
    }],
    ["a Shielded amount on its way", () => {
      reads.shielded!.pending = "25000000000";
    }],
    ["an unresolved Shielded payment", () => {
      reads.shielded!.unresolvedSpends = [{ activityId: "unresolved", transition: "00", attempts: 0 }];
    }],
    ["a held Shielded payment", () => {
      reads.shielded!.heldSpends = [{ activityId: "held", transition: "00", credits: "30000000000" }];
      reads.shielded!.held = "30000000000";
    }],
    ["an unrecorded Shielded payment", () => {
      reads.shielded!.unrecordedSpends = [{ activityId: "lost", since: 1 }];
    }],
    ["an add to Platform this version can't finish", () => {
      reads.funds = [{ txid: "small", duffs: 5_000, proved: true, consumptionUnknown: false, state: "tooSmall" }];
    }],
  ])("renders nothing in %s", (_, set) => {
    set();
    const html = home();
    expect(html).toBe("");
  });
});

describe("Home asks for attention only for what needs the user", () => {
  it.each<[string, () => void]>([
    ["an add to Shielded waiting for its lock's proof", () => {
      reads.shielded!.pendingShields = [{ txid: "pending", duffs: 50_000_000, proved: false, consumptionUnknown: false }];
    }],
    ["an add to Platform waiting for its lock's proof", () => {
      reads.funds = [{ txid: "fund", duffs: 50_000_000, proved: false, consumptionUnknown: false, state: "confirming" }];
    }],
    ["an add to Platform ready to finish", () => {
      reads.funds = [{ txid: "fund", duffs: 50_000_000, proved: true, consumptionUnknown: false, state: "ready" }];
    }],
  ])("shows nothing for %s: it is pending, on its balance row", (_, set) => {
    set();
    const html = home();
    expect(html).toBe("");
    expect(html).not.toMatch(/unfinished|locked|not applied/i);
  });

  it("a shield that may already be applied: one line and Check again", () => {
    reads.shielded!.pendingShields = [{ txid: "checking", duffs: 50_000_000, proved: true, consumptionUnknown: true }];
    const html = home();
    expect(html).toContain('data-testid="transfer-attention"');
    expect(html).toContain('data-testid="pending-checking"');
    // Its amount as the balances write it: the Dash mark, its unit's name for screen readers.
    expect(spoken(html)).toContain("Can't confirm 0.50000000 tDASH reached Shielded");
    expect(html).toContain('class="glyph"');
    expect(html).toContain('data-testid="pending-checking-action"');
    expect(html).toContain("Check again");
    expectNoPoolSection(html);
  });

  it("an add to Platform that may already be applied: one line and Check again", () => {
    reads.funds = [{ txid: "fund", duffs: 50_000_000, proved: true, consumptionUnknown: true, state: "checking" }];
    const html = home();
    // Its amount as the balances write it: the Dash mark, its unit's name for screen readers.
    expect(spoken(html)).toContain("Can't confirm 0.50000000 tDASH reached Platform");
    expect(html).toContain('class="glyph"');
    expect(html).toContain("Check again");
  });

  it.each([
    ["shielded", "shielded-unseen"],
    ["fund", "platform-fund-unseen"],
    ["move", "platform-move-unseen"],
  ] as const)("keeps an unseen %s result and its Show", (flow, row) => {
    const f = flow === "shielded" ? shieldedFor({} as never, "fixture") : flow === "fund" ? fundFor({} as never, "fixture") : moveFor({} as never, "fixture");
    f.step = "refused";
    const html = home();
    expect(html).toContain('data-testid="transfer-attention"');
    expect(html).toContain(`data-testid="${row}"`);
    expect(html).toContain(`data-testid="${row}-action"`);
    expect(html).toContain("Show");
    expectNoPoolSection(html);
  });

  it("keeps the failed Activity check and its Check again", () => {
    reads.activityRead = { isPending: false, isError: true };
    const html = home();
    expect(html).toContain('data-testid="platform-move-why"');
    expect(html).toContain("Couldn&#x27;t check for a pending move.");
    expect(html).toContain('data-testid="platform-move-why-action"');
    expectNoPoolSection(html);
  });
});

describe("a two-step payment asks on Home only when in trouble", () => {
  const route = (o: Partial<SendRouteView>): SendRouteView => ({ id: "r1", source: "platform", recipient: "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf", amountDuffs: 25_000_000, step1Credits: "1", step1FeeCredits: "1", step1ExpectedDuffs: 25_000_000, step2FeeDuffs: 226, ownAddress: "yOwn", createdAt: 1_800_000_000 - 60, state: { kind: "ready" }, arrivedDuffs: 25_000_226, step1Known: true, auto: { kind: "off" }, ...o });

  it.each<[string, Partial<SendRouteView>]>([
    ["ready, waiting on the user", {}],
    ["armed", { auto: { kind: "armed" } }],
    ["moving", { state: { kind: "moving" } }],
    ["sent", { state: { kind: "sent", txid: "t" } }],
  ])("nothing when %s", (_, o) => {
    reads.routes = [route(o)];
    expect(home()).toBe("");
  });

  it("one line and Details when step 1 didn't go through", () => {
    reads.routes = [route({ state: { kind: "notMoved" } })];
    const html = home();
    expect(html).toContain('data-testid="route-notMoved"');
    expect(html).toContain("Payment of 0.25000000 tDASH didn&#x27;t go through");
    expect(html).toContain('data-testid="route-notMoved-action"');
    expect(html).not.toMatch(/two-step|unfinished/i);
  });

  it("describes window Home transfer and move buttons by their line text and disabled reason (#2458)", () => {
    reads.shielded!.ready = false;
    reads.shielded!.pendingShields = [
      { txid: "a", duffs: 50_000_000, proved: true, consumptionUnknown: true },
      { txid: "b", duffs: 75_000_000, proved: true, consumptionUnknown: true },
    ];
    const transferHtml = home();
    const textIds = [...transferHtml.matchAll(/<span id="([^"]+)" class="transfer-attention-text">/g)].map((m) => m[1]);
    const actionDescribed = [...transferHtml.matchAll(/data-testid="pending-checking-action"[^>]*aria-describedby="([^"]+)"/g)].map((m) => m[1]);
    expect(textIds).toHaveLength(2);
    expect(actionDescribed).toHaveLength(2);
    expect(textIds[0]).not.toBe(textIds[1]);
    // Each disabled button is described by its own line id first, then its disabled reason id.
    for (let i = 0; i < 2; i++) {
      const parts = actionDescribed[i].split(" ");
      expect(parts[0]).toBe(textIds[i]);
      expect(parts.length).toBe(2);
      expect(transferHtml).toContain(`id="${parts[1]}" class="dash-button-why"`);
    }

    const moveLines: MoveLine[] = [
      { id: "m1", kind: "needsUser", moved: "0", left: "10000000000", remaining: "10000000000", address: "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf", syncing: false },
      { id: "m2", kind: "needsUser", moved: "5000000000", left: "20000000000", remaining: "20000000000", address: "yTsGq4wV8wf5gkP5o2W4g5S8V9jX6Y7Z8A", syncing: false },
    ];
    const mover = { lines: moveLines, busy: false, subscribe: () => () => undefined, byUser: vi.fn(), dismiss: vi.fn() } as unknown as MoveFinisher;
    const moveHtml = renderToStaticMarkup(createElement(ShieldedMoveNotices, { mover, flow: shieldedFor({} as never, "fixture"), network }));
    const moveIds = [...moveHtml.matchAll(/<span id="([^"]+)" class="transfer-attention-text">/g)].map((m) => m[1]);
    const finishDescribed = [...moveHtml.matchAll(/data-testid="shielded-move-needsUser-action"[^>]*aria-describedby="([^"]+)"/g)].map((m) => m[1]);
    const dismissDescribed = [...moveHtml.matchAll(/data-testid="shielded-move-needsUser-dismiss"[^>]*aria-describedby="([^"]+)"/g)].map((m) => m[1]);
    expect(moveIds).toHaveLength(2);
    expect(moveIds[0]).not.toBe(moveIds[1]);
    expect(finishDescribed).toEqual(moveIds);
    expect(dismissDescribed).toEqual(moveIds);
  });
});
