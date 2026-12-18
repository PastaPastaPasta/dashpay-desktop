import type { Backend } from "../api/backend";
import type { ShieldedStatus, TipAddresses, TipKindName } from "../api/generated/types";
import { shortId } from "../contacts/model";

export interface TipRecipient {
  walletId: string;
  identity: string;
  username: string | null;
  kind: TipKindName;
  address: string;
}

export class TipChanged extends Error {}
/** An earlier payment that may still go through holds this one (`earlierPayment`). */
export class TipPending extends Error {}

/** Who a payment to a username pays, as its review says it: the verified username. */
export const tipName = (tip: Pick<TipRecipient, "identity" | "username">): string => (tip.username ? `@${tip.username}` : shortId(tip.identity));

export async function verifyTip(api: Partial<Pick<Backend, "dashpayTipAddresses">>, walletId: string, tip: TipRecipient, address: string) {
  if (!api.dashpayTipAddresses || tip.walletId !== walletId || address !== tip.address) throw new TipChanged();
  const fresh = await api.dashpayTipAddresses(walletId, tip.identity, tip.username).catch(() => null);
  if (fresh?.[tip.kind] !== address) throw new TipChanged();
}

type Earlier = Pick<ShieldedStatus, "held" | "unresolvedSpends" | "unrecordedSpends" | "pendingShields">;
/** An earlier payment may still go through, so a payment to `address` now could pay it twice: a
 * Shielded spend held, unresolved or of lost record, or a Dash wallet payment to that address (or to
 * one that cannot be read) that is still open. */
export const earlierPayment = (s: Earlier, address: string): boolean =>
  BigInt(s.held) !== 0n || s.unresolvedSpends.length > 0 || s.unrecordedSpends.length > 0 || s.pendingShields.some((p) => p.recipient === address || !!p.recipientUnavailable);

/** The Dash wallet's payment to a username's Shielded address, checked as it is authorized: the
 * Shielded status read now shows no earlier payment that may still go through. */
export async function verifyNoEarlier(api: Partial<Pick<Backend, "shieldedStatus">>, walletId: string, address: string) {
  const status = await api.shieldedStatus?.(walletId).catch(() => null);
  if (!status?.active) throw new TipChanged();
  if (earlierPayment(status, address)) throw new TipPending();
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
