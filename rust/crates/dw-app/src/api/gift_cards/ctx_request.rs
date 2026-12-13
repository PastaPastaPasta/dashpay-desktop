//! CTX orders paid through a payment request (BIP70/BIP72), as both official
//! DashPay wallets pay them: CTX's `DASH.DASH` link names the request
//! (`r=`), usually with no address or amount of its own.
//!
//! The request is fetched only from a host under `CTX_REQUEST_DOMAINS`, by
//! name, over https, at a public address (`Transport::guarded`), verified as
//! any request (`dw_bip70`), and paid only when its total is the order's own
//! DASH price (`paymentCryptoAmount`) the user reviewed, and, when the link
//! carries an address or amount, exactly that. It is paid through the
//! request draft (`bip70_draft`, prepared with exactly its outputs) under the
//! order's invoice key, so an order has one payment at most; CTX is read
//! again before the broadcast (still unpaid, same price, the same request),
//! which must reach the network inside the order's quote window and the
//! request's expiry. Then the `Payment` is posted. One CTX did not
//! acknowledge is kept with the order and posted again on later reads of
//! the order, at growing intervals, until CTX acknowledges it or shows the
//! order paid; after the last post an order CTX still shows unpaid (or
//! gave up on) says to contact CTX with the order and the transaction.

use dw_engine::WalletId;
use reqwest::Url;
use serde::{Deserialize, Serialize};

use super::super::CtxPaymentRequest;
use super::*;
use crate::api::bip70::transport::{FetchFailure, Transport};
use crate::api::bip70::{self, Bip70Ack, Bip70Failure, Bip70Open, Bip70Payment};

/// The domains a CTX payment request may be served from (and its `Payment`
/// posted to): CTX's own.
pub(super) const CTX_REQUEST_DOMAINS: &[&str] = &["ctx.com"];

/// Seconds after each unacknowledged post before the next may go.
const RETRY_AFTER: &[u64] = &[30, 120, 600, 1_800, 7_200];
/// Posts in all: the one right after the broadcast and the retries.
pub(super) const MAX_POSTS: u32 = RETRY_AFTER.len() as u32 + 1;

/// A `Payment` CTX has not acknowledged yet, kept with its order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(in super::super) struct PendingPayment {
    pub url: String,
    /// The `Payment` message, hex: the broadcast transaction, CTX's
    /// merchant data and a refund address. Nothing secret.
    pub body: String,
    pub posts: u32,
    /// UNIX seconds before which it is not posted again.
    #[serde(default)]
    pub next_at: u64,
}

/// A CTX `DASH.DASH` link that names a payment request.
pub(super) struct RequestLink {
    pub url: Url,
    pub address: Option<String>,
    pub duffs: Option<u64>,
}

/// Whether `uri` names a payment request (`r=`), whatever else it says.
fn names_request(uri: &str) -> bool {
    let query = uri.split_once('?').map_or("", |(_, q)| q);
    query
        .split('&')
        .map(|pair| pair.split_once('=').map_or(pair, |(k, _)| k))
        .any(|key| key.eq_ignore_ascii_case("r") || key.eq_ignore_ascii_case("req-r"))
}

/// The payment request `uri` names: `Ok(None)` for a link without one (a
/// plain address and amount), `Err` for one this wallet does not fetch or
/// whose own address or amount it cannot read.
pub(super) fn request_link(uri: &str, network: dashcore::Network, transport: &Transport) -> Result<Option<RequestLink>, ()> {
    let uri = uri.trim();
    if !names_request(uri) {
        return Ok(None);
    }
    let (r, _) = crate::api::send::uri::request_uri(network, uri).ok_or(())?;
    let url = Url::parse(&r).map_err(|_| ())?;
    if !transport.allows(&url) {
        return Err(());
    }
    let rest = uri
        .get(..5)
        .filter(|p| p.eq_ignore_ascii_case("dash:"))
        .map(|_| &uri[5..])
        .ok_or(())?;
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let address = match path {
        "" => None,
        a => {
            let checked = a.parse::<dashcore::Address<_>>().map_err(|_| ())?;
            checked.require_network(network).map_err(|_| ())?;
            Some(a.to_owned())
        }
    };
    let mut duffs = None;
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key.eq_ignore_ascii_case("amount") || key.eq_ignore_ascii_case("req-amount") {
            if duffs.is_some() {
                return Err(());
            }
            duffs = Some(super::super::ctx::dash_text_to_duffs(value).ok_or(())?);
        }
    }
    Ok(Some(RequestLink { url, address, duffs }))
}

/// What CTX's answer asks to be paid through a request: `Ok(None)` for no
/// request, `Err` for one this wallet does not pay (a host off CTX's
/// domains, no DASH price, a link and price that disagree).
pub(super) fn request_quote(
    data: &GiftCardResponse,
    network: dashcore::Network,
    transport: &Transport,
) -> Result<Option<(CtxPaymentRequest, RequestLink)>, super::super::CtxInvoiceProblem> {
    use super::super::CtxInvoiceProblem as Problem;
    let Some(uri) = data.dash_payment_uri() else {
        return Ok(None);
    };
    let Some(link) = request_link(uri, network, transport).map_err(|_| Problem::Unreadable)? else {
        return Ok(None);
    };
    let duffs = data.dash_duffs().ok_or(Problem::Unreadable)?;
    if link.duffs.is_some_and(|d| d != duffs) {
        return Err(Problem::Unreadable);
    }
    let host = link.url.host_str().unwrap_or_default().to_owned();
    Ok(Some((CtxPaymentRequest { duffs, host }, link)))
}

/// CTX's answer still asks for the request `quoted`: unpaid, at the same
/// price.
pub(super) fn current_link(
    data: &GiftCardResponse,
    network: dashcore::Network,
    transport: &Transport,
    quoted: &CtxPaymentRequest,
) -> Result<RequestLink, AppError> {
    if !matches!(ctx_order_status(&data.status), CtxOrderStatus::Unpaid) {
        return Err(fail("This CTX order is no longer awaiting payment. Refresh its status."));
    }
    match request_quote(data, network, transport) {
        Ok(Some((now, link))) if now.duffs == quoted.duffs => Ok(link),
        Ok(Some(_)) => Err(fail("CTX changed this order's price.")),
        _ => Err(fail("CTX has not returned a payable invoice. Refresh the order before paying.")),
    }
}

fn transport(state: &AppState) -> Transport {
    state.bip70.guarded_transport(CTX_REQUEST_DOMAINS)
}

/// The request's outputs pay the order as the link and CTX's price say.
fn pays_the_order(request: &dw_bip70::VerifiedRequest, quoted: &CtxPaymentRequest, link: &RequestLink) -> bool {
    let total_is_the_price = request.total == quoted.duffs;
    let amount_is_the_links = link.duffs.is_none_or(|d| d == request.total);
    let address_is_the_links = link
        .address
        .as_deref()
        .is_none_or(|a| request.outputs.len() == 1 && request.outputs[0].address.to_string() == a);
    total_is_the_price && amount_is_the_links && address_is_the_links
}

/// Fetches and verifies the payment request of a CTX order inside its quote
/// window, after CTX confirms the order is unpaid at the price shown, and
/// opens it under the order's key for `bip70_draft`.
pub(in super::super) async fn ctx_open_request(state: &AppState, wallet_id: &str, order_id: String) -> Result<Bip70Open, AppError> {
    checked_id(&order_id)?;
    let context = CtxContext::open(state, wallet_id).await?;
    let orders = context.read_ctx_orders().await?;
    let stored = orders
        .iter()
        .find(|o| o.view.id == order_id)
        .ok_or_else(|| fail("This CTX order is unavailable."))?;
    let quoted = stored
        .view
        .request
        .clone()
        .ok_or_else(|| fail("The CTX invoice is unavailable."))?;
    let key = stored.invoice_key();
    if state.gift_cards.quote_deadline(&key).is_none() {
        return Err(fail("The CTX invoice is unavailable or has expired."));
    }
    if context.session.invoice_payment(key).await?.is_some() {
        return Err(bip70::paid());
    }
    check_ctx_enabled(state, &context.session)?;
    let network = context.session.network().core_network();
    let transport = transport(state);
    let data = context.order_status(&order_id).await?;
    let link = current_link(&data, network, &transport, &quoted)?;
    let failed = |reason| Ok(Bip70Open::Failed { reason, fallback: None });
    let (raw, served_by) = match transport.fetch_request(&link.url).await {
        Ok(fetched) => fetched,
        Err(FetchFailure::TooLarge) => return failed(Bip70Failure::TooLarge),
        Err(FetchFailure::Insecure) => return failed(Bip70Failure::InsecureUrl),
        Err(e) => {
            tracing::info!(failure = ?e, "a CTX payment request could not be fetched");
            return failed(Bip70Failure::FetchFailed);
        }
    };
    let request = match state.bip70.verify(&raw, network) {
        Ok(request) => request,
        Err(e) => return failed(e.into()),
    };
    if !pays_the_order(&request, &quoted, &link) {
        return Err(fail("CTX changed this order's price."));
    }
    if (request.payment_url.as_ref()).is_some_and(|u| !transport.allows(u)) {
        return failed(Bip70Failure::InsecureUrl);
    }
    let id = state.bip70.insert_for_provider(key, network, request, link.url.to_string());
    let open = state.bip70.get(&id)?;
    let host = served_by.host_str().unwrap_or_default().to_owned();
    Ok(Bip70Open::Ready { request: bip70::dto(&open, host, None) })
}

/// Broadcasts a CTX order's request payment (CTX read again first: still
/// unpaid, same price, the same request; inside the quote window and the
/// request's expiry), keeps its `Payment` with the order, then posts it
/// once, outside the order lock.
pub(in super::super) async fn ctx_request_broadcast(
    state: &AppState,
    order_id: String,
    request_id: String,
    draft: u64,
    prepared: u64,
) -> Result<Bip70Payment, AppError> {
    checked_id(&order_id)?;
    let key = ctx_invoice_key(&order_id);
    let wallet: WalletId = state.sends.for_payment(draft, Some(key))?.wallet_id();
    let (outcome, unkept) = {
        let context = CtxContext::open_wallet(state, wallet).await?;
        let open = state.bip70.get(&request_id)?;
        if open.key() != key {
            return Err(bip70::changed());
        }
        let orders = context.read_ctx_orders().await?;
        let stored = orders
            .iter()
            .find(|o| o.view.id == order_id)
            .cloned()
            .ok_or_else(|| fail("This CTX order is unavailable."))?;
        let quoted = stored
            .view
            .request
            .clone()
            .ok_or_else(|| fail("The CTX invoice is unavailable."))?;
        let previous = context.session.invoice_payment(key).await?;
        if previous.is_none() {
            let data = context.order_status(&order_id).await?;
            let link = current_link(&data, context.session.network().core_network(), &transport(state), &quoted)?;
            if open.provider_link() != Some(link.url.as_str()) {
                return Err(fail("CTX changed this order's payment request. Open the order again."));
            }
        }
        let cap = state.gift_cards.first_dispatch_deadline(&key, previous.as_deref())?;
        check_ctx_enabled(state, &context.session)?;
        let sent = bip70::broadcast_request(state, &open, &request_id, draft, prepared, cap).await?;
        let Some((url, body)) = bip70::payment_body(&sent.session, &open, sent.wallet, sent.transaction).await else {
            return Ok(Bip70Payment { outcome: sent.outcome, ack: Bip70Ack::NoPaymentUrl });
        };
        let encoded = hex::encode(&body);
        let mut kept = stored;
        let mut unkept = None;
        if kept.pending_payment.as_ref().is_none_or(|p| p.body != encoded) {
            kept.pending_payment = Some(PendingPayment {
                url: url.to_string(),
                body: encoded,
                posts: 0,
                next_at: 0,
            });
            if let Err(e) = context.save_ctx_order(&kept).await {
                tracing::warn!(code = e.code_str(), "a CTX Payment could not be kept for a later post");
                unkept = Some((url, body));
            }
        }
        (sent.outcome, unkept)
    };
    let ack = match unkept {
        Some((url, body)) => bip70::post_payment(transport(state), &url, body).await,
        None => post_pending(state, &wallet.to_string(), &order_id)
            .await
            .map_or(Bip70Ack::NotAcknowledged, |(ack, _)| ack),
    };
    Ok(Bip70Payment { outcome, ack })
}

/// Posts the order's pending `Payment` once when it is due, outside the
/// order lock, and records the answer: an acknowledged one is forgotten,
/// another waits for the next interval. The answer and the posts made so
/// far; none when nothing was due.
pub(super) async fn post_pending(state: &AppState, wallet_id: &str, order_id: &str) -> Option<(Bip70Ack, u32)> {
    let wait = |posts: u32| RETRY_AFTER[(posts as usize).min(RETRY_AFTER.len() - 1)];
    let pending = {
        let context = CtxContext::open(state, wallet_id).await.ok()?;
        let orders = context.read_ctx_orders().await.ok()?;
        let mut stored = orders.into_iter().find(|o| o.view.id == order_id)?;
        let pending = stored.pending_payment.clone()?;
        if pending.posts >= MAX_POSTS || super::super::now() < pending.next_at {
            return None;
        }
        stored.pending_payment = Some(PendingPayment {
            next_at: super::super::now() + wait(pending.posts),
            ..pending.clone()
        });
        context.save_ctx_order(&stored).await.ok()?;
        pending
    };
    let (Ok(url), Ok(body)) = (Url::parse(&pending.url), hex::decode(&pending.body)) else {
        return None;
    };
    let ack = bip70::post_payment(transport(state), &url, body).await;
    let posts = pending.posts + 1;
    let context = CtxContext::open(state, wallet_id).await.ok()?;
    let orders = context.read_ctx_orders().await.ok()?;
    let mut stored = orders.into_iter().find(|o| o.view.id == order_id)?;
    if stored.pending_payment.as_ref().is_some_and(|p| p.body == pending.body) {
        stored.pending_payment = match ack {
            Bip70Ack::Acknowledged { .. } => None,
            _ => Some(PendingPayment {
                posts,
                next_at: super::super::now() + wait(pending.posts),
                ..pending
            }),
        };
        if let Err(e) = context.save_ctx_order(&stored).await {
            tracing::warn!(code = e.code_str(), "a CTX Payment's answer could not be kept");
        }
    }
    Some((ack, posts))
}

/// Whether an order with a broadcast payment still waits on CTX being told
/// with no post left to try: CTX shows it unpaid after the last post, or
/// gave up on it (expired or rejected) without one acknowledged.
pub(super) fn untold(pending: Option<&PendingPayment>, status: &CtxOrderStatus, paid_txid: Option<&str>) -> bool {
    let Some(pending) = pending else {
        return false;
    };
    paid_txid.is_some()
        && match status {
            CtxOrderStatus::Unpaid => pending.posts >= MAX_POSTS,
            CtxOrderStatus::Rejected => true,
            _ => false,
        }
}
