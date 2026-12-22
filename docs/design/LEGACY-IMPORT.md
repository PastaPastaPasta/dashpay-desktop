# Taking over the official phone wallets (legacy import)

Status: design, for review. No code yet. When our phone app starts as an update of the official iOS or Android
wallet, it finds the old wallet, checks the old PIN, imports every wallet and brings over what a recovery phrase cannot
restore. The app id change is another lane's; until then nothing here can find anything, so nothing here runs.

Official sources read: Android `dash-wallet` tags v10.0.1 to v12.1.1 with dashj 20.0.0 and 24.0.0; iOS `dashwallet-ios`
v9.1.6 with the SDK it pins. Facts marked **open** still need a run on real old data (§11).

## 1. Rules

1. **Never offer Create over an old wallet.** Present or unreadable both block it, in Rust as well as on screen.
2. **The old data is read only.** The one thing we write is the old wrong-PIN counter, exactly as the old app writes it.
   Nothing old is deleted except by an explicit Wipe or Remove. So the owner can always roll back to the old app.
3. **No wallet without the old PIN**, the matching phrase, or (when the old app had no PIN) the phone's own lock.
   The old PIN never protected the phrase cryptographically: the check is ours to make.
4. **An imported phrase is never recorded as verified.** Ten wrong PINs then wait and never destroy the key.
5. **Done means proved** (§5), not "the call returned".
6. **No secret goes through the web view, a log or JSON.** The journal holds ids, counts and states only.

## 2. Detection

Runs in Rust before the first screen, only when this network has no vault of ours and the journal (§4) is not `done` or
`declined`. It reads names and attributes, never values.

| Answer | Android (under the app's data directory) | iOS (keychain, attributes only) |
|---|---|---|
| present | `files/wallet-protobuf` or `files/key-backup-protobuf` exists (testnet flavour: suffix `-testnet`) | an item `wallet.mnemonic.<64 hex>` in service `org.dashfoundation.wallet`, or a `WALLET_MNEMONIC_KEY_<id>` in `org.dashfoundation.dash` that a chain list names |
| absent | neither file, no set-aside copy (`wallet-protobuf.<reason>.<time>`), no wallet password entry; each **confirmed** absent (`NoSuchFile`), not merely "can't tell" | both services answer `errSecItemNotFound`, or only orphaned phrases exist |
| unreadable | any lookup fails otherwise; only a set-aside copy or a password entry is left; `wallet-wipe.pending` exists but does not match its token | any other keychain status (`-25308` on a locked phone); phrases whose chain list cannot be read or decoded; phrases with no chain list at all |

Special cases, each learned by the official teams:

- **Reset in the old app.** iOS: DashSync's Reset left the phrase and only took its id off the chain list. Such an
  orphan is never offered and never deleted by the import. Android: `wallet-wipe.pending` with the matching token in
  `no_backup/wallet-wipe.install-token` is a reset that was cut short; the wallet is not offered.
- **A list that can't be read is never an empty list.** A wallet that a readable list names is still imported.
- **One phrase, up to three iOS items** (mainnet id, testnet id, DashSync id): grouped by phrase. The new layout wins.
- **iOS reinstall:** the items outlive the app; files and settings are gone. Same path, fewer extras.
- **Per network.** Our vaults are per network. The first run opens mainnet if it has an old wallet, else testnet. The
  other network's old wallets are offered, by the same screens, when the user first switches to it.

Unreadable is a screen with Try again (§8), and is tried again when the app returns to the front.

## 3. What is read, by version

**Android.** 10.x to 12.1.1, all five shapes:

| Data | Shape |
|---|---|
| Wallet password (a random UUID) and PIN, 10.0 to 11.5 | prefs `security`: `wallet_password_key`, `ui_pin_key`; AES-256-GCM, Keystore key of the same name, one shared IV in `encryption_iv` |
| the same, 11.6 and later | `primary_<name>` = base64 of `[u32 BE IV length][IV][ciphertext ‖ tag]`. A user who never opened 11.6+ still has the shape above |
| spare copies, 11.3 and later | DataStore `security_backup` (`*_backup`) and `files/security_backup/<name>_backup.dat`, `_backup2.dat`; old shape |
| password under the PIN, 11.6 and later | `fallback_pin_wallet_password_key`: PBKDF2-SHA256, 100,000 rounds, salt `dash_wallet_pin_wallet_password_key` |
| 12.x only, last resort | DataStore `org.dashfoundation.wallet.secrets`, `mnemonic.<wallet id>`; needs the phone unlocked |

Tried in that order; the first that authenticates wins. We never call the old code's "get key", which *creates* a missing
key and hides the loss.

`wallet-protobuf` is bitcoinj's file. Rust streams it: it reads only keys (field 3), scrypt parameters (6) and encryption
type (5), and seeks past transactions (4), so a 62 MB file costs no memory and a file over 2 GB, which dashj can't open,
still works. Keys by type: 1 plain and 2 encrypted **loose keys**, 3 the phrase with its seed, 4 derived keys (skipped).

- The key from the password: scrypt over the password as **two bytes per character, high byte first**; N, r, p and salt from
  the file; 32 bytes. Then AES-256-CBC with PKCS#7. The code is the same in dashj 20.0.0 and 24.0.0.
- **The main file comes first, the key backup second.** The backup can belong to an *earlier* wallet: while
  `files/backup-replacement.pending` exists (12.0.2 and later) it is not used at all, and versions before that had the same
  fault without the marker. So a backup used alone is confirmed by its own phrase and seed, never mixed with the main file.
- 24-word phrases (12.x can create them) and English only.
- Wallets from before 7.0 (2020) that were never opened since: unencrypted (treated as "no PIN"), or encrypted with a
  spending password the user chose. The same decryptor takes that password, typed once.

**iOS.**

| Layout | Read |
|---|---|
| 9.x | `wallet.mnemonic.<id>`, `wallet.metadata.<id>` (name, birth height) |
| 8.x and older DashSync | `WALLET_MNEMONIC_KEY_<id>`, `CHAIN_WALLETS_KEY_b67a40f` (mainnet) and `_2cbcf83` (testnet), decoded in Swift with only `NSArray` and `NSString` allowed; `WALLET_CREATION_TIME_KEY_<id>` (8 bytes, seconds since 2001) |
| both | `pin`, `pinfailcount`, `pinfailheight` (integers: 8 bytes, little endian) |
| before DashSync (2.x, 2019) | not read by the official 9.x either. If found: "unreadable", and the phrase opens it |

Phrases may be in any of our ten languages.

## 4. States

The journal is `<data root>/<network>/legacy-import.json`: written to a new file, synced, renamed. It holds a version, the
source layout, the expected wallet ids, a state per wallet, a state and count per kind of extra. A journal that can't be read
is "unreadable", never "no journal".

```
detect ── absent ───────────────────────────────► first run, as today
   │ unreadable ► HOLD ─ Try again ─► detect
   ▼ present         └─ phrase ─┐        (from HOLD or PIN) Set up a new wallet ► declined
  PIN ── right ─► READ ◄────────┘
                   │ every phrase in memory, checked, ids computed. Nothing written yet
                   ▼
  journal: vault ► create the PIN vault ► journal: wallets ► import each ► PROVE each
                                                                             │
          first screen: Home ◄── journal: extras ◄───────────────────────────┘
                                     └─► each extra, retried at every start ► journal: done
```

| Killed | At the next start |
|---|---|
| before the journal | nothing happened; the PIN is asked again |
| journal `vault`, no vault | the same; a PIN slot left pending is settled by the existing rules (`device_unlock.rs`) |
| vault made, wallets missing | the lock screen takes the PIN; the import goes on after it. **The empty wallet list must not open Welcome**: the journal is checked before that gate |
| some wallets imported | `WalletAlreadyExists` counts as imported, then is proved like the rest |
| in the extras | the wallet is usable; each extra has a fixed key, so a second run writes the same row or none |
| in a Wipe | journal `wiping` is written first: nothing is offered again, and the deletion is finished |

`declined` keeps everything; Settings ▸ Security shows "Old wallet" to come back to it.

A guard in Rust (`refuse_over_old_wallet`) stands in front of `create_vault*`, `create_wallet`, `import_wallet` and backup
restore: without a journal that says `done` or `declined`, a present or unreadable old wallet refuses them with
`app.old_wallet_present`. A renderer fault can't reach Create.

## 5. Import and proof

For each phrase, in this order:

1. **Phrase.** Valid checksum in one language. Android: the seed made from it must equal the seed stored beside it. If not,
   it was made with something we don't know: refuse that wallet and hold, never import a wrong one.
2. **Id.** `wallet_id_for_seed(seed, network)`. For a 9.x item it must equal the 64 hex digits in the item's own name.
3. **Fact first.** The backup fact is written *before* the wallet, and a failed write stops the import. Today's command writes
   it after, as `Verified`, and only logs a failure. Worse, a wallet with no fact reads as verified if `mark_migrated` failed too.
4. **Import.** `NetworkSession::import_wallet(phrase, "", options)`: stores the seed, reads it back, registers, undoes a
   failure. Not today's Tauri command, which takes the phrase from JavaScript and calls `phrase_backup::imported`.
   - `lookahead: Some(1000)`; with BIP32 widened too, by the restore-lookahead lane.
   - `birth_height`: always `Some`. The lowest known of the 9.x metadata, and the creation time turned into a checkpoint at
     least a week earlier (`birthHeight.ts`, moved to Rust). Nothing known: mainnet 200,000, testnet 0. `None` would mean
     "today" and show a zero balance.
   - `name`: from the 9.x metadata.
5. **Proved** when the vault returns the seed, the engine lists the wallet, and its id is the expected one.

The journal moves to `extras` only when **every** expected wallet is proved. One failure among several: the good ones open, and a
notice names the count that did not, with Try again.

The backup fact gets a third value, `Unchecked`: the old app says the phrase was written down (Android
`remind_backup_seed` = false; iOS `walletNeedsBackup` = false), so Home does not nag. For the ten-PIN rule `Unchecked` is the
same as `Pending`: only `Verified` lets the last PIN destroy anything. An older build that meets the new word reads the whole file
as unreadable, which also destroys nothing.

## 6. The PIN

The old rules, unchanged, and the old counters, so a rollback or a reinstall gives no fresh tries:

| | Android | iOS |
|---|---|---|
| Counted | each *different* wrong PIN (`failed_pins`, prefs `pin_retry_controller_prefs`) | every wrong PIN (`pinfailcount`) |
| Wait after the 3rd | 6^(n−3) minutes from `fail_height`, on `secure_time` + clock | 6^(n−3) minutes from `pinfailheight`, on `SECURE_TIME`, which never goes back |
| 8 | never a PIN again; the phrase only | the same |

- Compare in constant time in Rust. A wrong PIN is stored, synced, **before** the answer goes to the screen.
- Keystore dead (HONOR and others): the PIN is checked by opening `fallback_pin_…` with it. A failed tag counts as wrong.
- Right: counters cleared as the old app does, and the same PIN seals the new vault. Security offers six digits later, once,
  with no reminder. A PIN that is not 4 or 6 digits long: "Choose a new PIN" after the right one.
- **Forgot PIN:** the phrase must be the one of a wallet that is there (any one of them, as in the official iOS app). It then
  imports all of them and asks for a new PIN. A phrase of another wallet is refused.
- **No PIN stored:** the phone's lock is asked (Face ID, fingerprint or passcode). A phone without one: straight to Set PIN, as
  the official app does.
- Face ID or fingerprint is offered after the PIN, never instead of it.

Agreed with the PIN lane (branch `feat/pin-lengths`, not pushed when this was written). What this lane calls, with the caller
holding `state.device.changes()`:

```rust
/// The body of `create_vault_with_pin`, for a caller in Rust. The seal keeps the PIN's length.
pub(crate) async fn create_pin_vault(state: &AppState, session: &Arc<NetworkSession>,
    pin: Zeroizing<String>) -> Result<LockStatus, AppError>;   // 4 or 6 ASCII digits, else app.pin_rejected
```

## 7. From Kotlin and Swift to Rust

A new plugin class beside the secure store, `dw-legacy`, native side read-only but for two named calls:

| Call | Returns |
|---|---|
| `inspect()` | JSON without secrets: which items exist, status codes, wait and count, PIN length |
| `read(request, item)` | `ok` or a status; bytes by FFI. `item` is one of a fixed list, plus an id for a keychain account; never a free path or name |
| `pin_failed(request)`, `pin_passed()` | the old counters, as §6 |
| `forget(items)` | Wipe and Remove only (§9) |

- Bytes go by `dw_legacy_deliver(request, ptr, len)` (Swift) and `LegacyNative.deliver(request, byte[])` (JNI), the way the
  secure store's `deliver` works: Rust opens a request, one delivery, each side zeroes its copy. This channel has its own cap,
  64 KiB per item: a 24-word phrase reaches 215 bytes and a chain list more. The secure store's 128 bytes stay as they are.
- Large files never cross. Rust opens `wallet-protobuf`, the databases and the DataStore files itself; same app, same user.
- SQLite: the database and its `-wal` are copied to an owner-only directory outside backups, opened there, and deleted
  after. Opening in place would write a `-shm` file or miss the newest rows.
- No renderer permission covers the plugin. The renderer has three commands: `legacy_status`, `legacy_import(credential)` with
  a PIN, a phrase or the phone's lock, and `legacy_kept` for §8's list. Progress comes as events.
- Parsing is a new crate, `dw-legacy`: no Tauri, no engine, tested on the desktop against recorded files. scrypt runs on the
  blocking pool.

## 8. Extras, and what the user sees

Carried in version one. A row that fails is counted and retried; it never stops the others.

| What | From | To |
|---|---|---|
| Gift cards | Android Room `gift_cards`; iOS `Documents/store.db` | Gift cards, as a new neutral **imported card** row (`giftcards.imported.<txid>.<index>`): shop, value, number, PIN, barcode, link, note. Read-only, "Used" as for others |
| Loose private keys | Android wallet file, types 1 and 2 | kept, sealed to the wallet, shown in **From your old wallet**; "Move to wallet" once the private key sweep lane lands |
| Invitation received, not used | iOS `invitation.pending.<scope>`; Android DataStore `dashpay` `invitation_link` | the invitation inbox. It drops links after 30 days, so imported ones are also in the kept list |
| Invitations sent, not used (shielded ones are the only copy of the money) | Android `invitation_table` with a link and `acceptedAt` = 0 | kept list, with Copy |
| Masternode keys | iOS `masternode.<net>.<proTx>.<role>`; Android `imported_masternode_keys` (voting) | My masternodes: `attach_key` for owner, voting, payout |
| Payment that may have been sent (BIP70) | Android DataStore `pending_direct_payments` | kept list, "May already be paid"; goes when the transaction is in the wallet |
| Swaps not finished | `swap_orders` (Android from Room 21, 11.9.x; iOS from 9.0) | kept list: order, deposit address, memo, destination, Copy |
| Username being registered | Android DataStore `platform-identity`; iOS drafts | kept list, "In progress", opens Join DashPay, where the paid lock is found on chain (**open**) |
| Notes, tax categories | Android `transaction_metadata`; iOS `tx_userinfo` | `import_tx_notes`, `set_tx_tax_category`, only where ours is empty |
| Address book | Android `address_book` | address book |
| Currency | settings | settings |

Traps found, each to be a test:

- Tax categories are **names** on Android (`TransferIn`) and **numbers** on iOS (1 income, 2 transfer in, 3 transfer out, 4 expense;
  0 unknown and 5 internal are not carried).
- The transaction id's bytes are in display order on Android and in wire order on iOS.
- `gift_cards` has no `index` before Room 18 (11.8.0) and no `redeemUrlChallenge` before 19; `txId` alone is its key then, and on
  every iOS version. Columns are looked up, not assumed.
- `import_tx_notes` refuses the whole batch for one bad row: rows go one by one, notes over 10,000 characters are cut.
- The old tables don't say which wallet a transaction is in: with several wallets, notes go to each. Gift cards and kept rows
  go to the first (active) wallet once.

**Not carried**, one line at the foot of the list: "Sign in again to Coinbase, Uphold and gift card shops." Also left without a
word, as nothing can be done with them: prices at the time of old payments, tax categories set on an address, vote
history, connected apps, spending limits.
An operator key is out of our scope: the list says "1 operator key" with Copy, read from the old item when asked, not stored.

**Screens.** The onboarding frame, PIN pad and countdown we have; no new layout.

| Screen | Words |
|---|---|
| PIN | **Your wallet is here** · Enter your PIN · *Forgot PIN?* |
| Wrong, waiting | as on the lock screen: "Wrong PIN"; "2 tries, then you need your phrase"; the countdown |
| 8 wrong | **Enter your recovery phrase** · The PIN can't be used any more |
| Working | **Opening your wallet…** |
| All well, one wallet | none: the Face ID offer, then Home |
| Several | Home, with "3 wallets" in the wallet switcher |
| Some failed | notice on Home: "1 wallet couldn't be moved" · Try again |
| Unreadable | **Your wallet is on this phone** · It can't be opened right now · **Try again** · *Use recovery phrase* · *Get help* |
| Wrong phrase | This phrase is for another wallet |
| Start new (small, on PIN and Unreadable) | *Set up a new wallet* → **Leave the old wallet?** · It stays on this phone, and you can come back to it in Settings · Leave it / Cancel |
| Kept list | notice on Home: "From your old wallet · 3 items"; then a row in Tools while it has rows |

While the first scan runs, Home shows the old app's last total as "Last known balance" where the old app stored it
(Android `wallet_ui` `last_total_balance`; iOS **open**).

## 9. Wipe, Remove and rollback

- **Wipe** takes the old wallet too, or the next start brings it back. Order: journal `wiping`; the old secrets; then ours. If an old
  secret can't be deleted, Wipe stops with "Couldn't wipe. Try again." and our wallet is still there.
- Deleted: every old phrase item of the wiped wallets, by phrase, under any id; and with the last vault everything old: PIN items,
  masternode and invitation items, identity keys, orphans, wallet files and set-aside copies, `security` entries, Keystore keys, spare
  copies, SDK secrets, `store.db`, the Room and address book databases. Never a whole keychain service in one call: a list, read back empty.
- **Remove wallet** deletes that phrase's old items only.
- **Old secrets stay** otherwise in this version, readable by the app without our PIN, as they are today. A later release deletes them.
- **Rollback** is an official build with a higher version. It finds its files, keys and PIN as they were. It will not know payments'
  notes, cards or names made in ours; the money it finds by scanning.
- After a reinstall on iOS the old items are found again, with the **old** PIN, even if ours was changed.

## 10. When things go wrong

| What happens | The user sees | Money at risk? |
|---|---|---|
| Phone locked, or keychain error | Your wallet is on this phone · Try again | No. Create can't be reached |
| Keystore key gone, 11.6 or later | nothing: the PIN opens the spare copy | No |
| Keystore key gone, before 11.6 | the unreadable screen; the phrase opens it | **Yes, if the phrase was never written down**: gone in the old app too |
| Main file damaged | nothing: the key backup is used. No backup: unreadable screen, phrase | Only without a phrase |
| Backup belongs to an earlier wallet | the main file is used; marker present: the backup is ignored | No |
| Phrase and stored seed differ | 1 wallet couldn't be moved · Try again | No: not imported, old data intact |
| Id differs from the item's name | the same | No |
| Wrong PIN 8 times | the phrase is asked | Only without a phrase, as today |
| Forgot PIN and no phrase | PIN screen; Get help | Unreachable, as today; nothing deleted |
| Killed at any step | goes on, or asks the PIN again | No |
| Disk full in the import | 1 wallet couldn't be moved · Try again | No |
| Ten wrong PINs in our app after it | waits | No: never `Verified` |
| Birth date wrong or missing | a longer scan | No |
| More than 1000 unused addresses in a row | balance too low | Not lost; rescan. Same as the official app |
| Loose keys, sweep not built | the keys in From your old wallet | No, but not in the balance |
| A gift card row unreadable | "1 gift card couldn't be moved"; retried each start | The card's value, until fixed; old file intact |
| BIP70 payment, delivery unknown | May already be paid | **Paying twice**, if ignored |
| Swap in flight | the kept row | Only a refund claim, and its data is there |
| Shielded invitation never shared | the kept row with its link | No |
| User picks "Set up a new wallet" | the old one in Settings ▸ Security | No |
| Reset cut short in the old app | first run | No: the user asked for it |
| Wipe can't delete an old item | Couldn't wipe. Try again | No |
| Deleted and reinstalled, Android | first run: the system deletes everything | **Yes without a phrase**, as today |

## 11. What is settled, what is open

| Fact | State |
|---|---|
| Wallet id is the same in the official key-wallet (`546138ac`) and ours (`ee262c06`) | **Settled.** The id function, domain tag and phrase code are identical in both. The id recomputed outside either library from the phrase of a real 9.1.5 simulator wallet equals the one that app stored, on mainnet and testnet |
| Password to scrypt encoding | **Settled in source** (dashj 20.0.0, 24.0.0). **Open:** a real file |
| Old shapes per version, Room columns, chain list rules, PIN rules | settled in source at each tag |
| Our build, same id and key, reads the old Keystore keys and files after an update | **open** (emulator) |
| The same for the iOS keychain | **open** on the simulator; a signed build on a real iPhone settles it, needs the owner's account |
| Wallet file fields of a 10.x wallet carried through 11.x to 12.1.1 | **open** (emulator) |
| Paid but unfinished registration can be finished in ours | **open** (one testnet run) |
| iOS last known balance; iOS `CHAIN_WALLETS_KEY_*` from 7.x | **open** |

The emulator run for these was stopped at its first PIN screen to free the machine for a release build. No result from it is used here.

## 12. Test plan

**Unit** (`dw-legacy`, desktop): recorded files from throwaway testnet wallets, one per shape; wrong password, cut file, 24 words, loose
keys, no phrase, watch-only, transactions of 100 MB skipped with bounded memory; the PIN table of §6 with a moved clock.

**Import** (dw-app, fake native side): every row of §4 by stopping after each write; every refusal of §10; each rule of §1 with a test
that fails without it, above all: never `Verified`, never `None` as birth height, Create refused while unreadable, wrong-PIN count
stored before the answer, no secret in a log or the journal, Wipe leaves nothing that detection finds.

**Android, real old data.** Headless emulator, Android 15 (10 and 12 before release). Official release APKs re-signed with a throwaway
key. Our build: same id, same key, higher version code, by overriding the id on the command line; the checked-in id does not change.

| Case | Path |
|---|---|
| A | testnet 10.0.1 → ours |
| B | 10.0.1 → 10.3.2 → 11.5.0 → 11.9.3 → 12.1.1 → ours, looked at after each step |
| C | testnet 11.9.3 → ours (never opened 12) |
| D | mainnet 12.1.1, new wallet without funds → ours |
| E | C with loose keys, restored from a key file; with a note, a category, an address label; gift card, swap and invitation rows written into the database by hand |
| F | wrong PIN 1, 3 and 8 times in the old app, then ours; and the other way, then the old app again (rollback) |
| G | Keystore entry deleted; main file cut; backup of another wallet; kill at each step |

Passes when the wallet id, the first receive address and (testnet, funded) the balance equal the old app's, and a hash of every old file but
the counter is unchanged.

**iOS.** A headless clone of the simulator that has the official build; the original is not touched. Install ours over it with the same bundle
id. Cases: 9.1.5 as it is; two wallets; the DashSync layout written by a small helper app under the same id (chain lists, an orphan, an
undecodable list, Japanese and 24 words); no PIN; uninstall, then ours.

**By hand, before any rollout:** a signed build over 9.1.6 and 8.6 on real iPhones, and over 12.1.1 on a real phone of a maker with
Keystore faults. Not possible without the owner's accounts.

## 13. Order of work

1. `dw-legacy`: the readers, with recorded files. No keys written.
2. Native plugin, detection, guard, journal, PIN, phrases, screens, **and Wipe**: Wipe can't come later than the import.
3. Extras: gift cards and the kept list first (money), then masternode keys and invitations, then notes and the rest.
4. Links to the other lanes: PIN lengths (before 2), lookahead (before 2), private key sweep (after 3).

Each can merge alone: without an old wallet under our id, none of it runs. **The app id must not change before 1 to 3 are in.**

## 14. Decisions taken here, for the owner to overrule

1. The user can leave the old wallet and start a new one, after one question. The official apps allow it only by deleting.
2. "Old app says it was written down" stops the backup reminder but never counts as verified.
3. Old secrets stay for at least one release; which one deletes them is open.
4. Operator keys are shown for copying, not imported.
5. A wallet from before 2020 with a spending password is opened by that password.
