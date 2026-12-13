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
//! again (still unpaid, same price) before the broadcast, which must reach
//! the network inside the order's quote window and the request's expiry.
//! Then the `Payment` is posted. A `Payment` CTX did not acknowledge is kept
//! with the order and posted again (a few times at once, then once each time
//! the order is read while CTX still shows it unpaid) until CTX shows the
//! order paid.

use std::time::Duration;

use dw_engine::WalletId;
use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::api::bip70::transport::{FetchFailure, Transport};
use crate::api::bip70::{self, Bip70Ack, Bip70Failure, Bip70Open, Bip70Payment};
use super::super::CtxPaymentRequest;
use super::*;

/// The domains a CTX payment request may be served from (and its `Payment`
/// posted to): CTX's own.
pub(super) const CTX_REQUEST_DOMAINS: &[&str] = &["ctx.com"];

/// Posts of a `Payment` right after its broadcast, and the pauses between.
const FIRST_POSTS: &[Duration] = &[Duration::ZERO, Duration::from_secs(2), Duration::from_secs(5)];
/// Posts in all, after which an order CTX still shows unpaid says so.
pub(super) const MAX_POSTS: u32 = 6;

/// A `Payment` CTX has not acknowledged yet, kept with its order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(in super::super) struct PendingPayment {
    pub url: String,
    /// The `Payment` message, hex: the broadcast transaction, CTX's
    /// merchant data and a refund address. Nothing secret.
    pub body: String,
    pub posts: u32,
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
/// plain address and amount), `Err` for one this wallet does not fetch.
pub(super) fn request_link(uri: &str, network: dashcore::Network, transport: &Transport) -> Result<Option<RequestLink>, ()> {
    if !names_request(uri) {
        return Ok(None);
    }
    let (r, fallback) = crate::api::send::uri::request_uri(network, uri.trim()).ok_or(())?;
    let url = Url::parse(&r).map_err(|_| ())?;
    if !transport.allows(&url) {
        return Err(());
    }
    Ok(Some(RequestLink {
        url,
        address: fallback.as_ref().map(|f| f.address.clone()),
        duffs: fallback.and_then(|f| f.amount),
    }))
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
    request.total == quoted.duffs
        && link.duffs.is_none_or(|d| d == request.total)
        && link.address.as_deref().is_none_or(|a| {
            request.outputs.len() == 1 && request.outputs[0].address.to_string() == a
        })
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
    let id = state.bip70.insert_for_provider(key, network, request);
    let open = state.bip70.get(&id)?;
    let host = served_by.host_str().unwrap_or_default().to_owned();
    Ok(Bip70Open::Ready { request: bip70::dto(&open, host, None) })
}

/// Broadcasts a CTX order's request payment (CTX read again first: still
/// unpaid, same price; inside the quote window and the request's expiry),
/// then posts the `Payment`, keeping it with the order until CTX
/// acknowledges it.
pub(in super::super) async fn ctx_request_broadcast(
    state: &AppState,
    order_id: String,
    request_id: String,
    draft: u64,
    prepared: u64,
) -> Result<Bip70Payment, AppError> {
    checked_id(&order_id)?;
    let key = ctx_invoice_key(&order_id);
    let open = state.bip70.get(&request_id)?;
    if open.key() != key {
        return Err(bip70::changed());
    }
    let wallet: WalletId = state.sends.for_payment(draft, Some(key))?.wallet_id();
    let context = CtxContext::open_wallet(state, wallet).await?;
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
    // A retry of the transaction already handed over spends nothing new.
    if previous.is_none() {
        let data = context.order_status(&order_id).await?;
        current_link(&data, context.session.network().core_network(), &transport(state), &quoted)?;
    }
    let cap = state.gift_cards.first_dispatch_deadline(&key, previous.as_deref())?;
    check_ctx_enabled(state, &context.session)?;
    let (outcome, session, wallet, raw) = bip70::broadcast_request(state, &open, &request_id, draft, prepared, cap).await?;
    let ack = match bip70::payment_body(&session, &open, wallet, raw).await {
        None => Bip70Ack::NoPaymentUrl,
        Some((url, body)) => {
            let mut kept = stored;
            kept.pending_payment = Some(PendingPayment {
                url: url.to_string(),
                body: hex::encode(&body),
                posts: 0,
            });
            if let Err(e) = context.save_ctx_order(&kept).await {
                tracing::warn!(code = e.code_str(), "a CTX Payment could not be kept for a later post");
            }
            post_until_acknowledged(state, &context, kept, FIRST_POSTS).await
        }
    };
    Ok(Bip70Payment { outcome, ack })
}

/// Posts `stored`'s pending `Payment` after each pause in `pauses`, until
/// CTX acknowledges it (the order then forgets it) or the posts run out.
async fn post_until_acknowledged(state: &AppState, context: &CtxContext<'_>, mut stored: CtxStoredOrder, pauses: &[Duration]) -> Bip70Ack {
    let Some(pending) = stored.pending_payment.clone() else {
        return Bip70Ack::NoPaymentUrl;
    };
    let (Ok(url), Ok(body)) = (Url::parse(&pending.url), hex::decode(&pending.body)) else {
        return Bip70Ack::NotAcknowledged;
    };
    let mut posts = pending.posts;
    let mut ack = Bip70Ack::NotAcknowledged;
    for pause in pauses {
        if posts >= MAX_POSTS {
            break;
        }
        tokio::time::sleep(*pause).await;
        posts += 1;
        ack = bip70::post_payment(transport(state), &url, body.clone()).await;
        if matches!(ack, Bip70Ack::Acknowledged { .. }) {
            break;
        }
    }
    stored.pending_payment = match ack {
        Bip70Ack::Acknowledged { .. } => None,
        _ => Some(PendingPayment { posts, ..pending }),
    };
    if let Err(e) = context.save_ctx_order(&stored).await {
        tracing::warn!(code = e.code_str(), "a CTX Payment's post count could not be kept");
    }
    ack
}

/// On a read of an order with a `Payment` CTX has not acknowledged: forgets
/// it once CTX shows the order paid; posts it once more while CTX shows it
/// unpaid and posts remain. Returns whether CTX was never told after every
/// post.
pub(super) async fn retry_pending_payment(state: &AppState, context: &CtxContext<'_>, stored: &CtxStoredOrder, status: &CtxOrderStatus, paid_txid: Option<&str>) -> bool {
    let Some(pending) = stored.pending_payment.as_ref() else {
        return false;
    };
    match status {
        CtxOrderStatus::Unpaid if paid_txid.is_some() => {
            let pending_posts = pending.posts;
            if pending_posts < MAX_POSTS {
                let ack = post_until_acknowledged(state, context, stored.clone(), &[Duration::ZERO]).await;
                return !matches!(ack, Bip70Ack::Acknowledged { .. }) && pending_posts + 1 >= MAX_POSTS;
            }
            true
        }
        CtxOrderStatus::Paid | CtxOrderStatus::Fulfilled => {
            let mut done = stored.clone();
            done.pending_payment = None;
            if let Err(e) = context.save_ctx_order(&done).await {
                tracing::warn!(code = e.code_str(), "a CTX order's acknowledged Payment could not be forgotten");
            }
            false
        }
        _ => false,
    }
}
