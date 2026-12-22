// The payment addresses an own profile publishes that are not this wallet's: reading them, putting the
// wallet's own back in one update, and remembering the ones the user chose to keep.

import type { Backend } from "../api/backend";
import type { IdentitySummary, TipAddresses, TipChange, TipKindName } from "../api/generated/types";
import { t } from "../i18n";
import { namedElsewhere, type GrantModel } from "../tools/grant";

const KINDS: readonly TipKindName[] = ["core", "platform", "shielded"];

export interface UnownedAddresses {
  identity: string;
  username: string | null;
  addresses: TipAddresses;
}

type ReadApi = Pick<Backend, "dashpayUnownedTipAddresses">;
type WriteApi = Pick<Backend, "dashpayPreviewTipAddress" | "grantRequest" | "dashpayReplaceTipAddresses">;

export const unownedKinds = (a: TipAddresses): TipKindName[] => KINDS.filter((kind) => a[kind] !== null);

/** The ones of the wallet's `identities` whose profile publishes an address that isn't the wallet's. */
export async function readUnowned(b: ReadApi, walletId: string, identities: Pick<IdentitySummary, "identity" | "mainName">[]): Promise<UnownedAddresses[]> {
  const found: UnownedAddresses[] = [];
  for (const { identity, mainName } of identities) {
    const addresses = await b.dashpayUnownedTipAddresses(walletId, identity);
    if (unownedKinds(addresses).length > 0) found.push({ identity, username: mainName, addresses });
  }
  return found;
}

/** What a notice stands for: another address later is another notice. */
export const unownedKey = (u: UnownedAddresses): string => [u.identity, ...unownedKinds(u.addresses).map((kind) => u.addresses[kind])].join(":");

const KEPT_KEY = "dashpay.addresses.kept";
const keptHere = new Set<string>();
const storageKey = (walletId: string, key: string) => `${KEPT_KEY}:${walletId}:${key}`;

export function isKept(walletId: string, key: string): boolean {
  const name = storageKey(walletId, key);
  if (keptHere.has(name)) return true;
  try {
    return localStorage.getItem(name) === "1";
  } catch {
    return false;
  }
}

export function keep(walletId: string, key: string): void {
  const name = storageKey(walletId, key);
  keptHere.add(name);
  try {
    localStorage.setItem(name, "1");
  } catch {
    // This window still remembers it.
  }
}

/** Publishes the wallet's own address in place of each one in `found`, in one profile update; `false`
 * when the PIN or passphrase was not given. */
export async function putOwnBack(b: WriteApi, grants: GrantModel, walletId: string, found: UnownedAddresses): Promise<boolean> {
  const { identity, addresses } = found;
  const changes: TipChange[] = [];
  for (const kind of unownedKinds(addresses)) {
    changes.push({ revision: addresses.revision, kind, address: await b.dashpayPreviewTipAddress(walletId, identity, kind) });
  }
  const ask = await b.grantRequest(walletId, identity, { kind: "updateProfile" });
  const named = namedElsewhere({ head: t("components.pinStep.ownAddress"), tail: found.username ? `@${found.username}` : "" });
  const done = await grants.withGrant(
    { kind: "platformOp", ...ask },
    walletId,
    async (g) => {
      await b.dashpayReplaceTipAddresses(walletId, identity, changes, g.id);
      grants.revoke(g);
    },
    undefined,
    undefined,
    named,
  );
  return done !== null;
}
