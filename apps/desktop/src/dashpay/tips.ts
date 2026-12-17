import type { Backend } from "../api/backend";
import type { TipAddresses, TipKindName } from "../api/generated/types";
import { shortId } from "../contacts/model";

export interface TipRecipient {
  walletId: string;
  identity: string;
  username: string | null;
  kind: TipKindName;
  address: string;
}

export class TipChanged extends Error {}

/** Who a payment to a username pays, as its review says it: the verified username. */
export const tipName = (tip: Pick<TipRecipient, "identity" | "username">): string => (tip.username ? `@${tip.username}` : shortId(tip.identity));

export async function verifyTip(api: Partial<Pick<Backend, "dashpayTipAddresses">>, walletId: string, tip: TipRecipient, address: string) {
  if (!api.dashpayTipAddresses || tip.walletId !== walletId || address !== tip.address) throw new TipChanged();
  const fresh = await api.dashpayTipAddresses(walletId, tip.identity, tip.username).catch(() => null);
  if (fresh?.[tip.kind] !== address) throw new TipChanged();
}

export type Published = Pick<TipAddresses, TipKindName>;
type Source = "core" | "mixed" | "shielded" | "platform";

const PAYS: Record<Source, TipKindName> = { core: "core", mixed: "core", shielded: "shielded", platform: "platform" };
const PREFERRED: readonly TipKindName[] = ["shielded", "core", "platform"];

export const publishedKinds = (p: Published): TipKindName[] => PREFERRED.filter((k) => !!p[k]);

/** The published address `source` pays in one payment, or `null`: the address of its own kind, and
 * from the Dash wallet a Shielded one when they publish no Dash address. */
export const kindFrom = (source: Source, p: Published): TipKindName | null => (p[PAYS[source]] ? PAYS[source] : source === "core" && p.shielded ? "shielded" : null);

/** Where a payment to a username starts: the first published address whose own balance holds funds,
 * Shielded first; with no such balance, the first published one. `undefined` while a balance that
 * could decide is unread, `null` when nothing is published. */
export function startKind(p: Published, funds: Record<TipKindName, number | undefined>): TipKindName | null | undefined {
  const kinds = publishedKinds(p);
  for (const kind of kinds) {
    if (funds[kind] === undefined) return undefined;
    if (funds[kind]! > 0) return kind;
  }
  return kinds[0] ?? null;
}
