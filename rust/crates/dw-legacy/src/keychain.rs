//! What the official iOS wallet keeps in the keychain: which item an account name stands for,
//! and the values that are not plain text.

use serde_json::Value;

use crate::android::is_hex32;
use crate::{LegacyError, Network, Secret};

/// The keychain service of 9.x (SwiftDashSDK).
pub const SDK_SERVICE: &str = "org.dashfoundation.wallet";
/// The keychain service of DashSync, which 9.x still keeps the PIN in.
pub const DASHSYNC_SERVICE: &str = "org.dashfoundation.dash";

/// A masternode key's role. The two the old app has no use for are not listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MasternodeRole {
    Owner,
    Voting,
    Operator,
    Payout,
}

/// An item of the old app, by its account name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Item {
    /// A phrase; `wallet_id` is 64 lower-case hex digits, one id per network.
    Phrase { wallet_id: String },
    /// A phrase's name and birth height ([`metadata`]).
    Metadata { wallet_id: String },
    MasternodeKey {
        network: Network,
        pro_tx_hash: String,
        role: MasternodeRole,
    },
    /// An invitation not used yet; `None`: received before there was a wallet.
    Invitation {
        network: Network,
        wallet_id: Option<String>,
    },
    /// A phrase in DashSync's layout, under DashSync's own id.
    DashSyncPhrase { id: String },
    /// The ids of a chain's wallets ([`crate::chain_list`]).
    ChainList { chain: String },
    /// When a DashSync wallet was made ([`creation_time`]).
    CreationTime { id: String },
}

/// Longest account name looked at.
const MAX_ACCOUNT: usize = 256;

fn network(number: &str) -> Option<Network> {
    match number {
        "0" => Some(Network::Mainnet),
        "1" => Some(Network::Testnet),
        _ => None,
    }
}

fn hex32(text: &str) -> Option<String> {
    is_hex32(text).then(|| text.to_owned())
}

/// The item of `account` in `service`; `None` for everything the import has no use for.
pub fn item(service: &str, account: &str) -> Option<Item> {
    if account.len() > MAX_ACCOUNT {
        return None;
    }
    let id = |prefix| {
        (account.strip_prefix(prefix))
            .filter(|id: &&str| !id.is_empty())
            .map(str::to_owned)
    };
    match service {
        SDK_SERVICE => {
            if let Some(id) = account.strip_prefix("wallet.mnemonic.") {
                return hex32(id).map(|wallet_id| Item::Phrase { wallet_id });
            }
            if let Some(id) = account.strip_prefix("wallet.metadata.") {
                return hex32(id).map(|wallet_id| Item::Metadata { wallet_id });
            }
            if let Some(rest) = account.strip_prefix("masternode.") {
                let mut parts = rest.split('.');
                let (net, hash, role) = (parts.next()?, parts.next()?, parts.next()?);
                return Some(Item::MasternodeKey {
                    network: network(net).filter(|_| parts.next().is_none())?,
                    pro_tx_hash: hex32(hash)?,
                    role: match role {
                        "0" => MasternodeRole::Owner,
                        "1" => MasternodeRole::Voting,
                        "2" => MasternodeRole::Operator,
                        "4" => MasternodeRole::Payout,
                        _ => return None,
                    },
                });
            }
            let (net, wallet) = account
                .strip_prefix("invitation.pending.")?
                .split_once('.')?;
            Some(Item::Invitation {
                network: network(net)?,
                wallet_id: match wallet {
                    "unbound" => None,
                    id => Some(hex32(id)?),
                },
            })
        }
        DASHSYNC_SERVICE => id("WALLET_MNEMONIC_KEY_")
            .map(|id| Item::DashSyncPhrase { id })
            .or_else(|| id("CHAIN_WALLETS_KEY_").map(|chain| Item::ChainList { chain }))
            .or_else(|| id("WALLET_CREATION_TIME_KEY_").map(|id| Item::CreationTime { id })),
        _ => None,
    }
}

/// What 9.x keeps about a wallet beside its phrase.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Metadata {
    pub name: Option<String>,
    pub birth_height: Option<u32>,
}

/// Longest [`metadata`] value read.
const MAX_METADATA: usize = 64 * 1024;

pub fn metadata(value: &[u8]) -> Result<Metadata, LegacyError> {
    if value.len() > MAX_METADATA {
        return Err(LegacyError::TooLarge("wallet metadata"));
    }
    let bad = LegacyError::Malformed("wallet metadata");
    let json: Value = serde_json::from_slice(value).map_err(|_| bad.clone())?;
    let fields = json.as_object().ok_or(bad)?;
    let name = fields.get("name").and_then(Value::as_str).map(str::trim);
    Ok(Metadata {
        name: name.filter(|n| !n.is_empty()).map(str::to_owned),
        birth_height: (fields.get("birthHeight"))
            .and_then(Value::as_u64)
            .and_then(|h| h.try_into().ok()),
    })
}

/// DashSync's `BIP39_CREATION_TIME`, 4 March 2015: no wallet is older, and it is what DashSync
/// itself takes for one of unknown age.
pub const DASHSYNC_EPOCH: u64 = 1_425_492_298;
/// Seconds from 1970 to 2001, where Apple's reference date is.
const REFERENCE_DATE: f64 = 978_307_200.0;

/// When a DashSync wallet was made, in seconds since 1970; `None`: not known.
///
/// The value is a double, and its zero point depends on the version that wrote it: 2001 in the
/// first ones, 1970 since. DashSync's own rule tells them apart: under [`DASHSYNC_EPOCH`] it can
/// only be the first. Read the other way, a wallet of 2020 would be from 2051 and its scan would
/// start after all its payments.
pub fn creation_time(value: &[u8]) -> Option<u64> {
    let stored = f64::from_le_bytes(value.try_into().ok()?);
    if !stored.is_finite() || stored <= 0.0 {
        return None;
    }
    let seconds = if stored < DASHSYNC_EPOCH as f64 {
        stored + REFERENCE_DATE
    } else {
        stored
    };
    // A cast from a float saturates.
    Some((seconds as u64).max(DASHSYNC_EPOCH))
}

/// One of the old app's keychain numbers: 8 bytes, little endian.
pub fn number(value: &[u8]) -> Option<i64> {
    value.try_into().ok().map(i64::from_le_bytes)
}

/// Longest phrase read: 24 of the longest words of any list are under half of it.
const MAX_PHRASE: usize = 1024;

/// A phrase item's words, with one space between them.
pub fn phrase(value: Secret) -> Result<Secret, LegacyError> {
    const BAD: LegacyError = LegacyError::Malformed("phrase");
    if value.expose().len() > MAX_PHRASE {
        return Err(LegacyError::TooLarge("phrase"));
    }
    let text = value.text().ok_or(BAD)?;
    // Never longer than the text, so the buffer is not moved and a copy left behind.
    let mut words = zeroize::Zeroizing::new(Vec::with_capacity(text.len()));
    let mut count = 0;
    // Japanese phrases are written with U+3000 between words.
    for word in text.split_whitespace() {
        if count > 0 {
            words.push(b' ');
        }
        words.extend_from_slice(word.as_bytes());
        count += 1;
    }
    if !matches!(count, 12 | 15 | 18 | 21 | 24) {
        return Err(BAD);
    }
    Ok(Secret::from(words))
}
