//! Records Android keeps in DataStore files rather than in its database.

use serde_json::Value;

use crate::prefs::Prefs;
use crate::{LegacyError, Secret};

/// Most payments read. The old app refuses a new one while an old one is unsettled.
const MAX_PAYMENTS: usize = 256;

/// A BIP70 payment whose delivery is not known: paying the same request again may pay twice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingPayment {
    /// As shown to users.
    pub txid: String,
    /// The signed transaction.
    pub transaction: Vec<u8>,
    pub payment_url: String,
    pub merchant: Option<String>,
    pub order_id: Option<String>,
    /// Milliseconds since 1970.
    pub created_ms: i64,
    pub fee_duffs: Option<u64>,
    pub gift_card: bool,
    /// The old app stopped watching for it.
    pub watch_expired: bool,
}

/// The unsettled payments of DataStore `pending_direct_payments`, and how many records could not
/// be read. One the old app judged never sent (`abandoned`) is neither.
pub fn pending_payments(store: &Prefs) -> Result<(Vec<PendingPayment>, u64), LegacyError> {
    let Some(text) = store.text("pending_payments") else {
        return Ok((Vec::new(), 0));
    };
    // The file's own cap bounds the text; serde_json bounds the depth.
    let records: Vec<Value> =
        serde_json::from_str(text).map_err(|_| LegacyError::Malformed("pending payments"))?;
    let mut out = Vec::new();
    let mut unreadable = records.len().saturating_sub(MAX_PAYMENTS) as u64;
    for record in records.iter().take(MAX_PAYMENTS) {
        if record["abandoned"].as_bool() == Some(true) {
            continue;
        }
        match pending_payment(record) {
            Some(payment) => out.push(payment),
            None => unreadable += 1,
        }
    }
    Ok((out, unreadable))
}

fn pending_payment(record: &Value) -> Option<PendingPayment> {
    let text = |name: &str| {
        (record[name].as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    Some(PendingPayment {
        txid: text("txId").filter(|t| is_hex32(t))?,
        transaction: hex::decode(record["tx"].as_str()?)
            .ok()
            .filter(|tx| !tx.is_empty())?,
        payment_url: text("paymentUrl")?,
        merchant: text("merchantName").or_else(|| text("serviceName")),
        order_id: text("orderId"),
        created_ms: record["createdAt"].as_i64()?,
        fee_duffs: record["feeDuffs"].as_u64(),
        gift_card: record["giftCard"].as_bool().unwrap_or(false),
        watch_expired: record["watchExpired"].as_bool().unwrap_or(false),
    })
}

pub(crate) fn is_hex32(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// How far a username had got.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    /// Before the payment for it was sent.
    NotPaid,
    /// Paid; the identity is not there yet.
    Paid,
    /// The identity is there; a name, profile or request is not finished.
    Identity,
    /// The name waits for the masternodes' vote.
    Voting,
    /// A step this build does not know.
    Unknown,
}

/// A username registration that was not finished.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Registration {
    pub stage: Stage,
    pub username: Option<String>,
    pub second_username: Option<String>,
    /// The payment for it, as shown to users.
    pub asset_lock_txid: Option<String>,
    /// The invitation that pays for it: a link that holds a key.
    pub invitation: Option<Secret>,
}

/// The registration in progress in DataStore `platform-identity`, if one is.
pub fn registration(store: &Prefs) -> Option<Registration> {
    // `IdentityCreationState`, by name.
    let stage = match store.text("creation_state")? {
        "NONE" | "DONE" | "DONE_AND_DISMISS" => return None,
        "UPGRADING_WALLET" | "CREDIT_FUNDING_TX_CREATING" => Stage::NotPaid,
        "CREDIT_FUNDING_TX_SENDING"
        | "CREDIT_FUNDING_TX_SENT"
        | "CREDIT_FUNDING_TX_CONFIRMED"
        | "IDENTITY_REGISTERING" => Stage::Paid,
        "VOTING" => Stage::Voting,
        "IDENTITY_REGISTERED"
        | "PREORDER_REGISTERING"
        | "PREORDER_REGISTERED"
        | "PREORDER_SECONDARY_REGISTERING"
        | "PREORDER_SECONDARY_REGISTERED"
        | "USERNAME_REGISTERING"
        | "USERNAME_REGISTERED"
        | "USERNAME_SECONDARY_REGISTERING"
        | "USERNAME_SECONDARY_REGISTERED"
        | "DASHPAY_PROFILE_CREATING"
        | "DASHPAY_PROFILE_CREATED"
        | "REQUESTED_NAME_CHECKING"
        | "REQUESTED_NAME_CHECKED"
        | "REQUESTED_NAME_LINK_SAVING"
        | "REQUESTED_NAME_LINK_SAVED" => Stage::Identity,
        _ => Stage::Unknown,
    };
    let text = |name| store.text(name).map(str::to_owned);
    let asset_lock_txid = text("asset_lock_txid").filter(|t| is_hex32(t));
    Some(Registration {
        // The payment is written down before the step after it.
        stage: match stage {
            Stage::NotPaid if asset_lock_txid.is_some() => Stage::Paid,
            stage => stage,
        },
        username: text("username"),
        second_username: text("username_secondary"),
        asset_lock_txid,
        invitation: (store.bool("using_invite") == Some(true))
            .then(|| store.secret("invite_link").cloned())
            .flatten(),
    })
}

/// The invitation received and not used yet (DataStore `dashpay`): a link that holds a key.
pub fn received_invitation(store: &Prefs) -> Option<Secret> {
    store.secret("invitation_link").cloned()
}
