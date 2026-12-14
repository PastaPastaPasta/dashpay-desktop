# GC-01: CTX orders paid through a payment request

CTX answers a gift-card order with a `DASH.DASH` link that names a BIP70 payment request
(`dash:?r=https://…ctx.com/…`), usually with no address or amount of its own. This note records how
the desktop wallet pays such an order, how the two official wallets pay it, and why this wallet
broadcasts before it tells CTX. The code is `rust/crates/dw-app/src/api/gift_cards/ctx_request.rs`
(module doc) and `rust/crates/dw-app/src/api/bip70.rs`.

## Off on mainnet until the owner turns it on

Paying CTX requests is off on mainnet. It is on everywhere else: testnet, devnet, regtest and the
fixture backend. The check is in Rust (`request_pay_allowed` in `ctx_request.rs`). When it is off,
a request order reads as "CTX asks for a payment this wallet can't make. Nothing was paid." with
"Choose another store", the request is never opened, and nothing is fetched from its host.

To turn it on for mainnet, set `DW_CTX_REQUEST_PAY_MAINNET=1`:

- **Desktop:** in the environment the app is built in, or the environment the app runs in
  (`DW_CTX_REQUEST_PAY_MAINNET=1 "DashPay Desktop"`).
- **Phone:** in the environment the app is built in. A phone app has no launch environment.

## What this wallet does

1. **The order.** The order's DASH price is CTX's `paymentCryptoAmount` (`paymentCryptoCurrency`
   `DASH`). The link's host must be under `ctx.com`, over https, by name. An IP literal is refused,
   and a redirect off those domains is not followed.
2. **Opening the request.** CTX is read under the CTX lock: the order must still be unpaid at the
   price shown. The lock is released before the request is fetched. The request is verified and
   paid only when:
   - its total is that price;
   - the link's own address and amount, when it has any, match exactly;
   - its payment URL is under the same domains.

   A request this wallet already paid through Send (under the request's own BIP70 key) is not
   opened.
3. **Before signing** (`check_fresh`, run from `draft_prepare`). CTX must have answered for the
   request within 10 seconds (`PROVIDER_FRESH`). Otherwise the order is read and the request
   fetched again, and the request must ask for the same payment. If CTX can't be reached, the
   wallet signs nothing: "Can't reach CTX. Nothing was paid."
4. **Broadcast.** CTX is read again: unpaid, the same price, the same request. Then:
   - The `Payment` (transaction, CTX's merchant data, a refund address) is saved with the order.
   - The transaction is broadcast under the CTX order's key (`ctx_invoice_key(order_id)`, not the
     request's own BIP70 key), inside the order's quote window and the request's expiry. The engine
     records that key durably before the hand-off, so an order has one payment at most, across
     restarts.
   - If a broadcast fails and the engine has no record of it, nothing left the wallet, and the
     saved `Payment` is dropped.
5. **Telling CTX.** The `Payment` is posted right after the broadcast. Later it is posted again on
   reads of the order and of the order list, at 30 s, 2 min, 10 min, 30 min and 2 h, until CTX
   acknowledges it or shows the order paid. Six posts in all.
   - It is posted only for the transaction the engine recorded for the order.
   - After the last post, an order CTX still shows unpaid (or rejected or expired) shows the order id
     and the txid, both copyable, and asks the user to contact CTX.
   - No lock is held across a fetch or a post.
6. **Network.** The request client goes through a configured proxy, like CTX's other calls
   (`crate::https::client_builder`, environment and system proxies). The resolver checks only names
   under CTX's domains, and only when the wallet resolves them itself. Those names connect only to
   public addresses:
   - IPv4: outside IANA's special-purpose blocks.
   - IPv6: global unicast outside `2001::/23`, `2001:db8::/32` and `3fff::/20`. 6to4 and NAT64
     addresses are allowed only when the IPv4 address inside them is public.

## What the official wallets do

**Android** (`dashpay/dash-wallet` @7361f70d,
`wallet/src/de/schildbach/wallet/payments/SendCoinsTaskRunner.kt`, `sendPrebuiltDirectPayment`
:1583) tells CTX first:

- It quarantines the transaction before the POST (:1650-1675): inputs locked, the SDK reservation
  held, the transaction persisted, the network watched.
- A POST that never left (`isDefinitelyNotSubmitted` :2015) releases everything; nothing is paid
  (:1703-1708).
- A timeout, an HTTP error, a broken body or a nack (`postPaymentForAck` :1794-1815) is ambiguous.
  The wallet does not broadcast. It keeps the quarantine and waits for the transaction to appear
  on the network, across restarts (:1716-1735).
- On an ACK the wallet broadcasts it itself (:1738).

**iOS** (`dashpay/dashwallet-ios` @b4f05cab,
`DashWallet/Sources/Models/PaymentProtocol/BIP70PaymentService.swift`, `confirmAndSend` :292) also
tells CTX first:

- It POSTs before it broadcasts (:327-354).
- On any POST failure it broadcasts nothing, drops the transaction, releases its inputs and throws
  `paymentNotAcknowledged`. The gift-card caller still records the order against the txid.
- On an ACK it broadcasts itself (:356-380).

Neither wallet broadcasts after a failed or unacknowledged POST. Both rely on CTX holding the
signed bytes in that case.

## Why this wallet broadcasts first

Signed bytes leave this wallet only through the engine's broadcast (E0-04 §2). The engine's
durable mark (coins claimed, raw transaction, inputs, the order key) is written right before the
hand-off. That mark is what keeps a restart from paying the same order twice and from spending the
same coins again. Posting first would hand the signed transaction to CTX before that mark exists,
or would need a mark that does not dispatch, which the engine does not have.

Telling CTX first helps in one case only: CTX can't be reached when the user pays. Then nothing is
paid. Here that case is covered before signing instead (step 3). Every other outcome is the same
either way: an answer without an ACK is ambiguous in both official wallets' own reading, and the
transaction reaches the chain.

## The four engine gaps that telling CTX first would need

1. **Mark without dispatch.** Today the mark and the dispatch are one step
   (`broadcast_inner_with_invoice`, `dw-engine/src/send/mod.rs`). Telling CTX first needs a facade
   that marks and leaves the transaction in a new "shown, not dispatched" phase.
2. **Withdraw.** It needs a way to drop the mark and release the reservation, only for a marked
   transaction that was never dispatched. `drop_mark` and `PreparedTx::release` exist internally;
   there is no facade or phase for this.
3. **Dispatch later, by txid, after a restart.**
   - `resend_invoice_transaction` resends a stored invoice transaction.
   - `resume_rebroadcasts` skips invoice payments and needs a wallet-store record, which a
     transaction that was never dispatched does not have.
   - A crash between the POST and the broadcast would leave the transaction held forever, unless a
     launch step posts again and then dispatches it.
4. **Abandon.** History's Abandon must be refused for a marked invoice transaction that was shown
   to CTX and not seen on the network. Otherwise the user can free coins that CTX still holds signed
   bytes for.

Size: about 300 to 500 lines across dw-engine and dw-app, plus crash tests at each step. It is an
engine funds change, with its own funds review.

## When to turn it on for mainnet

The owner makes one small real CTX purchase with the switch on:

- **CTX acknowledges the `Payment`, or its order read shows the order paid:** turn the default on.
- **CTX refuses a `Payment` whose transaction is already on the network:** build "tell CTX first"
  (the four gaps above) before CTX request orders ship on mainnet.

## What an order shows

| # | Order state | What the app shows | What a press does |
| - | ----------- | ------------------ | ----------------- |
| 1 | Unpaid, request quoted, quote window open | Price, time left, "Continue to Pay" | Opens the confirm sheet. The merchant row shows "CTX" (or the signed request's verified name) and the requesting host, with no warning. |
| 2 | Request being fetched | "Getting CTX's payment request…" | — |
| 3a | Request not fetched (`fetchFailed`, or an error) | The reason | "Try again" fetches it again |
| 3b | Request expired, or its total is not CTX's price (`invalidAmount`: "CTX changed this order's price.") | The reason | "Get a new price" starts a new order at that merchant (or "Choose another store" when the merchant is unknown) |
| 3c | Request refused: off CTX's domains, a signature that fails, an untrusted certificate, malformed, wrong network, an unsupported output, too large | The reason | "Choose another store" |
| 4 | Refused before signing | "Payment not sent": "Can't reach CTX. Nothing was paid." or "CTX changed this order's payment request. Open the order again." | "Try again" on the result |
| 5 | CTX's link can't be paid here (paying requests off on this network included) | "CTX asks for a payment this wallet can't make. Nothing was paid." | "Choose another store" |
| 6 | CTX repriced the order | "CTX changed this order's price." | "Get a new price" |
| 7 | Quote expired unpaid | "This price expired." | "Buy again" |
| 8 | Paid, CTX not told yet (posts left), or a `Payment` saved with no recorded transaction | Chip "Payment submitted". "Your payment may have been sent and could still reach CTX. Check Activity or contact support@ctx.com with order {id}." The list shows "Payment submitted", or "Status unavailable" while no transaction is recorded. | Refresh. No Pay, no Delete. |
| 9 | Paid, no post left with CTX still showing it unpaid, or CTX rejected or expired it | Contact CTX, with the order id and the txid copyable | No Pay, no Delete |
| 10 | Acknowledged, then paid, then fulfilled | Progress, then the card | Delete under Details once fulfilled |
| 11 | Rejected with no payment | "Cancelled" | Delete |

A paid order can be deleted only once CTX fulfilled or refunded it.
