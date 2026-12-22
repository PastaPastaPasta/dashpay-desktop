# Taking over the official phone wallets (legacy import)

Status: design, for review. When our phone app starts as an update of the official iOS or Android wallet, it finds the old
wallet, checks the old PIN, imports every wallet and brings over what a recovery phrase cannot restore. The app id change is
another lane's; until then there is nothing to find, so nothing here runs.

Official sources read: Android `dash-wallet` tags v10.0.1 to v12.1.1 with dashj 20.0.0 and 24.0.0; iOS `dashwallet-ios`
v9.1.6, the SDK it pins, and DashSync. Facts marked **open** still need a run on real old data (§11).

## 1. Rules

1. **Never offer Create over an old wallet.** Present, unreadable or not yet decided block it, in Rust, by default.
2. **The old data is read only.** We write one thing of theirs, the wrong-PIN counter, as the old app does. So the owner can
   always go back to the old app.
3. **Only what is proved safe with us is ever deleted**, and only by an explicit Wipe, Remove or "Delete old wallet" (§9).
4. **No wallet without the old PIN**, a phrase that matches the old wallet, or, when the old app had no PIN, the phone's lock.
   The old PIN never protected the phrase cryptographically: the check is ours to make. Once our app has replaced the old PIN,
   it never opens anything alone again (§6).
5. **An imported phrase is never recorded as verified.** Ten wrong PINs then wait and never destroy the key.
6. **Done means proved, and stays proved** (§4, §5).
7. **What is read from the old store never passes the web view.** A row that was moved is shown from our own sealed copy when the user
   opens it, as a gift card is today; a loose key is listed by its address only. What the user types (old PIN, phrase, password) goes as our own PIN and
   phrase go today: once, as the argument of one command. Rust zeroes its copy and the page drops its own when the call is made (a
   web page can't zero a string). Neither is ever logged, written to a file or kept in React state: the fields are read once, at the call. The journal holds ids, counts
   and states only.

## 2. Detection

In Rust, at every start before the first screen. It reads names and attributes, never values, so it says only that an old
wallet is there. Which wallets, and on which networks, is known after the PIN.

| Answer | Android (under the app's data directory) | iOS (keychain, attributes only) |
|---|---|---|
| present | `files/wallet-protobuf` or `files/key-backup-protobuf` (testnet flavour: suffix `-testnet`); or only a `mnemonic.*` entry in DataStore `org.dashfoundation.wallet.secrets` | `wallet.mnemonic.<64 hex>` in service `org.dashfoundation.wallet`, or `WALLET_MNEMONIC_KEY_<id>` in `org.dashfoundation.dash` |
| absent | none of these, no set-aside copy (`wallet-protobuf.<reason>.<time>`) and no wallet password entry, each **confirmed** absent (`NoSuchFile`) | both services answer `errSecItemNotFound` |
| unreadable | any lookup that can't tell; only a set-aside copy or a password entry; `wallet-wipe.pending` that does not match its token | any other status (`-25308` on a locked phone) |

- **Reset in the old app.** iOS: DashSync's Reset left the phrase and took its id off the chain list (`CHAIN_WALLETS_KEY_*`).
  Every chain's list is read, not only the two we support. A phrase that every list was read for, and none names, is an
  **orphan**: never offered, and never deleted without the user's yes (§9). If a list can't be read, or there is none, the phrase is
  **unresolved**: kept in the journal and tried again, never dropped. Only orphans left: first run, as today. Android:
  `wallet-wipe.pending` with the token in `no_backup/wallet-wipe.install-token` is a reset cut short: not offered.
- **All items with one phrase are one old wallet**, up to three on iOS: 9.x stores an onboarded phrase for both networks, each under
  that network's id, and leaves DashSync's item. Each id is compared with both ids the phrase gives.

Our vaults are per network. An old wallet is imported on mainnet if one of its items is mainnet's, else on testnet. It is decided once:
its twin on the other network counts as decided, proved and, in the end, deleted with it, and that network's own invitations and
masternode keys are neither moved nor counted. An old wallet that is only on testnet is offered, by the same screens, at the first switch
to testnet. The wallet that was active (iOS `DW_ACTIVE_WALLET_ID_<n>`) is selected again.

## 3. What is read

**Android**, 10.x to 12.1.1.

| Data | Shape |
|---|---|
| Wallet password (a random UUID) and PIN, before 11.6 | prefs `security`: `wallet_password_key`, `ui_pin_key`; AES-256-GCM, Keystore key of the same name, one IV for both in `encryption_iv` |
| the same, from 11.6 | `primary_<name>` = base64 of `[u32 BE IV length][IV][ciphertext and tag]` |
| password only: spare copies, from 11.3 | DataStore `security_backup`, `files/security_backup/<name>_backup.dat` and `_backup2.dat`; the older shape |
| password under the PIN, from 11.6 | `fallback_pin_wallet_password_key`: PBKDF2-SHA256, 100,000 rounds, salt `dash_wallet_pin_wallet_password_key` |
| password and PIN under the phrase, from 11.6 | `fallback_mnemonic_<name>`: the same with salt `dash_wallet_<name>`. Opening one proves the phrase, and gives the password for the loose keys |
| 12.x only | DataStore `org.dashfoundation.wallet.secrets`, `mnemonic.<wallet id>`; needs the phone unlocked |

- **The PIN is `primary_ui_pin_key`**, or `ui_pin_key` only when there is no `primary_ui_pin_key`. The migration's own flag proves
  nothing: 11.6 sets it even when it could not move a key. The spare copies of the PIN can be older than the last PIN change and are not
  read. What decrypts to something that isn't digits is unreadable: the old app writes `test` there just before a new PIN.
- The old code's "get key" *creates* a missing Keystore key and hides the loss. We never call it.
- `wallet-protobuf` is bitcoinj's file. Rust streams it and seeks past the transactions, so a file of any usual size costs no
  memory. Read: the phrase with its seed, loose keys, scrypt parameters, and the **account public keys, which are not encrypted**
  (`m/44'/5'/0'`, and `m/0'`). They say which wallet a file holds without any password.
- The key: scrypt over the password as **two bytes per character, high byte first**; N, r, p and salt from the file. Then
  AES-256-CBC, PKCS#7. The same code in dashj 20.0.0 and 24.0.0.
- **The main file is the wallet.** The key backup can be an *earlier* wallet's: replacing a wallet writes the main file first, and
  its own phrase and seed agree all the same. While `files/backup-replacement.pending` exists (from 12.0.2) it is not read. Without
  a usable main file it counts as the current wallet only if the 12.x secret store has an entry under the id its phrase gives. Not
  even the stored password proves it: 10.x saves the wallet before the password. Otherwise it is imported and shown, the screen says
  the main wallet couldn't be read, the phrase route stays, and the old wallet is not done.
- From before 7.0 (2020) and never opened since: not encrypted, or encrypted with a spending password the user chose, which is
  asked for once. A wrong one is not a wrong PIN and is not counted.

**iOS.**

| Layout | Read |
|---|---|
| 9.x | `wallet.mnemonic.<id>`; `wallet.metadata.<id>` (name, birth height) |
| DashSync, 8.x and older | `WALLET_MNEMONIC_KEY_<id>`; `CHAIN_WALLETS_KEY_<chain>` (`b67a40f` mainnet, `2cbcf83` testnet), an `NSKeyedArchiver` list decoded in Rust by a reader that accepts nothing but an array of strings |
| both | `pin`, `pinfailcount`, `pinfailheight` (8 bytes, little endian) |
| before DashSync (2.x, 2019) | not read, by 9.x either |

Phrases may be in any of our ten languages, 12 to 24 words.

## 4. States

One journal, `<data root>/legacy-import.json`, written to a new file, synced and renamed. An entry for each old wallet: its old ids,
networks and state; once imported our wallet id, **our vault's id**, whether this import made that vault, and a line for every loose key and row
sealed to it, `moved` or `gone`.
Before the old credential was accepted there is one entry for all of them. A journal that can't be read means "undecided", never "nothing here".

| State | Meaning |
|---|---|
| `undecided` | found, nothing written yet |
| `importing` | the old credential was accepted; our vault may exist |
| `done` | proved, all of it (§5) |
| `failed`, `unresolved` | it, or one of its rows, could not be moved; tried again at each start, said on Home |
| `left` | the user went on without it; Settings ▸ Security ▸ Old wallet opens the same screens and imports into the vault there is by then |

```
detect ─ absent ────────────────────────────────────► first run, as today
  │ unreadable ► HOLD ─ Try again
  ▼ present        └ phrase ► matches the old wallet? ─ no ► Add it anyway ► `left`
 PIN / phone's lock / phrase that matches                  (or: Set up a new wallet ► `left`)
  │ right: read and check everything. Nothing written yet
  ▼
 probe the store ► `importing` ► vault ► each wallet, proved ► extras ► `done`
```

- **`done` is checked just before it is written, after a kill too, and again at every start.** It holds while the vault in use has the entry's
  vault id and both the seed and the phrase of its wallet (`has_wallet_secret`, `has_wallet_mnemonic`; `wallets_with_secrets` names a wallet
  by its seed alone), and every line marked `moved` is there. All of it can be read while locked. An entry whose `done` no longer holds counts as
  `undecided` for the guard.
- **The entries of one run leave `importing` together, at its end**, for `done` or `failed`, after the mark is settled (§6). Going on after a kill
  there only settles the mark, checks each entry again as above and writes the states: it needs no old credential. An entry that doesn't pass is
  `failed`, never `done` on the journal's word.
- **It does not fall by itself.** Whatever takes a row away on purpose (a swept key, once the sweep is confirmed; a card, key or
  invitation used, dismissed or removed) first marks its line `gone`, reads that back, and only then deletes the row. If the mark can't
  be written, the row stays. Killed in between: the line is `gone`, and the next start finishes the deletion.
- **When it does fall** because a recovery kept another wallet only, or a secret or row is missing, our vault still opens: Home says so,
  and the old copy comes back behind our lock and the old credential. A recovery moves the entry of the wallet whose phrase it proved to
  the new vault first. Kept rows are sealed to that wallet's seed and survive it; masternode keys are not, and come back from the old copy.
- **A vault of ours that can't be opened for good.** Its PIN item and its PIN-biometric item, or its device-lock item, are asked for one by one, and the
  phone's store itself answers `Missing` or `Invalidated` for each it has an index for. The status's `key_lost` is not this test: it is also true
  when an index can't be read, and it takes an error on the biometric item for its absence (`device_unlock.rs`, `status`). An error, or an index
  that is damaged, sets nothing aside: the user sees "Your wallet can't be opened right now", Try again and the recovery phrase. A password has no
  such item, so a password vault never counts.
- Such a vault is **set aside, never deleted**: the network moves on to a new folder and the old one stays whole: vault, indexes, databases, and the
  store's items they name. (Making a vault in the same folder would delete them: `forget_every_slot`, api/vault.rs.) This is an engine call of its
  own: `recover_in_fresh_folder` refuses an open network and anything but a refused open. It closes the network, then uses the same
  `network_folders::recover`. If the network can't be closed (a shielded payment whose result isn't known), nothing changes, and it is done at the
  next start, before the network is opened. The new folder is held until its first full sync, as after any such recovery. A wallet whose secret only
  the old vault holds is named before: "Savings can't be opened any more. It stays on this phone." Then the old wallet is offered.
- **Killed at any step.** `undecided`, or `importing` without a vault: start over. With a vault: our lock screen, then the import goes on
  before anything else, so an empty wallet list never opens Welcome. A wallet that is there already
  goes through §5, "Already there", and is proved like the rest. Extras have fixed keys and are written once.
- **Stuck in `importing`:** the password just chosen is forgotten, or the Keystore dies. The lock screen has "Start again" when the journal says this
  import made the vault and the vault holds no wallet but the old store's: the old credential is asked, the vault is set aside as above, and the
  import starts over. A vault that was there before, or holds another wallet, is not set aside for this: the lock screen has "Not now" instead, and
  the entries go back to `left`.
- **Going on needs the old credential again** when the old store doesn't open by itself: the user came in by phrase, or the Keystore is dead.

**The guard.** Every command that makes a vault or a wallet, or replaces a vault, is refused with `app.old_wallet_present` while an old
wallet **of the network it acts on** is `undecided` or `importing`, or is `failed` or `unresolved` with nothing imported on that network yet.
Before the old credential was accepted the networks aren't known, and every network is refused. Guarded: `create_vault`,
`create_vault_with_pin`, `create_vault_with_device`, `create_wallet`, `import_wallet`, `import_watch_only`, `import_trezor_account`,
`import_dump_wallet`, `import_wallet_dat`, `import_key_material`, `restore_backup`, `recover_with_mnemonic`, `recover_with_pin`,
`recover_with_device`.

- The three recoveries are allowed once an entry was `done`: they lead to the same wallet.
- `request_restore` and `recover_in_fresh_folder` are not refused: they work only after a refused open, make no vault, and are that user's
  way back. They change what the folder in use holds, and the guard and the `done` check look at the vault in use at each command and
  each start, never at a remembered answer. So Create in the new folder is refused like anywhere.
- `legacy_import_additional` (§6) is the only exemption. A test takes the guarded list from the commands' declared engine calls, so a new
  command that isn't guarded or named here fails it.

## 5. Import and proof

Before anything is written: every phrase in memory has a valid checksum in one language, and what is needed to protect it here
is there. **The PIN probe runs first.** A phone that can't keep our PIN (no secure hardware, a dead Keystore) is asked for a
password after the old PIN was accepted, on going on as well. Android 10 can keep it with the PIN lane's change.

For each wallet:

1. **Backup fact first.** The new vault's mark (`mark_migrated`) is saved and read back before the vault. Before the session call,
   `phrase_backup::importing` saves the wallet as `Pending`, reads it back and returns the fact there was before. The id comes from
   `api::wallets::wallet_id_of`, given the import's own BIP39 passphrase (none) and `core_compat` (false), or it names another wallet. If either can't
   be saved, nothing is made. No id means the phrase is refused: nothing is added and the entry is `failed`. If the wallet is not added,
   `not_imported` puts the earlier fact back.
   **Only once the wallet is proved** is its final fact written: `Verified` if the earlier fact was that, else `Unchecked` or `Pending`, as the
   old app says. If that can't be saved it stays `Pending`: the reminder shows, and nothing is lost. A kill in between forgets a `Verified`, which is the
   same safe side. The importer never makes a wallet `Verified` itself, and
   never calls the `import_wallet` command or `phrase_backup::imported`, which would take the phrase for one the user typed. It relies on nothing
   the renderer sends.
2. **Import** with `NetworkSession::import_wallet(phrase, "", options)`, not the command, which takes the phrase from JavaScript
   and records it as verified.
   - `lookahead: Some(1000)`. A failed raise is only logged today, so after the import and after the next opening every BIP44,
     BIP32 and CoinJoin pool is checked to be 1000 wide, and raised again if not.
   - `birth_height`, never `None` (that is "today"): the 9.x metadata, else mainnet 200,000, testnet 0. DashSync's and dashj's
     creation dates are not used.
   - `name` from the 9.x metadata.
3. **Prove.** The vault holds the phrase and returns the seed; the engine lists the wallet, open; and a value the old app stored equals ours: iOS 9.x the id in
   the item's name; Android the account public key in the file against `account_xpub`. DashSync alone stores nothing comparable: there the
   phrase itself is the item. Android's stored seed must equal the phrase's too, or it was made with something we don't know.

**Already there.** Step 2 answers `WalletAlreadyExists` when the run was killed after the wallet was added and before the journal said so, or when the
wallet was in our app before. That alone proves nothing: a closed wallet gets the same answer before anything looks for its keys
(`import_secret_with`, keys.rs). The error's text is not compared either; it is not always an id (error.rs). `not_imported` puts the earlier fact back,
and the vault is asked for the keys of the id from step 1:

- **Seed and phrase there:** the wallet is opened if it is closed (`load_wallet`), then proved.
- **No seed:** `load_wallet`, then steps 1 and 2 again, which adds the keys to the wallet that is there. Then it is proved. The fact to put back stays
  the one from before the first try.
- **Seed without a phrase** (a wallet made from a raw seed, as a Dash Core file can give): `failed`. The vault keeps the seed it has, and importing
  again doesn't add the phrase. The money can be spent, but the old copy is the only place with the words, so nothing deletes it (§9). Removing that wallet
  from our app and trying again moves it whole.
- **Opening or the second import fails:** `failed`, never `done`. The old copy stays.

Before the proof, what the import was asked for is made true, because `WalletAlreadyExists` comes back before the options are used, and an import that only
adds keys leaves the name out:

- *Look-ahead and birth height.* Look-ahead under 1000, or a birth height above the one of step 2: both are put right by one engine call, **to be written**. It
  stores the look-ahead and the replay it owes, from the lower of the two birth heights, in one durable write (`mark_pending_with_lookahead`, as
  `coinjoin_recovery_scan` does), then raises the pools and lowers the birth. Neither public call does: `set_birth_height` leaves the look-ahead and is refused
  while a rescan runs, and the recovery scan needs the network running. Once that write is stored the entry may be `done`: a kill or a running rescan only
  puts the replay off. If it can't be stored, the entry is `failed`.
- *Name.* Set only if the wallet has no name of the user's (`custom_name`). A name that can't be saved doesn't fail the entry.

**Loose keys** can be all the money: a wallet made from a key file has a fresh, empty phrase beside them. They are counted from
the file, sealed to our wallet's seed, read back and checked against their public keys. One that can't be read keeps the wallet from being
`done`.

**Rows that can hold money** are more than those: loose keys not swept, invitations not used (made or received), gift cards not marked
"Used", and a masternode's owner and payout keys. A phrase does not restore them. While our vault holds one that came from an old wallet:
the PIN limit only waits, whatever the phrase's state; Wipe and Remove name it and need their own yes; and the old copy can't be deleted
(§9). Loose keys and unused invitations can't be dismissed.

**The PIN limit** never destroys while any old item is on the phone, orphans included, or when that can't be told. So the limit can
never be the reason an old wallet is offered again.

A wallet with one failure does not hold back the others. The backup fact gets a value `Unchecked`: the old app says the phrase was
written down (Android `remind_backup_seed` false, iOS `walletNeedsBackup` false), so Home does not nag. For the PIN limit it is
the same as `Pending`. It is a new value of `PhraseBackup`; the PR that adds it also corrects `MOBILE-UNLOCK.md`, whose text for the importer still allows `Verified`. An older build can't read a file that has it: it destroys nothing, and at its next save
sets the file aside and counts every wallet as `Pending`, so the reminder is back and nothing is lost.

"Imported" and "fully scanned" are different: until the first scan ends, Home shows the balance as still being found.

## 6. The old PIN

| | Android | iOS |
|---|---|---|
| Counted | each *different* wrong PIN (prefs `pin_retry_controller_prefs`, `failed_pins`) | every one (`pinfailcount`) |
| Wait after the 3rd | 6^(n−3) minutes from `fail_height`; its clock is `secure_time` **plus** the phone's | 6^(n−3) minutes from `pinfailheight`; its clock is the later of `SECURE_TIME` and the phone's |
| 8 | the phrase only | the same |

- Same counters, so neither an update nor a rollback gives fresh tries (nor does an iOS reinstall; on Android a reinstall deletes
  everything). A phone clock moved forward skips a wait, as in the old apps; only the limit of 8 is firm.
- Stored as the old apps do. Android: both values in one commit. iOS: `pinfailcount` first, then `pinfailheight`, each read back. A cut
  between them leaves the try counted, and its wait measured from the wrong PIN before it: a shorter wait, never a try given back. After the
  right PIN the count goes to 0 first; a height without a count means nothing. `SECURE_TIME` is not written.
- One attempt at a time; compared in constant time in Rust; a wrong one is stored and synced before the answer.
- **Keystore dead:** the PIN is tried on `fallback_pin_…`. From 11.6 to 11.9.0 changing the PIN left that copy under the old one, so a
  failed tag may be the right PIN: waits apply, the limit of 8 does not, and the phrase is offered at once.
- **"No PIN" is a confirmed absence only:** iOS `errSecItemNotFound`; Android a wallet that is not encrypted and has no PIN entry of
  any shape. The phone's lock is asked then, and without one a new PIN. An encrypted wallet with nothing in `security` is unreadable.
  Any other answer: the phrase only.
- **Phrase instead of the PIN** (Forgot PIN, the limit, unreadable): before anything is written it must match the old wallet.
  Android: its account public key is the one in the file, or it opens a `fallback_mnemonic_…`. iOS: one of its two ids is in a 9.x item's
  name, or it equals the DashSync phrase of a wallet that is offered. Orphans and unresolved phrases never count as a match. It then opens
  all of them.
- **No match:** "Add it anyway" calls `legacy_import_additional`, for this case only. Rust keeps the phrase just typed in memory, under a
  ticket used once and gone after two minutes, so the page never holds it for the next step. It makes the vault with a new PIN or password if
  there is none, records the phrase `Pending`, imports it as another wallet, and sets the old wallet to `left`. Nothing of the old wallet is
  shown but a row on Home: "Your main wallet couldn't be read" where it couldn't be, else "Your old wallet is still on this phone".
- **The credential-replaced mark.** Our app can hold an old wallet under something other than the old PIN. From then on the old PIN is one
  its owner gave up, and it must not open the old copy alone.
  - *Where.* Android: `<data root>/legacy-credential.json`. iOS: an item of its own in our keychain service, `ThisDeviceOnly`, which outlives
    a reinstall. No Wipe or Remove deletes it while one old item is left, orphans included. One that can't be read counts as armed. It holds
    `armed`, the id of the import that made it, and whether the phone had a lock. The journal has that id first and keeps it until the entries leave
    `importing`: going on after a kill, starting over and Start again are the same import.
  - *Written* and read back **before** such a credential takes effect; if it can't be, the command is refused with nothing changed.
    By an import that uses "Choose a new PIN", a password, or a vault made with another credential (from `left`): before the vault, or before the
    first wallet goes into one that was there. And, once a vault holds an imported wallet, by `change_pin`, `reset_pin_with_biometric`,
    `pin_to_passphrase`, `passphrase_to_pin`, `device_to_pin`, `add_passphrase`, `encrypt_vault`, `change_passphrase` and the three recoveries:
    after the current credential was accepted, before the new one is written.
  - *Unarmed* only when an import writes it and there is none yet: no mark means that no credential was replaced, so until the import has ended the old PIN
    is still the owner's, and a kill or a password forgotten at once must not shut them out. An unarmed mark holds nothing back. Everything
    else writes it armed.
  - *Armed*, and read back, as the last step before the entries leave `importing`, whichever way they go (`done`, `failed`, or `left` by "Not now"),
    if the vault then holds a wallet from the old store. If it holds none, nothing was replaced, and this import's own unarmed mark is removed
    instead. If arming fails, the entries stay `importing` and it is tried again. A mark found without a journal, or by an import that didn't make it, is armed
    before anything is offered.
  - *Never unarmed again.* Armed, it counts in every state, for every offer of any old wallet, whatever happened to our vault.
  - A command that ends with nothing changed removes the mark it made. One that may have written (`may_have_written`, api/vault.rs) or was killed keeps it.
  - *What it does.* Every offer asks the old PIN **and the phone's lock**; an old wallet that never had a PIN asks the lock. Where no lock was known,
    only a matching phrase opens it. If a lock was known and the phone has none now, the screen asks to set one, then asks it.
  - *The lock record* is first taken when the mark is written. After that it changes only when a credential opens an **owner's vault**: the vault in
    use, its id in an entry whose run has ended, still holding that entry's wallet, proved from the old store (§5). Nobody has one without having
    passed the old credential, so a stranger's new vault and a passcode set up later prove nothing.
  - *From inside an owner's vault* our own credential, asked again as for Change PIN, is enough to go on with any other old wallet, `failed`, `left`,
    `unresolved` or on the other network, and with a missing row. The old credential was one for the whole old store, it was passed, and ours
    replaced it. What the old store itself needs is still asked (the old PIN, when only the copy under it opens).
  - *The first return to a wallet that was left* opens as in the old app: making a new wallet instead writes no mark, because no old wallet is in that vault.
    With no old PIN and no phone lock it opens without either. The mark is written when that import goes on.
  - So a user who changed the PIN, never wrote the phrase down and whose Keystore then dies comes back with the old PIN and the phone's lock.
    Without both a lock and a phrase nothing opens it, and nothing is deleted (§10).
- **Two calls, one acceptance.** Where the old credential is one screen and the new PIN or password the next, Rust keeps what the first call opened, in
  memory and zeroed after use, under a ticket used once and gone after ten minutes. The page holds the ticket only. Without it the old
  credential is asked again.
- Right: the counters are cleared as the old app does, and the same PIN seals the new vault, with the PIN lane's
  `create_pin_vault(state, session, pin)`, holding `state.device.changes()`. A PIN that is not 4 or 6 digits: "Choose a new PIN". Security
  offers six digits, with no reminder. Face ID or fingerprint is offered after the PIN, never instead of it.

## 7. From Kotlin and Swift to Rust

A plugin class beside the secure store, `dw-legacy`, that no renderer permission covers.

| Call | Returns |
|---|---|
| `inspect()` | JSON without secrets: which items exist, status codes, counters |
| `read(request, item)` | a status; bytes by FFI. `item` is one of a fixed list, plus an id for a keychain account |
| `store_counter(counter)` | the old wrong-PIN counter only |
| `forget(items)` | §9 only; each item read back as gone |

- Bytes cross as in the secure store: Rust opens a request, one delivery, each side zeroes its copy. Own cap, 64 KiB an item (a
  24-word phrase reaches 215 bytes); the secure store's 128 stay.
- Rust opens files itself. A database is copied with its `-wal` and `-journal` into an owner-only directory outside backups, read,
  and deleted: opened in place it would be written to.
- What the user types comes the other way, as our own PIN and phrase do: one argument of one command, taken over in Rust into a buffer that is
  zeroed, never logged or stored. The page gets ids, counts and states back, and a moved row only from our own sealed copy (`legacy_kept`).
- The renderer has `legacy_status`, `legacy_import(credential)`, `legacy_import_with(ticket, new_credential)`,
  `legacy_import_additional(ticket, credential)`, `legacy_leave`,
  `legacy_delete(credential)` (§9) and `legacy_kept`. Parsing is a crate, `dw-legacy`, without Tauri or engine.

## 8. Extras, and what the user sees

| What | From | To |
|---|---|---|
| Loose keys | Android wallet file | sealed (§5), listed under **From your old wallet**; swept with the private key sweep |
| Gift cards | Room `gift_cards`; iOS `Documents/store.db` | Gift cards, a neutral read-only **imported card** |
| Invitation received, not used | iOS `invitation.pending.<scope>`; DataStore `dashpay`, `invitation_link` | the invitation inbox, and the list (the inbox drops links after 30 days) |
| Invitations made, not used; for shielded ones the link is the only copy of the money | `invitation_table`, `acceptedAt` 0 | the list, with Copy |
| Masternode keys | iOS `masternode.<net>.<proTx>.<role>` (role 0 owner, 1 voting, 4 payout); `imported_masternode_keys` (voting) | My masternodes, `attach_key` |
| Payment that may have been sent (BIP70) | DataStore `pending_direct_payments` | the list: "May already be paid"; goes when the transaction shows up |
| Swaps not finished | `swap_orders` (Room 21; iOS 9.0) | the list: order, deposit address, memo, destination |
| Username being registered | DataStore `platform-identity` | the list: "In progress", opens Join DashPay (**open**) |
| Notes, tax categories | `transaction_metadata`; `tx_userinfo` | the wallet whose history has the transaction, as the scan finds it; only where ours is empty |

All but the first two rows and the notes are sealed rows of the wallet that was active. Everything is counted; one that fails is
retried at each start and never stops the others.

Not carried: address book, currency, old rates, vote history, sessions. One line under the list: "Sign in again to Coinbase, Uphold
and gift card shops." An operator key stays where it is, and only a user who has one reads "1 operator key was not moved".

Formats that would go wrong silently, each a test: categories are names on Android and numbers on iOS (1 income, 2 in, 3 out,
4 expense); transaction ids are in display order on Android and wire order on iOS; `gift_cards` has no `index` before Room 18.

**Screens**, in the frame, PIN pad and countdown we have:

| Screen | Words |
|---|---|
| PIN | **Your wallet is here** · Enter your PIN · *Forgot PIN?* |
| Wrong, waiting | as on the lock screen |
| 8 wrong | **Enter your recovery phrase** · The PIN can't be used any more |
| Can't keep a PIN | **Choose a password** |
| Working | **Opening your wallet…** |
| All well | none: the Face ID offer, then Home |
| Some failed | on Home: "1 wallet couldn't be moved" · Try again |
| Backup only, or another wallet added to an unreadable one | on Home: "Your main wallet couldn't be read" · Try again · Use recovery phrase |
| Another wallet added, the old one readable | on Home: "Your old wallet is still on this phone" · opens Old wallet |
| Unreadable | **Your wallet is on this phone** · It can't be opened right now · **Try again** · *Use recovery phrase* · *Get help* |
| Phrase of another wallet | This isn't the wallet on this phone · **Add it anyway** |
| PIN was changed since | after the PIN, the phone's own lock sheet; without a known lock: **Enter your recovery phrase** |
| The same, the phone has no lock now | **Set a screen lock first** · opens the phone's settings |
| Our lock screen, import not finished | *Start again*; in a vault that was there before: *Not now* |
| Our vault can't be read | **Your wallet can't be opened right now** · Try again · *Use recovery phrase* |
| After the first change of our PIN or password | once: "Your old PIN and this phone's lock can still open the old copy" · *Delete old wallet* where §9 allows it · OK |
| Our vault can't be opened | **Your wallet is here** · Enter the PIN from before the update |
| Start new (small) | *Set up a new wallet* → **Leave the old wallet?** · It stays on this phone, and you can come back to it in Settings · Leave it / Cancel |
| Kept list | on Home: "From your old wallet · 3 items"; then a row in Tools while it has rows |

## 9. Wipe, Remove, rollback

An old wallet that is `left`, `failed`, `unresolved` or `undecided`, or that is only on the other network, **survives every Wipe and Remove**
and is offered again.

- **Wipe and Remove are one operation in Rust.** It first writes its scope to the journal: our wallets, and the old wallets that are `done`
  in them, with their twins on the other network. Two things need a yes of their own, beside having the phrase: rows that can hold money
  (§5), by name; and orphans, by number: "Also delete 2 wallets you reset in the old app". Without that yes the orphans stay.
- **A wallet of ours without its phrase** (§5) takes no old copy with it: its entry is `failed`, so Wipe and Remove leave the old one, and Delete old
  wallet is refused while our vault holds the seed alone, because the words are nowhere else.
- **Ours goes first, then the old items**, one by one, each read back as gone, never a whole keychain service. The copies a recovery
  keeps (`vault.dwv.replaced-*`) and folders set aside (§4) are not counted as holding anything, and stay.
- **Killed in between:** at the next start the old half goes on only if the vault, or that wallet, really is gone. Otherwise the scope is
  cleared and nothing is deleted. A wallet that still works is never deleted later by itself.
- **Android has one wallet but several files.** Each file goes only if its own account key and loose keys are the wiped wallet's; an earlier
  wallet's backup stays. PIN, Keystore keys and databases go with the last file.
- **iOS:** `store.db` goes when no other old wallet is left that is offered. The PIN items and the mark (§6) go last, when no old phrase is left
  at all, orphans included: an orphan can turn into an unresolved phrase, and without a PIN item it would look like a wallet that never had one.
- **Delete old wallet**, in Settings ▸ Security ▸ Old wallet, is its own action, for a wallet that is `done`, `failed` or `left`. It names the wallet and
  needs its old credential, with the mark's rules, or our own from inside an owner's vault (§6). It is **refused while the wallet has a row that can hold money**, moved or not: it names
  them, and they are swept, used or marked first. Our copy alone is not enough: Forgot PIN keeps one wallet of the vault only.
- **Otherwise the old secrets stay**, readable by the app without our PIN, as today. A later release may delete them for a wallet that is `done`, whose phrase
  is `Verified` in ours and that has no row that can hold money; never because a release has passed.
- **Rollback** is an official build with a higher version. It finds its files, keys and PIN as they were.

## 10. When things go wrong

| What happens | The user sees | Money at risk? |
|---|---|---|
| Phone locked, keychain or Keystore error | Your wallet is on this phone · Try again | No |
| Keystore key gone, from 11.6 | nothing, or the phrase is offered: the PIN copy may be old | No |
| Keystore key gone, before 11.6 | unreadable; the phrase opens it | **Yes without a phrase**: gone in the old app too |
| Main file damaged | the backup's wallet, and that the main one couldn't be read | Only without a phrase, if the backup was another wallet's |
| Proof fails for a wallet | 1 wallet couldn't be moved · Try again | No: old data intact, not done |
| The wallet was in our app already, from a raw seed | 1 wallet couldn't be moved: its recovery phrase is only in the old copy | No: spendable, and the old copy can't be deleted |
| Wrong PIN 8 times; forgot PIN | the phrase is asked | Only without a phrase, as today |
| Killed; disk full; password forgotten in the middle | goes on, asks the PIN again, or Start again | No |
| Our vault can't be opened any more (key lost) | the old wallet is offered again: old PIN, and the phone's lock if the PIN was changed | No |
| Our vault's index is damaged, or the store gives an error | Your wallet can't be opened right now · Try again · the phrase | Without a phrase **unreachable** until it reads again. Nothing is set aside or deleted |
| The same, PIN changed, no phone lock, phrase never written down | the phrase is asked | **Unreachable.** Nothing is deleted |
| Our PIN or password forgotten, phrase never written down | waits; the old copy is not offered around a vault that works | **Unreachable**, as today. Nothing is deleted |
| A wallet only our lost vault had | it is named, and stays on the phone | **Yes without its phrase** |
| Ten wrong PINs in our app | waits, as long as anything old is on the phone | No |
| Look-ahead not raised | raised at the next opening | Hidden until then, not lost |
| Loose keys, sweep not built | From your old wallet | No, but not in the balance |
| A gift card or key unreadable | "1 gift card couldn't be moved"; retried | Its value until fixed; old file intact |
| BIP70 payment, delivery unknown | May already be paid | **Paying twice**, if ignored |
| Swap in flight | the list | Only a refund claim, and its data is there |
| Wipe can't delete an old item | Couldn't delete everything · Try again | No |
| Deleted and reinstalled, Android | first run: the system deletes everything | **Yes without a phrase**, as today |

## 11. Settled and open

| Fact | State |
|---|---|
| Wallet id: official key-wallet `546138ac` and ours `ee262c06` | **Settled.** The id function, its domain tag and the phrase code are identical. The id worked out from the phrase of a real 9.1.5 simulator wallet, outside either library, is the one that app stored, on both networks |
| scrypt's password encoding; every old shape; both sets of PIN rules | settled in source at each tag |
| Android 10 PIN | settled by the PIN lane; its phones without secure hardware get the password |
| Our build, same id and key, reads the old Keystore keys and files; the same for the iOS keychain | **open**: emulator, simulator; then a signed build on real phones, which needs the owner's accounts |
| A 10.x wallet file carried to 12.1.1; its account keys readable at each step | **open**: emulator |
| Paid, unfinished registration can be finished in ours | **open**: one testnet run |
| Time of a first scan from 200,000 on a phone | **open.** The old Android app knows when it made a wallet; using that is a later improvement |

## 12. Test plan

**Unit** (`dw-legacy`): files made by a separate script, then recorded ones from throwaway testnet wallets, one per shape; damaged and
random input; the PIN rules with a moved clock; a fuzz target.

**Import** (dw-app, a fake native side): stop after every write of §4 and §9; every refusal of §10; and, each failing without its rule:
- a wallet without a fact, and then with the renderer's list handed over: never `Verified`, and the limit only waits; every imported wallet's fact is
  `Pending` before the wallet is there, and `Unchecked` or `Pending` once it is proved; the second save failing leaves `Pending`; a phrase that gives no
  id adds nothing and is `failed`;
- the fact or the vault's mark can't be written: no vault, no wallet;
- **killed after the wallet was added, before the journal line:** going on ends with one wallet, proved, with the right fact, the old name and
  1000 wide pools;
- **the same wallet in our app before:** `Verified` stays `Verified`; with a later birth height and a smaller look-ahead both are put right and an older
  payment is found, also when a rescan runs or the app is killed right after the one write; a name the user chose stays;
- **the same wallet closed:** with its keys in the vault it is opened and proved; without them the second import adds them, and only then is it `done`; with
  `load_wallet` or the second import failing it is `failed` and the old copy is still there;
- **seed or phrase missing:** the secret removed between the proof and the end of the run, then a kill: `failed`, not `done`; a wallet from a raw seed is
  never `done`, a Wipe leaves its old copy, and Delete old wallet is refused;
- `None` never reaches the engine as a birth height; all pools are 1000 wide after reopening;
- each guarded command is refused while an old wallet is undecided, the list taken from the declarations; on mainnet it is not refused for a
  testnet-only wallet or a twin; after `recover_in_fresh_folder` it is refused in the new folder;
- **replaced credential:** import, change the PIN, confirm the phrase, eleven wrong PINs: the key is there and nothing is offered; the same with
  only an orphan left. Each command of §6's list writes the mark before its credential works and is refused with nothing changed when it can't;
  one that may have written keeps it; the mark outlives Wipe and Remove while one old item is left, and an iOS reinstall. With it, the old PIN alone
  opens nothing after our key is lost; with the phone's lock it does; a phrase does; an unreadable mark counts as armed;
- **the mark counts in every state:** with an armed mark the old PIN alone opens nothing (a) after an iOS reinstall, a new wallet, Leave, and Old wallet in
  Settings; (b) after a Wipe that leaves a `failed` or a `left` wallet; (c) after our vault was set aside and the old wallet left; (d) when `done`
  fell and the entry is `importing` again;
- **arming:** the import killed at every step with a new password: before the entries leave `importing` the old PIN alone goes on, after it doesn't, and
  the step between needs no credential; Start again keeps the import's id, so its own mark isn't armed for it; `failed` and "Not now" arm it when an old wallet is in the vault and remove it when none is; an arming that
  can't be saved leaves the entries `importing`; an unarmed mark without its journal, or of another import, is armed first; the second import after a dead
  Keystore, killed before its password vault was made, still opens with the old PIN;
- **the lock record:** an iPhone without a passcode, PIN changed; reinstall, a new wallet, a passcode set, the app opened: the old PIN and that passcode open
  nothing. A lock set up while the owner's vault is in use counts from its next unlock. A known lock that is gone: the screen asks to set one, then asks it;
- **the first return to a left wallet** with no old PIN and no phone lock opens, and writes the mark only when the import goes on;
- **from inside an owner's vault** with no known lock, our credential alone goes on with a second old wallet that `failed` or was left; from a vault
  that holds only a new wallet, or an added one, it doesn't;
- Start again is offered only for a vault this import made that holds nothing else; with a vault from before, or a wallet added to it, "Not now"
  leaves vault, folder and items as they were and the entry `left`;
- orphans: a Wipe without the second yes leaves them and the PIN items; an orphan's or unresolved phrase typed at Forgot PIN is no match;
- `done` falls when the vault's id changes, a wallet's seed or phrase goes, or a `moved` row is missing; it stays through a sweep, a used card, a
  dismissed row and a removed key, killed before and after each deletion;
- Delete old wallet is refused with an unswept key, an unused invitation, an unused card, an owner key, moved or not;
- the store reports our key lost: the folder is set aside with every file and store item, a wallet only it had is named, and the import runs in the
  new one; an error on either item, a damaged index, and one item missing while the other is there set nothing aside; a network that can't be closed is
  moved at the next start;
- killed in `importing`, then the password forgotten, then the Keystore dead: Start again, both times;
- a ticket works once and not after its time; without one the old credential is asked again;
- `legacy_import_additional`: refused without a ticket, twice with one, after two minutes, and for a phrase that matches; the wallet is `Pending`, the
  old one `left`, and no row of it is shown;
- iOS: cut between the two counter writes: the try counts;
- a Wipe leaves a left, failed, unresolved, other-network or backup-only wallet, and everything if ours was not deleted; a kill between
  the halves never deletes the old copy of a wallet that still works;
- a phrase that doesn't match writes nothing and shows no extras; a stale PIN copy never locks for good;
- a wrong PIN is stored before the answer, also with two attempts at once; no secret in a log or the journal.

**Android, real old data.** Headless emulator; official release APKs re-signed with a throwaway key; our build with the same id and key
and a higher version code, the id overridden on the command line only.

| Case | Path |
|---|---|
| A | testnet 10.0.1 → ours |
| B | 10.0.1 → 10.3.2 → 11.5.0 → 11.9.3 → 12.1.1 → ours, looked at after each step |
| C | testnet 11.9.3 → ours; again with loose keys from a key file, a note, a gift card, a swap and an invitation |
| D | mainnet 12.1.1, new wallet without funds → ours |
| E | wrong PIN 1, 3 and 8 times in the old app, then ours; and back in the old app |
| F | PIN changed in 11.6, Keystore entry deleted; main file cut; another wallet's backup; kill at each step |

It passes when the id, the account key, the first receive address and (funded) the balance equal the old app's, and every old file but
the counter hashes as before.

**iOS.** A headless clone of the simulator with the official build. Ours installed over it: 9.1.5 as it is; two wallets; the DashSync layout
written by a helper app under the same id (an orphan, a list that can't be decoded, a devnet list, Japanese and 24 words); no PIN;
uninstall, then ours, with and without a changed PIN.

**Before any rollout, by hand:** a signed build over 9.1.6 and 8.6 on iPhones, and over 12.1.1 on a phone with known Keystore faults.

## 13. Order of work

1. `dw-legacy`: the readers. No keys written.
2. Plugin, detection, guard, journal, PIN, wallets, loose keys, screens **and Wipe**. The PIN lengths and the look-ahead it needs are in
   `main`; the engine call of §5, "Already there", is part of it.
3. The other extras: gift cards and the list first, then masternode keys and invitations, then notes.

Each can merge alone. **The app id must not change before 1 to 3 and the private key sweep are in.**

## 14. Decisions

1. The user can leave the old wallet and start a new one, after one question, and come back.
2. "Written down" in the old app stops the reminder and never counts as verified.
3. Old secrets go only by an explicit act, or for a wallet verified in ours.
4. Operator keys are neither imported nor shown.
5. A wallet from before 2020 is opened with its spending password; a wrong one is not counted as a wrong PIN.
6. A forgotten PIN or password of ours is not a way back to the old copy while our vault works: that would let the old PIN and the phone's lock
   undo a changed PIN. Only a vault whose key is lost for good brings the old copy back.
7. A vault set aside is kept, by Wipe too.
8. **Accepted cost, not yet confirmed by the owner.** After the PIN was changed, the old PIN together with the phone's lock can still open the copy the old
   app left, and on iOS someone who has both can bring that about by reinstalling. On Android they can't choose the moment: a reinstall deletes the copy
   too, and removing the screen lock ends a device-lock vault, which the import never makes, but not a PIN wallet's key (`SecureStore.kt`). If that key is lost
   anyway while the phone has no lock, a lock set then passes. The other choice shuts out an owner whose key dies and who never wrote the phrase down.
   The app says so once, after the first such change, and offers Delete old wallet where §9 allows it.
