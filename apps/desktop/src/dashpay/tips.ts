import type { Backend } from "../api/backend";
import type { ShieldedStatus, TipAddresses, TipKindName } from "../api/generated/types";
import { shortId } from "../contacts/model";
import { t } from "../i18n";

export interface TipRecipient {
  walletId: string;
  identity: string;
  username: string | null;
  kind: TipKindName;
  address: string;
}

export class TipChanged extends Error {}
/** An earlier payment that may still go through holds this one (`earlierPayment`). */
export class TipPending extends Error {
  /** `used`: no earlier payment can go through any more, and nothing shows that one arrived. */
  constructor(readonly used = false) {
    super();
  }
}

/** Who a payment to a username pays, as its review says it: the verified username. */
export const tipName = (tip: Pick<TipRecipient, "identity" | "username">): string => (tip.username ? `@${tip.username}` : shortId(tip.identity));

export async function verifyTip(api: Partial<Pick<Backend, "dashpayTipAddresses">>, walletId: string, tip: TipRecipient, address: string) {
  if (!api.dashpayTipAddresses || tip.walletId !== walletId || address !== tip.address) throw new TipChanged();
  const fresh = await api.dashpayTipAddresses(walletId, tip.identity, tip.username).catch(() => null);
  if (fresh?.[tip.kind] !== address) throw new TipChanged();
}

type Earlier = Pick<ShieldedStatus, "held" | "unresolvedSpends" | "unrecordedSpends" | "pendingShields">;
/** A Dash wallet payment to `address`, or to one that cannot be read, is still open. */
export const openPaymentTo = (s: Pick<ShieldedStatus, "pendingShields">, address: string): boolean => s.pendingShields.some((p) => p.recipient === address || !!p.recipientUnavailable);
/** An earlier payment may still go through, so a payment to `address` now could pay it twice: a
 * Shielded spend held, unresolved or of lost record, or an open Dash wallet payment to it. */
export const earlierPayment = (s: Earlier, address: string): boolean =>
  BigInt(s.held) !== 0n || s.unresolvedSpends.length > 0 || s.unrecordedSpends.length > 0 || openPaymentTo(s, address);

/** Whether each earlier payment that holds one to `address` had its Dash used on Platform: none can
 * go through any more, but it may have arrived, and only the recipient can say. */
export const earlierUsed = (s: Earlier, address: string): boolean =>
  openPaymentTo(s, address) && s.pendingShields.every((p) => !!p.used || (p.recipient !== address && !p.recipientUnavailable))
  && BigInt(s.held) === 0n && s.unresolvedSpends.length === 0 && s.unrecordedSpends.length === 0;

/** Why a payment to a username's Shielded address waits. */
export const earlierText = (used: boolean): string => t(used ? "dashpay.tips.paymentUnconfirmed" : "dashpay.tips.spendPending");

/** A payment to a username's Shielded address, checked as it is authorized: the Shielded status read
 * now shows no earlier payment that may still go through. `earlier`: what holds it (the Shielded
 * balance's own spends are the engine's to refuse; an open Dash wallet payment is checked here). */
export async function verifyNoEarlier(api: Partial<Pick<Backend, "shieldedStatus">>, walletId: string, address: string, earlier: (s: ShieldedStatus, address: string) => boolean = earlierPayment) {
  const status = await api.shieldedStatus?.(walletId).catch(() => null);
  if (!status?.active) throw new TipChanged();
  if (earlier(status, address)) throw new TipPending(earlierUsed(status, address));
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
 * could decide is unread, `null` when nothing is published. With a balance `picked` already it is never an
 * address that one can't pay in one payment, if they publish another it can: the form would have no Review. */
export function startKind(p: Published, funds: Record<TipKindName, number | undefined>, picked: Source | null = null): TipKindName | null | undefined {
  const kinds = publishedKinds(p);
  const kind = kinds.find((k) => funds[k] === undefined || funds[k]! > 0) ?? kinds[0] ?? null;
  if (kind && funds[kind] === undefined) {
    if (!picked) return undefined;
    // Unread, but the balance picked may leave the same address whether that one holds funds or not.
    const [held, empty] = [1, 0].map((duffs) => startKind(p, { ...funds, [kind]: duffs }, picked));
    return held === empty ? held : undefined;
  }
  if (!kind || !picked || PAYS[picked] === kind || (picked === "core" && kind === "shielded")) return kind;
  return kindFrom(picked, p) ?? kind;
}
