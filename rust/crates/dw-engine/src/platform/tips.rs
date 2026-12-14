use std::sync::Arc;

use dpp::identity::accessors::IdentityGettersV0;
use dpp::identity::identity_public_key::accessors::v0::IdentityPublicKeyGettersV0;
use dpp::identity::identity_public_key::methods::hash::IdentityPublicKeyHashMethodsV0;
use dpp::identity::{Identity, KeyType, Purpose, SecurityLevel};
use dpp::platform_value::Value;
use platform_wallet::{
    PlatformWallet, ProfilePaymentAddressKind as Kind, profile_payment_address_from_string,
    profile_payment_address_to_string,
};
use serde::{Deserialize, Serialize};

use super::contacts_model::identifier;
use super::dashpay::DashPay;
use super::errors::{PlatformError, ProfileError, ShieldedError};
use super::profiles::{self, ProfileDocument, ProfileProperties, ProfileSchema};
use super::requests::{RequestNet, SdkRequests};
#[cfg(test)]
use super::runtime::guard;
use super::shielded::{ShieldedSpendOutcome, ShieldedSpendQuote};
use super::shielded_pool as pool;
use super::{platform_moves, trust};
use crate::bounded_read::{bounded_unaborted, interactive, read_budget};
use crate::{NetworkSession, WalletId};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TipKind {
    Core,
    Platform,
    Shielded,
}

impl TipKind {
    fn field(self) -> Kind {
        match self {
            Self::Core => Kind::Core,
            Self::Platform => Kind::Platform,
            Self::Shielded => Kind::Shielded,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TipAddresses {
    pub revision: String,
    pub core: Option<String>,
    pub platform: Option<String>,
    pub shielded: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TipChange {
    pub revision: String,
    pub kind: TipKind,
    pub address: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TipBalance {
    pub address: String,
    pub spendable: u64,
    pub pending: bool,
    pub quote: Option<ShieldedSpendQuote>,
}

fn revision(current: Option<&ProfileDocument>) -> String {
    current
        .map(|doc| format!("{}:{}", hex::encode(doc.id.as_bytes()), doc.revision))
        .unwrap_or_default()
}

pub(super) fn addresses(
    current: Option<&ProfileDocument>,
    network: dashcore::Network,
) -> TipAddresses {
    let read = |kind: Kind| {
        let bytes = current?
            .properties
            .get(kind.property_name())?
            .as_bytes_slice()
            .ok()?;
        profile_payment_address_to_string(kind, bytes, network)
    };
    TipAddresses {
        revision: revision(current),
        core: read(Kind::Core),
        platform: read(Kind::Platform),
        shielded: read(Kind::Shielded),
    }
}

pub(super) const PAYMENT_FIELDS: [Kind; 3] = [Kind::Core, Kind::Platform, Kind::Shielded];

pub(super) fn supported(schema: Option<&ProfileSchema>) -> Result<(), PlatformError> {
    profiles::check_contract(schema)?;
    if !schema.is_some_and(|s| {
        PAYMENT_FIELDS
            .iter()
            .all(|k| s.contains_key(k.property_name()))
    }) {
        return Err(ProfileError::UnsupportedContract.into());
    }
    Ok(())
}

pub(super) fn tip_key(
    session: &NetworkSession,
    wallet: WalletId,
    index: u32,
    me: &Identity,
) -> Result<[u8; 43], PlatformError> {
    let (hash, address) = session.vault.shielded_tip_address(&wallet.0, index)?;
    if !me.public_keys().values().any(|k| {
        k.key_type() == KeyType::ECDSA_SECP256K1
            && k.purpose() == Purpose::AUTHENTICATION
            && k.security_level() == SecurityLevel::MASTER
            && k.public_key_hash().ok() == Some(hash)
    }) {
        return Err(PlatformError::SeedMismatch);
    }
    Ok(address)
}

impl TipChange {
    pub(super) async fn apply(
        &self,
        session: &Arc<NetworkSession>,
        wallet: &PlatformWallet,
        wallet_id: WalletId,
        owner: (u32, &Identity),
        current: Option<&ProfileDocument>,
        schema: Option<&ProfileSchema>,
    ) -> Result<ProfileProperties, PlatformError> {
        supported(schema)?;
        if self.revision != revision(current) {
            return Err(ProfileError::Conflict {
                current: current
                    .and_then(|doc| profiles::shown(&doc.properties))
                    .map(Box::new),
            }
            .into());
        }
        let mut properties = current.map(|d| d.properties.clone()).unwrap_or_default();
        let field = self.kind.field();
        if let Some(address) = &self.address {
            let network = session.vault.network();
            let bytes =
                profile_payment_address_from_string(field, address, network).map_err(|_| {
                    PlatformError::InvalidArgument {
                        detail: "invalid tip address".into(),
                    }
                })?;
            let own = match self.kind {
                TipKind::Core => {
                    session
                        .current_receiving_address(wallet_id, &Default::default())
                        .await?
                        .to_string()
                        == *address
                }
                TipKind::Platform => {
                    platform_moves::address_sends_open(network)?;
                    platform_moves::next_receive_address(session, wallet, network)
                        .await?
                        .address
                        == *address
                }
                TipKind::Shielded => {
                    pool::session_keyset_closed(session).map_err(|_| PlatformError::Unavailable)?;
                    let expected = tip_key(session, wallet_id, owner.0, owner.1)?;
                    let account = platform_wallet::shielded_identity_account_index(owner.0)?;
                    bytes == expected
                        && wallet.shielded_default_address(account).await == Some(expected)
                }
            };
            if !own {
                return Err(PlatformError::InvalidArgument {
                    detail: "receive address changed".into(),
                });
            }
            properties.insert(field.property_name().into(), Value::Bytes(bytes));
        } else {
            properties.remove(field.property_name());
        }
        Ok(properties)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TipBinding {
    pub identity: String,
    pub username: Option<String>,
}

impl TipBinding {
    pub(super) async fn resolve(
        &self,
        session: &NetworkSession,
        net: &SdkRequests,
    ) -> Result<TipAddresses, PlatformError> {
        let id = identifier(&self.identity).map_err(profiles::platform)?;
        if let Some(name) = &self.username {
            session.verify_tip_name(name, id).await?;
        }
        supported(net.profile_schema().await?.as_ref())?;
        let (doc, scope) = trust::scoped(net.profile_document(id)).await;
        let doc = doc?;
        if !scope.verified() {
            return Err(PlatformError::ProofInvalid);
        }
        Ok(addresses(doc.as_ref(), session.vault.network()))
    }
}

impl DashPay {
    /// Live profile payment addresses. When a name was selected, also prove it still belongs to this identity.
    pub async fn tip_addresses(
        &self,
        identity: String,
        username: Option<String>,
    ) -> Result<TipAddresses, PlatformError> {
        let read = self.on_wallet(move |session, manager, _| async move {
            TipBinding { identity, username }
                .resolve(&session, &SdkRequests(manager.sdk_arc()))
                .await
        });
        interactive(read_budget(&self.session), read).await
    }

    pub async fn update_tip_address(
        &self,
        identity: String,
        change: TipChange,
        grant: String,
    ) -> Result<(), PlatformError> {
        let id = self.wallet_id();
        self.on_wallet(move |session, manager, wallet| async move {
            let net = SdkRequests(manager.sdk_arc());
            profiles::update(&net, &session, &wallet, (id, &identity), change, grant).await
        })
        .await
    }

    /// The identity's dedicated tip address and what can be collected in one
    /// transfer, within `READ_BUDGET` (`platform.timeout`). The pool's task
    /// is not aborted past it: its first call may bind the wallet's
    /// shielded accounts in the library, which must run to its end.
    pub async fn tip_balance(&self, identity: String) -> Result<TipBalance, ShieldedError> {
        let read = pool::on_pool_keyset(
            &self.session,
            self.wallet_id,
            move |_session, mut lib| async move {
                #[cfg(test)]
                let held = guard(&_session.platform.hold_tip_balance).take();
                #[cfg(test)]
                if let Some(held) = &held {
                    held.mark_reached();
                    held.release.notified().await;
                }
                let read = async {
                    let address = lib.select_tip_account(&identity).await?;
                    let (spendable, quote) = pool::collection_quote(&lib).await?;
                    let pending = lib.pending_spend().await?;
                    Ok(TipBalance {
                        pending,
                        address,
                        spendable,
                        quote,
                    })
                };
                let answer = read.await;
                #[cfg(test)]
                if let Some(held) = held {
                    held.done.store(true, std::sync::atomic::Ordering::SeqCst);
                }
                answer
            },
        );
        bounded_unaborted(read_budget(&self.session), read).await
    }

    /// Sweep to account zero only. The destination never comes from the renderer.
    pub async fn collect_tips(
        &self,
        identity: String,
        credits: u64,
        grant: String,
        confirm_unrecorded: bool,
    ) -> Result<ShieldedSpendOutcome, ShieldedError> {
        let wallet = self.wallet_id();
        pool::on_pool_signing_keyset(&self.session, wallet, move |session, mut lib| async move {
            let to = pool::receive_address(&lib).await?.address;
            lib.select_tip_account(&identity).await?;
            pool::send(
                &session,
                wallet,
                &lib,
                (&to, credits),
                None,
                &grant,
                crate::platform::ShieldedSendOptions {
                    confirm_unrecorded,
                    tip: false,
                },
            )
            .await
        })
        .await
    }
}
