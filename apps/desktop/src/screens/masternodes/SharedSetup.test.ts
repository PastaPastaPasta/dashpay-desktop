// Shared masternode setup & session UI regressions:
// - #455: invalid BLS operator key and wrong-network voting/reward addresses refused on their step
// - #520: fee control on Your coins step feeds the estimate line and StartSharedRequest
// - #695: joiner reward picker in SharedSessionSheet
// - #714: Paste a reply hidden when no reply is expected, check-code banner doesn't repeat the code

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Backend } from "../../api/backend";
import type { NetworkInfo, SharedCapability, WalletSummary } from "../../api/generated/types";
import { BackendContext, keys } from "../../api/queries";
import { participantSession } from "../../fixture/shared";
import { t } from "../../i18n";
import { mnKeys } from "../../masternodes/queries";
import { RewardPicker, SharedSetup } from "./SharedSetup";
import { SharedSessionSheet } from "./Shared";

vi.mock("../../app/ui", async (original) => ({
  ...(await original<typeof import("../../app/ui")>()),
  useUi: (select: (state: unknown) => unknown) => select({ discreet: false, prefs: { unit: "dash", decimalDigits: 8, language: null } }),
}));

vi.mock("../../api/syncDisplay", async (original) => ({
  ...(await original<typeof import("../../api/syncDisplay")>()),
  useShownSync: () => undefined,
  useRawSync: () => undefined,
}));

const TESTNET: NetworkInfo = { kind: "testnet", dirName: "testnet", unitName: "tDASH" };
const W = "fixture";
const wallet = { walletId: W, watchOnly: false, name: "Alice" } as WalletSummary;
const ACTIVE: SharedCapability = { v24: "active", evonodeShares: "inactive", canSend: true };

function render(el: ReactElement, seed: (q: QueryClient) => void = () => {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(mnKeys.sharedCapability(W), ACTIVE);
  seed(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: {} as Backend }, el)));
}

describe("SharedSetup (#455, #520)", () => {
  it("renders the fee control on Your coins and feeds a lowered fee into the estimate line (#520)", () => {
    const html = render(
      createElement(SharedSetup, {
        wallet,
        network: TESTNET,
        onClose: () => {},
        onCreated: () => {},
        initialStep: "coins",
        initialFee: 1_500,
      }),
      (q) => {
        q.setQueryData(keys.balance(W), { spendable: 500_0000_2000, total: 500_0000_2000, unconfirmed: 0, locked: 0, immature: 0 });
      },
    );
    expect(html).toContain('data-testid="sh-setup-fee"');
    expect(html).toContain('value="1500"');
    expect(html).toContain("500.00001500");
    expect(html).toContain("0.00001500");
  });

  it("renders inline error under RewardPicker when given a wrong-network address (#455)", () => {
    const html = render(
      createElement(RewardPicker, {
        reward: "address",
        address: "XpMainnetAddr",
        onReward: () => {},
        onAddress: () => {},
        addressError: t("masternodes.shared.setup.error.wrongNetwork", { network: "Testnet" }),
        testIdPrefix: "sh-setup-reward",
      }),
    );
    expect(html).toContain('data-testid="sh-setup-reward-address-error"');
    expect(html).toContain("Testnet");
  });
});

describe("SharedSessionSheet (#695, #714)", () => {
  it("offers the joiner a reward picker on the Join step (#695)", () => {
    const invited = participantSession("invited");
    const html = render(
      createElement(SharedSessionSheet, {
        wallet,
        network: TESTNET,
        open: { id: invited.id, imported: null },
        onClose: () => {},
      }),
      (q) => {
        q.setQueryData(mnKeys.sharedSession(W, invited.id), invited);
      },
    );
    expect(html).toContain('data-testid="sh-join-reward"');
    expect(html).toContain('data-testid="sh-join-reward-refund"');
    expect(html).toContain('data-testid="sh-join-reward-new_address"');
    expect(html).toContain('data-testid="sh-join-reward-address"');
    expect(html).not.toContain('data-testid="sh-reply"');
  });

  it("hides Paste a reply when the participant already has an action to take (#714)", () => {
    const signing = participantSession("signing");
    const html = render(
      createElement(SharedSessionSheet, {
        wallet,
        network: TESTNET,
        open: { id: signing.id, imported: null },
        onClose: () => {},
      }),
      (q) => {
        q.setQueryData(mnKeys.sharedSession(W, signing.id), signing);
      },
    );
    expect(html).not.toContain('data-testid="sh-reply"');
    expect(html).toContain("mg-sheet-footer-sticky");
  });

  it("does not repeat the check code twice in the received-message banner (#714)", () => {
    const banner = t("masternodes.shared.importPanel.received", { code: "ABCD-1234" });
    expect(banner.match(/ABCD-1234/g)).toHaveLength(1);
  });
});
