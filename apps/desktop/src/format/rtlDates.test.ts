// Regression tests for #264: dates and times follow the UI language and are isolated (<bdi> or
// <bdi dir="ltr">) under RTL so bidi reordering never scrambles their parts.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { Backend } from "../api/backend";
import type { LaunchInfo, NetworkInfo, NodeSummary, TxRow, Utxo } from "../api/generated/types";
import { BackendContext } from "../api/queries";
import { DEFAULT_PREFS, ui } from "../app/ui";
import { CoinTable, coinDate } from "../components/coins";
import { TxGroups, TxTable, type RowContext } from "../components/history";
import { display } from "../format/display";
import { shortDate } from "../governance/model";
import { clockText, lastPassRow } from "../tools/dashpayInfo";
import { informationSections } from "../tools/information";

const TESTNET: NetworkInfo = { kind: "testnet", dirName: "testnet", unitName: "tDASH" };
const SAMPLE_TS = 1_791_287_995; // Oct 6, 2026 11:59:55 UTC

const SAMPLE_UTXO: Utxo = {
  outpoint: { txid: "a".repeat(64), vout: 0 },
  amount: 100_000_000,
  address: "yWHKdVJW7zCuzVLUvaa1xrUFVsbbvFdbQm",
  label: "Alice",
  confirmations: 6,
  blockHeight: 100,
  timestamp: SAMPLE_TS,
  instantLocked: false,
  chainLocked: true,
  isChange: false,
  isCoinbase: false,
  userLocked: false,
  reserved: false,
  coinjoinRounds: null,
  coinjoinDenominated: false,
  spendable: true,
  assetLockSpendable: true,
  excluded: null,
  receivedUnconfirmed: false,
  pendingUnproven: false,
};

const SAMPLE_ROW: TxRow = {
  txid: "b".repeat(64),
  recordIndex: 0,
  txType: "recvWithAddress",
  category: "received",
  status: { kind: "confirmed", confirmations: 6, instantLocked: false, chainLocked: true, maturesIn: null },
  timestamp: SAMPLE_TS,
  blockHeight: 100,
  amount: 100_000_000,
  fee: null,
  address: "yWHKdVJW7zCuzVLUvaa1xrUFVsbbvFdbQm",
  label: "Alice",
  countsTowardBalance: true,
  involvesWatchOnly: false,
};

describe("RTL dates and UI-language formatting (#264)", () => {
  afterEach(() => {
    ui.set({ prefs: DEFAULT_PREFS });
  });

  it("Coin Selection formats dates in the UI language and isolates them in <bdi>", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "de" } });
    const deDate = coinDate(SAMPLE_UTXO, "en-US");
    expect(deDate).toBe(new Date(SAMPLE_TS * 1000).toLocaleString("de", { dateStyle: "short", timeStyle: "short" }));

    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ar" } });
    const stubBackend = { locale: "en-US", now: () => new Date(SAMPLE_TS * 1000) } as unknown as Backend;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToStaticMarkup(
      createElement(
        BackendContext.Provider,
        { value: stubBackend },
        createElement(
          QueryClientProvider,
          { client },
          createElement(CoinTable, {
            coins: [SAMPLE_UTXO],
            shown: display({ unit: "dash", decimalDigits: 2 }, TESTNET, false),
            selected: new Set<string>(),
            onToggle: () => {},
            detail: {
              sort: { column: "amount", ascending: false },
              onSort: () => {},
              groups: null,
              onToggleGroup: () => {},
              actions: () => null,
            },
          }),
        ),
      ),
    );
    const arDate = coinDate(SAMPLE_UTXO, "en-US");
    expect(html).toContain(`<bdi>${arDate}</bdi>`);
  });

  it("Activity list and table wrap bare dates and times in <bdi>", () => {
    const ctx: RowContext = {
      now: new Date(SAMPLE_TS * 1000),
      locale: "en-US",
      display: display({ unit: "dash", decimalDigits: 2 }, TESTNET, false),
      discreet: false,
      fiat: { shown: false, stale: false, text: () => null, view: undefined, staleTitle: undefined },
    };
    const listHtml = renderToStaticMarkup(createElement(TxGroups, { rows: [SAMPLE_ROW], ctx, onOpen: () => {}, testIdPrefix: "tx" }));
    expect(listHtml).toMatch(/<span class="tx-row-time"><bdi>[^<]+<\/bdi><\/span>/);

    const tableHtml = renderToStaticMarkup(createElement(TxTable, { rows: [SAMPLE_ROW], ctx, onOpen: () => {}, sort: "newestFirst", onSort: () => {} }));
    expect(tableHtml).toMatch(/<button[^>]*data-testid="table-tx-row-[^"]*"[^>]*><bdi>[^<]+<\/bdi><\/button>/);
  });

  it("shortDate and DashPayInfo dates follow the UI language when chosen", () => {
    ui.set({ prefs: { ...DEFAULT_PREFS, language: "de" } });
    const deShort = shortDate(SAMPLE_TS);
    expect(deShort).toBe(new Intl.DateTimeFormat("de", { month: "short", day: "numeric" }).format(SAMPLE_TS * 1000));

    const dePass = lastPassRow({ startedAt: SAMPLE_TS - 10, finishedAt: SAMPLE_TS, failureCode: null, newRequests: 0, newContacts: 0, newPayments: 0 }, "UTC", "en-US");
    expect(dePass.value).toBe(new Intl.DateTimeFormat("de", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" }).format(SAMPLE_TS * 1000));

    ui.set({ prefs: { ...DEFAULT_PREFS, language: "ar" } });
    const arClock = clockText(SAMPLE_TS - 60, SAMPLE_TS, "UTC", "en-US");
    expect(arClock).toBe(new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format((SAMPLE_TS - 60) * 1000));
  });

  it("Tools Information marks diagnostic en-US date rows as ltr for <bdi dir=ltr> isolation", () => {
    const launch = { buildVersion: "1.0.0", engineVersion: "1.0.0", network: TESTNET } as unknown as LaunchInfo;
    const info: NodeSummary = {
      network: TESTNET,
      userAgent: "/DashPayDesktop:1.0/",
      dataDir: "/tmp/dash",
      startupTime: SAMPLE_TS,
      connectionsIn: 0,
      connectionsOut: 4,
      localAddresses: [],
      tipHeight: 100,
      tipTime: SAMPLE_TS,
      tipHash: "0".repeat(64),
      mempoolTxCount: null,
      mempoolUsageBytes: null,
      masternodes: null,
      evonodes: null,
      bestChainlock: { height: 100, blockTime: SAMPLE_TS, blockHash: "1".repeat(64) },
    };
    const rows = informationSections(launch, info, "UTC").flatMap((s) => s.rows);
    expect(rows.find((r) => r.title === "Startup time")?.ltr).toBe(true);
    expect(rows.find((r) => r.title === "Last block time")?.ltr).toBe(true);
    expect(rows.find((r) => r.title === "ChainLocks")?.ltr).toBe(true);
  });
});
