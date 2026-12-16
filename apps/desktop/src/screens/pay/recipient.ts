import type { Backend } from "../../api/backend";
import type { AddressBookEntry, ContactList, PaymentRequestLink, PaymentUri, UserHit } from "../../api/generated/types";
import { linkProblem } from "../../app/shellBridge";
import { detectExternalCrypto, type ExternalCryptoMatch } from "../../dex/address";
import { t } from "../../i18n";
import type { ContactsOwner } from "../../contacts/model";
import { pickerGroups, pickerHits, type PickerGroup, type PickerRow } from "./contact";
import { addressProblem } from "./model";

export type RecipientApi = Pick<Backend, "classifyAddress" | "routeLink" | "dashpayVerifyScanned">;

export type RecipientInput = {
  kind: "empty" | "name" | "address" | "paymentLink" | "userLink" | "externalLink" | "invalidLink";
  text: string;
};

export type AddressRecipient = PaymentUri & {
  kind: "address";
  route: "core" | "platform" | "shielded";
  username: string | null;
};

export type ExternalCryptoRecipient = {
  kind: "externalCrypto";
  match: ExternalCryptoMatch;
};

export type FoundHit = Omit<UserHit, "avatarUrl" | "username"> & { username: string | null };

export type RecipientSuggestion = { kind: "contact"; payee: PickerRow; group: PickerGroup["id"] } | { kind: "user"; hit: FoundHit };
/** A payment request link (BIP70): offered to open, fetched only once the user does. */
export type RequestRecipient = { kind: "paymentRequest"; request: PaymentRequestLink };

export type ResolvedInput = AddressRecipient | ExternalCryptoRecipient | RequestRecipient | { kind: "user"; hit: FoundHit } | { kind: "invalid"; error: string };

export function parseRecipientInput(value: string): RecipientInput {
  const text = value.trim();
  if (!text) return { kind: "empty", text };
  if (/^dashpay:\/\/user\?/i.test(text)) return { kind: "userLink", text };
  if (/^(?:dash:|pay:|dashwallet:\/\/pay=)/i.test(text)) return { kind: "paymentLink", text };
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    return detectExternalCrypto(text) ? { kind: "externalLink", text } : { kind: "invalidLink", text };
  }

  // Long address-like strings go through the engine's address classifier, including a bad
  // checksum or prefix. Short usernames and names (with spaces) go to Contacts first.
  if (/^[a-z0-9]{25,}$/i.test(text)) return { kind: "address", text };
  // External crypto formats with punctuation (e.g. `alice.near`, TON `EQ…_…`).
  if (detectExternalCrypto(text)) return { kind: "externalLink", text };
  return { kind: "name", text };
}

/** Whether `raw` looks like a partial Dash address being typed (Bech32m `dash1`/`tdash1`/`evo1`/`tevo1`
 * or Base58 Core `X`/`7`/`y`/`8`/`9` prefix with mixed-case or length+digits), so mid-typing an
 * address is not leaked to remote Platform username search while keeping ordinary names intact (#1198). */
export function looksLikeAddressPrefix(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.startsWith("@")) return false;
  if (/^(?:t?dash1|t?evo1)[0-9a-z]*$/i.test(s)) return true;
  if (/^[Xy789][1-9A-HJ-NP-Za-km-z]{5,}$/.test(s)) {
    const tail = s.slice(1);
    if (/[A-Z]/.test(tail) && /[a-z0-9]/.test(tail)) return true;
    if (/[0-9]/.test(tail) && /[A-Za-z]/.test(tail) && s.length >= 10) return true;
  }
  return false;
}

/** Confirms a stored contact selection still belongs to the wallet's current main DashPay identity (#1198). */
export function matchedContactSelection<T extends { identity: string }>(selection: T | null, owner: ContactsOwner): T | null {
  return selection && owner.kind === "identity" && owner.identity === selection.identity ? selection : null;
}

export const directRecipient = ({ kind }: RecipientInput) => kind !== "empty" && kind !== "name";

// A DashPay identity ID has a bare Solana key's shape, so only a wallet known to have no identity reads one as Solana.
export const bareSolanaAllowed = (owner: ContactsOwner) => owner.kind === "join";

export async function resolveRecipient(api: RecipientApi, walletId: string, network: string, input: RecipientInput, bareSolana = false): Promise<ResolvedInput> {
  const { text, kind } = input;
  const invalid = (error = t("pay.error.invalidAddress")): ResolvedInput => ({ kind: "invalid", error });
  if (kind === "invalidLink" || kind === "empty" || kind === "name") return invalid();
  if (kind === "externalLink") {
    const match = detectExternalCrypto(text);
    return match ? { kind: "externalCrypto", match } : invalid();
  }
  if (kind === "userLink") {
    const hit = await api.dashpayVerifyScanned(walletId, text);
    return { kind: "user", hit };
  }
  let uri: PaymentUri = { address: text, amount: null, label: null, message: null, memo: null };
  let username: string | null = null;
  if (kind === "paymentLink") {
    const link = await api.routeLink(network, text);
    if (link.kind === "paymentRequest") return { kind: "paymentRequest", request: link.request };
    if (link.kind !== "pay") return invalid(linkProblem(link) ?? undefined);
    ({ uri, username } = link);
  }
  const classified = await api.classifyAddress(network, uri.address);
  if (classified.kind === "invalid") {
    if (kind === "address") {
      const match = detectExternalCrypto(uri.address);
      if (match && (bareSolana || match.chain !== "SOL")) return { kind: "externalCrypto", match };
    }
    return invalid(addressProblem(classified) ?? undefined);
  }
  return { kind: "address", ...uri, route: classified.kind, username };
}

export function recipientSuggestions(list: ContactList, hits: UserHit[] | undefined): RecipientSuggestion[] {
  return [
    ...pickerGroups(list).flatMap((group) => group.rows.map((payee) => ({ kind: "contact" as const, payee, group: group.id }))),
    ...pickerHits(hits, list).shown.map((hit) => ({ kind: "user" as const, hit })),
  ];
}

/** The sending address-book entries whose label holds `name` (case ignored), those starting with it
 * first, at most three: a name typed into Pay to that is a saved address's label. */
export function savedMatches(entries: readonly AddressBookEntry[], name: string): AddressBookEntry[] {
  const typed = name.trim().toLocaleLowerCase();
  if (!typed) return [];
  const hits = entries.filter((e) => e.purpose === "send" && e.label.toLocaleLowerCase().includes(typed));
  const starts = (e: AddressBookEntry) => (e.label.toLocaleLowerCase().startsWith(typed) ? 0 : 1);
  return hits.sort((a, b) => starts(a) - starts(b)).slice(0, 3);
}

export type RecipientEntry = { text: string; address: AddressRecipient | null; revision: number };

export function editRecipient(entry: RecipientEntry, text: string): RecipientEntry {
  return { text, address: null, revision: entry.revision + 1 };
}
