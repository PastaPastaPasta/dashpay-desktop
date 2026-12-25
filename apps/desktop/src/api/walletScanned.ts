// Whether a wallet's scan of the Dash chain has reached the tip since the network was opened. Until it has, a
// wallet restored from its phrase doesn't know its own history: an address it takes for unused may have been paid
// before, and Dash it moves to itself may not show for hours. No Dash moves from Shielded for a payment till then.

import type { SyncStatus } from "./generated/types";
import { SETTLE_BLOCKS } from "../format/sync";
import type { Backend } from "./backend";

/** The height each wallet's scan had reached when it was last at the tip. */
const reached = new Map<string, number>();
/** Counts what was forgotten: a read from before it says nothing after. */
let opened = 0;

/** `sync`: the engine's own reading, never one held for display. `height`: the wallet's scan height. Once at the tip a
 * wallet stays so while new blocks come, or another wallet's scan holds its own back; not one scanned again from
 * further back. */
export function walletScanned(walletId: string, sync: Pick<SyncStatus, "caughtUp" | "tipHeight"> | null | undefined, height: number | null | undefined): boolean {
  if (height == null) return false;
  if (sync?.caughtUp && sync.tipHeight !== null && sync.tipHeight - height <= SETTLE_BLOCKS) reached.set(walletId, height);
  const at = reached.get(walletId);
  return at !== undefined && height >= at - SETTLE_BLOCKS;
}

/** `walletScanned` as the engine answers now; not while it can't be read. */
export async function readScanned(api: Pick<Backend, "syncStatus" | "walletScanHeight">, walletId: string): Promise<boolean> {
  try {
    const [sync, height] = await Promise.all([api.syncStatus(), api.walletScanHeight(walletId)]);
    return walletScanned(walletId, sync, height);
  } catch {
    return false;
  }
}

/** The network is caught up: each of `wallets` not yet known to be at the tip is read, before another wallet's scan
 * holds the network back. */
export function noteScanned(api: Pick<Backend, "walletScanHeight">, sync: Pick<SyncStatus, "caughtUp" | "tipHeight">, wallets: readonly { walletId: string }[]) {
  if (!sync.caughtUp) return;
  for (const { walletId } of wallets) {
    if (reached.has(walletId)) continue;
    const since = opened;
    void api.walletScanHeight(walletId).then((height) => {
      if (since === opened) walletScanned(walletId, sync, height);
    }, () => undefined);
  }
}

/** The wallet was removed, or without one the network closed or opened. */
export function forgetScanned(walletId?: string) {
  opened += 1;
  if (walletId === undefined) reached.clear();
  else reached.delete(walletId);
}
