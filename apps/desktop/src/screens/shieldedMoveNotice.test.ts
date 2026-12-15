import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { NetworkInfo } from "../api/generated/types";
import type { ShieldedFlow } from "../shielded/flow";
import type { MoveFinisher, MoveLine } from "../transfer/moveFinish";
import { ShieldedMoveNotices } from "./ShieldedMoveNotice";

const NETWORK: NetworkInfo = { kind: "testnet", dirName: "testnet", unitName: "tDASH" };
const LINE: MoveLine = { id: "m1", kind: "needsUser", moved: "100000000000", left: "50000000000", remaining: "50000000000", address: "y".repeat(34), syncing: false };
const model = { subscribe: () => () => undefined, version: () => 0 };

const render = (finisherBusy: boolean) => {
  const mover = { ...model, lines: [LINE], busy: finisherBusy, byUser: async () => undefined, dismiss: async () => undefined } as unknown as MoveFinisher;
  const flow = { ...model, running: false, quietRunning: false } as unknown as ShieldedFlow;
  return renderToStaticMarkup(createElement(ShieldedMoveNotices, { mover, flow, network: NETWORK }));
};
const disabled = (html: string, testId: string) => new RegExp(`<button[^>]*data-testid="${testId}"[^>]*disabled=""|<button[^>]*disabled=""[^>]*data-testid="${testId}"`).test(html);

describe("Home's line for a move that stopped part way", () => {
  it("offers neither Finish nor × while the finisher's own finish or × runs", () => {
    const idle = render(false);
    expect(disabled(idle, "shielded-move-needsUser-action")).toBe(false);
    expect(disabled(idle, "shielded-move-needsUser-dismiss")).toBe(false);
    const busy = render(true);
    expect(disabled(busy, "shielded-move-needsUser-action")).toBe(true);
    expect(disabled(busy, "shielded-move-needsUser-dismiss")).toBe(true);
  });
});
