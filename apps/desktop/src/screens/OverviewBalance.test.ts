import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { BackendContext, keys } from "../api/queries";
import { IpcBackend } from "../api/tauri";
import { installFixture } from "../fixture";
import { FIXTURE_WALLET_ID as walletId } from "../fixture/scenarios";
import { Overview } from "./Overview";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, get, server) => react.useSyncExternalStore(subscribe, get, server ?? get);
  return { ...react, default: { ...react, useSyncExternalStore }, useSyncExternalStore };
});

afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

it("keeps an empty pool's cell while it has something pending and drops the strip, Core alone, when that clears", async () => {
  vi.stubGlobal("window", globalThis);
  const { world } = installFixture({ scenario: "funded" });
  const backend = new IpcBackend("fixture");
  const client = new QueryClient();
  const balances = (await backend.balance(walletId))!;
  const shielded = (await backend.shieldedStatus(walletId))!;
  const platform = (await backend.platformAddresses(walletId))!;
  client.setQueryData(keys.platformAddresses(walletId), { ...platform, credits: "0", movableCredits: "0", duffs: 0, addresses: [] });
  client.setQueryData(keys.platformActivity(walletId), []);
  const home = createElement(Overview, { walletId, network: world.launch.network, onOpen: () => {} });
  const render = (pending: boolean) => {
    const unconfirmed = pending ? 10_000_000 : 0;
    client.setQueryData(keys.balance(walletId), { ...balances, unconfirmed, total: balances.confirmed + unconfirmed });
    client.setQueryData([...keys.balance(walletId), "incoming"], []);
    client.setQueryData(keys.homePools(walletId), { shielded: null, platform: null });
    client.setQueryData(keys.shieldedStatus(walletId), { ...shielded, balance: "0", pending: pending ? "49609190000" : "0" });
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: backend }, home)));
  };
  const arriving = render(true);
  const settled = render(false);
  expect(arriving).toContain('title="30.29698287 tDASH"');
  expect(settled).toContain('title="30.19698287 tDASH"');
  expect(arriving.match(/data-testid="breakdown-(core|shielded|platform)"/g)).toEqual(['data-testid="breakdown-core"', 'data-testid="breakdown-shielded"']);
  expect(arriving).not.toContain("data-no-strip");
  expect(settled).not.toContain('data-testid="hero-breakdown"');
  expect(settled).toContain('data-no-strip="true"');
  const cell = (pool: string) => new RegExp('data-testid="breakdown-' + pool + '"[^>]*>(.*?)</div>').exec(arriving)?.[1];
  expect(cell("core")).toContain("0.10 pending");
  expect(cell("core")).toMatch(/role="tooltip"[^>]*>Included in your balance while it confirms</);
  expect(cell("shielded")).toMatch(/role="tooltip"[^>]*>Pending history \(in \+ out\): 0\.4960919 tDASH</);
  expect(cell("shielded")).toContain('<span class="breakdown-subtitle"></span>');
  expect(settled).not.toContain("Pending history (in + out): 0.4960919");
  // Row descriptions use aria-describedby instead of draft aria-description (#1187).
  expect(arriving).not.toContain("aria-description=");
  expect(cell("shielded")).toContain("Private balance");
});

it("shows visible markers for Core immature/locked and Shielded holds and qualifies total while Platform move is pending (#1187)", async () => {
  vi.stubGlobal("window", globalThis);
  const { world } = installFixture({ scenario: "funded" });
  const backend = new IpcBackend("fixture");
  const client = new QueryClient();
  const balances = (await backend.balance(walletId))!;
  const shielded = (await backend.shieldedStatus(walletId))!;
  const platform = (await backend.platformAddresses(walletId))!;
  client.setQueryData(keys.balance(walletId), { ...balances, unconfirmed: 0, immature: 200_000_000, locked: 500_000_000 });
  client.setQueryData([...keys.balance(walletId), "incoming"], []);
  client.setQueryData(keys.homePools(walletId), { shielded: null, platform: null });
  client.setQueryData(keys.shieldedStatus(walletId), {
    ...shielded,
    balance: "100000000000",
    held: "30000000000",
    heldSpends: [{ activityId: "h1", transition: "00", credits: "30000000000" }],
  });
  client.setQueryData(keys.platformAddresses(walletId), { ...platform, credits: "50000000000", movableCredits: "50000000000", duffs: 50_000_000 });
  client.setQueryData(keys.platformActivity(walletId), [{ id: "m1", kind: "moveToCore", state: "pending", mayLand: true, credits: "10000000000", duffs: 10_000_000, feeCredits: "0", createdAt: 1 }]);
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(BackendContext.Provider, { value: backend }, createElement(Overview, { walletId, network: world.launch.network, onOpen: () => {} }))),
  );
  const cell = (pool: string) => new RegExp('data-testid="breakdown-' + pool + '"[^>]*>(.*?)</div>').exec(html)?.[1];
  expect(cell("core")).toContain("2.00 immature · 5.00 locked");
  expect(cell("shielded")).toContain("0.30 held");
  expect(cell("shielded")).toMatch(/role="tooltip"[^>]*>0\.30 tDASH held for a payment</);
  expect(html).toContain('data-testid="hero-amount" data-provisional="true"');
});
