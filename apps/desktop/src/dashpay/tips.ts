import type { Backend } from "../api/backend";
import type { TipKindName } from "../api/generated/types";

export interface TipRecipient {
  walletId: string;
  identity: string;
  username: string | null;
  kind: TipKindName;
  address: string;
}

export class TipChanged extends Error {}

export async function verifyTip(api: Partial<Pick<Backend, "dashpayTipAddresses">>, walletId: string, tip: TipRecipient, address: string) {
  if (!api.dashpayTipAddresses || tip.walletId !== walletId || address !== tip.address) throw new TipChanged();
  const fresh = await api.dashpayTipAddresses(walletId, tip.identity, tip.username).catch(() => null);
  if (fresh?.[tip.kind] !== address) throw new TipChanged();
}
