// Every place in the app that asks for the wallet's PIN, passphrase or the phone's lock, by file, with how
// often it does (src/components/credentialPlaces.test.ts counts them). While the phone has lost the open wallet's
// key and a new PIN is due (docs/design/MOBILE-UNLOCK.md), each leads to that new PIN:
// new-pin-places.spec.ts walks through all of them on both kinds of wallet, by these names.

/** `walk`: the places the walk opens. `not`: why the state cannot be met there. */
type Places = { uses: number } & ({ walk: readonly string[] } | { not: string });

export const CREDENTIAL_PLACES = {
  "screens/RecoveryPhrase.tsx": { uses: 1, walk: ["phraseFromBackups", "phraseFromSecurity"] },
  "screens/settings/Wallets.tsx": { uses: 1, walk: ["removeWallet"] },
  "screens/settings/Backups.tsx": { uses: 1, walk: ["exportForCore"] },
  "screens/settings/Security.tsx": {
    uses: 7,
    walk: ["securityButton", "biometricUnlock", "confirmEveryPayment", "spendingLimit", "wipe", "addPassphraseOpen"],
  },
  "screens/settings/PinSheets.tsx": { uses: 5, walk: ["changePinOpen", "usePassphraseOpen", "deviceToPinOpen"] },
  "screens/masternodes/KeysSheet.tsx": { uses: 1, walk: ["masternodeKey"] },
  "screens/masternodes/credential.tsx": { uses: 7, walk: ["proposalVote", "usernameVote", "masternodeChange"] },
  "screens/pay/ConfirmSheet.tsx": { uses: 4, walk: ["payment", "paymentOpen"] },
  "screens/tools/common.tsx": { uses: 1, walk: ["transfer", "transferOpen", "profile", "appConnect", "appSign", "tips", "username"] },
  "screens/LockScreen.tsx": { uses: 7, not: "it opens a locked or mixing-only wallet, and a new PIN is due only while the wallet is fully open" },
  "screens/Onboarding.tsx": { uses: 1, not: "it opens a locked wallet before another is added" },
  "onboarding/onboarding.ts": { uses: 2, not: "it sets the first credential" },
  "onboarding/forgot.ts": { uses: 2, not: "the recovery phrase sets the credential" },
  "components/passphrase.tsx": { uses: 6, not: "the prompts themselves" },
} as const satisfies Record<string, Places>;

type Walked<P> = P extends { walk: readonly (infer W)[] } ? W : never;
export type CredentialPlace = Walked<(typeof CREDENTIAL_PLACES)[keyof typeof CREDENTIAL_PLACES]>;
