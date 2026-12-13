# Hardware wallets

DashPay works with **Trezor Model One** (T1B1, firmware 1.12.1 through 1.15.x) and **Model T** (T2T1, 2.9.x through 2.13.x) on Dash mainnet and testnet. Both require universal firmware, strict safety checks and a completed backup. The [Trezor firmware support list](https://github.com/trezor/trezor-firmware/blob/main/common/defs/support.json) excludes Dash and Dash Testnet from the Safe series. There is no automatic fallback to a software key. Use current supported firmware from Trezor Suite; do not downgrade or disable protections to connect.

## Add the account

1. Back up the device first. Close Trezor Suite and other wallet apps, then connect one Trezor by USB. On Linux install the vendor's Trezor udev rules and reconnect the device. Do not run the wallet as root. Sandboxed packages also need access to the USB device.
2. Choose **Use a hardware wallet** on the welcome screen or under **Settings → Wallets → Add a wallet**. Select **Show first address on Trezor**. Never type the device recovery words into DashPay.
   - **Model T:** enter the PIN and any hidden-wallet passphrase only on the device.
   - **Model One:** if the device shows a scrambled PIN grid, click the corresponding positions on the blank grid in DashPay. Never type the digits. Check the grid each time. The device increases the delay after incorrect attempts and eventually wipes itself. DashPay never retries a PIN automatically. If the device delay exceeds the 15-minute session, unlock the device in Trezor Suite first, then close Suite and keep the device connected.
   - **Model One with passphrases enabled:** only when the device asks for a passphrase on the computer, choose the standard wallet or enter the hidden-wallet passphrase. Use a computer you trust because the passphrase passes through the app and USB. DashPay does not save it. Enter it twice when adding the account. Spaces count, and the limit is 50 UTF-8 bytes after normalization. Each passphrase opens a different wallet.
3. Compare the full first address on your Trezor with the one in DashPay and check it against your records before adding the account. If in doubt, go back and start over. The local DashPay passphrase is separate from the Trezor's credentials.
4. In **Receive**, use **Verify on Trezor** for each new address before sharing it. Payment requests use a separate address: verify it in the request window, including when reopening a saved request. Compare it with the address on the device, not just the clipboard. The app cannot attest that a physical device is genuine.

If DashPay needs a new data folder after a damaged store, follow the restart prompt and choose **Use a hardware wallet** again. Never enter your hardware wallet’s recovery words. Confirm the displayed account within ten minutes of connecting. DashPay assigns a separate wallet number to each new account. Spending remains paused while DashPay loads the history and checks for pending payments. Use a separate software wallet to join DashPay.

DashPay stores the public account key, not a seed. It can follow balances and history while disconnected. Protect this key for privacy: it reveals all addresses in the account. If you added a Trezor in an earlier release or imported its public key, open that wallet and use **Add a wallet → Use a hardware wallet** once. Confirm the same account on your device. DashPay keeps the existing name, history and settings. The first account is `m/44'/5'/0'` on mainnet or `m/44'/1'/0'` on testnet, with normal receive and change branches. Using a different hidden wallet changes the account key.

## Sign and send

1. In **Send**, enter the recipient and amount, then choose **Review**.
2. Connect your Trezor. Enter your local DashPay passphrase if asked, then choose **Confirm on Trezor**. Unlock the device and open the same wallet you added.
3. Check each address, the amounts and the fee on the device. Reject anything unexpected. **Approval on the device sends the payment.** The receipt appears in DashPay. If the network does not confirm the result, check Activity for the transaction ID before paying again.

You can cancel before the payment goes to the network. A wrong device or hidden wallet leaves the review open, so you can reconnect and try again without retyping the payment.

For offline signing, **Advanced → Unsigned transaction (PSBT)** still opens **Tools → PSBT** and copies the transaction when clipboard access is available. There, **Sign on Trezor** only signs. Choose **Broadcast Tx** separately or save the signed transaction for later. Anyone with the signed PSBT can broadcast it.

The transaction must spend only available P2PKH coins from this account, include full previous transactions, and pay standard Dash addresses. The adapter accepts at most 128 inputs and 128 outputs, `SIGHASH_ALL` only, with no existing signatures. It refuses mixed ownership, special spending transactions and arbitrary data outputs. For **Tools → Sign/Verify**, use a wallet address and up to 1,024 bytes of printable ASCII text or line breaks. Only sign messages whose meaning you understand.

**Platform and Shielded:** an ordinary Core address verified on the device can receive a withdrawal. This includes spending a previous asset unlock, not signing a Platform transition. To fund a separate software wallet, send a normal Core payment to it first. That transfer moves custody to the software wallet. Direct asset locks, identity and DashPay keys, shielded proofs, CoinJoin and special transaction signing are not offered: the device cannot display and authorize those intents through this protocol. Other vendors can still use the existing PSBT file workflow where compatible.

## Implementation and validation

`dw-hw` uses the Trezor protobuf wire protocol (the subset in `dw-hw/src/proto.rs` follows `trezor-firmware/common/protob/messages-{management,common,bitcoin}.proto`). Production talks only to the native USB interface; UDP and DebugLink exist only in unit tests. One request runs at a time, with a fifteen-minute overall limit. Prompt entry and ordinary responses each have a three-minute timeout. Only the first response after PIN submission can use the full remaining session for the device countdown. Cancel on the device or lock DashPay to interrupt signing. The host resumes and checks the same session, rereads the entire account key, derives input and change scripts itself, and never sends a digest for blind signing. It streams the packed version/type and length-prefixed DIP2 payload for previous transactions, using the stable txid preimage for v2 asset unlocks. It verifies every signature, constructs the transaction locally and compares its complete serialization with the device response. The engine checks coins before and after approval and reuses the existing fenced PSBT broadcast path.

From `rust/`, run `cargo test --locked -p dw-hw`. For the opt-in test, use an isolated emulator profile with the public test mnemonic consisting of `all` repeated twelve times. Never use this fixture for funds or expose the ports to the network. Tested with the following official firmware emulators, not physical USB devices:

- **T1B1 1.12.1, 1.14.2 and 1.14.3:** set the fixture PIN to `1234`, enable passphrases and restart the emulator locked. With the emulator listening on loopback ports 21324/21325, run `DW_TREZOR_EMULATOR_PORT=21324 DW_TREZOR_LOCKED_ONE=1 cargo test --locked -p dw-hw -- --include-ignored`. This also exercises cancellation, pairing and then signing in a fresh hidden-wallet session, a mismatched account and a 128-input payment. For a fixture without a PIN or passphrase, omit `DW_TREZOR_LOCKED_ONE`.
- **T2T1 2.13.1:** use no PIN or passphrase, start with `TREZOR_UDP_PORT=24524` (debug port 24525) and run `cargo test --locked -p dw-hw -- --include-ignored`.

Before release, check both models over physical USB on Linux, Windows and macOS with testnet funds:

- Pair a PIN-protected device, use a hidden wallet, restart DashPay and verify a fresh address. Try a different passphrase and a second device. Neither may sign for the original account.
- Test missing permissions, a busy interface, two devices, refusal, unplug, lock and timeout. Check that there is no signed result or broadcast and that a fresh request succeeds afterwards.
- Spend multiple inputs with change, compare the device details, approve once in Send and confirm the transaction in Dash Core. Separately check that signing in Tools leaves broadcast to you. Verify a device signature with Dash Core `verifymessage`.
- Include a Model One running 1.15.0 and a large multi-input transaction. Check the device's memory and response time against the fifteen-minute limit. Test cancellation from both host prompts, and confirm mismatched passphrases cannot complete pairing.
