//! The look for an identity the wallet does not know, before a registration
//! pays for another.
//!
//! The same phrase can be in use in another app. A registration made there
//! while this app runs reaches this wallet as an asset lock paying one of its
//! registration keys, and nothing here looks for identities again before the
//! next bring-up. A restore can hold such a lock too, of an identity its
//! discovery did not reach.
//!
//! A lock names the identity it creates, so Platform is asked for that one
//! ([`RegistrationLib::find_identity`], a proved read that needs no key):
//!
//! - one exists: the seed's identities are searched again
//!   ([`RegistrationLib::search_identities`]), and one found that the wallet
//!   did not know is the answer. The registration is refused, with nothing
//!   paid.
//! - Platform did not answer, or the search could not run: nothing is paid
//!   either.
//! - none exists, or the search does not reach it: the registration goes on.
//!   The locks Platform used are then no possible lock of a step that lost its
//!   marker, so the funding gate passes over them ([`cleared`]).

use std::collections::HashSet;
use std::sync::Arc;

use dashcore::OutPoint;

use super::errors::{PlatformError, RegistrationError};
use super::registration_flow::{LockStatus, RegistrationLib};
use super::registration_ledger::Ledger;
use crate::{NetworkSession, WalletId};

/// An identity of the wallet's seed that it did not know, now stored; `None`
/// when a registration may pay for one. Reads Platform only for a registration
/// lock no row and no step of this install accounts for.
pub(super) async fn unknown_identity<L: RegistrationLib>(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &L,
) -> Result<Option<String>, PlatformError> {
    let ledger = Ledger::load(session, wallet, lib).await?;
    let locks: Vec<_> = ledger.unaccounted().cloned().collect();
    if locks.is_empty() {
        return Ok(None);
    }
    let mut exists = false;
    for lock in &locks {
        exists |= lib.find_identity(lock.outpoint).await?.is_some();
    }
    if exists {
        let known = lib.identities().await?;
        lib.search_identities().await?;
        let found = (lib.identities().await?.into_iter()).find(|id| !known.contains(id));
        if let Some((_, identity)) = found {
            tracing::info!(wallet_id = %wallet, "an identity made elsewhere from this phrase was found before a registration");
            return Ok(Some(identity));
        }
    }
    let used = (locks.iter()).filter(|l| l.status == LockStatus::Consumed);
    if session
        .platform
        .identity_checks
        .clear(wallet, used.map(|l| l.outpoint))
    {
        session.leases.refresh_funding(wallet).await;
    }
    Ok(None)
}

/// The used registration locks of `wallet` a look of this session passed:
/// [`unknown_identity`] found no identity of them the wallet can hold.
pub(super) fn cleared(session: &NetworkSession, wallet: WalletId) -> HashSet<OutPoint> {
    session.platform.identity_checks.cleared(wallet)
}

/// Why a start is refused when the look failed with `e`: what the user can do
/// is unlock the wallet, or try again.
pub(super) fn refusal(e: PlatformError) -> RegistrationError {
    match e {
        PlatformError::SignerUnavailable
        | PlatformError::Cancelled
        | PlatformError::WalletNotFound
        | PlatformError::Storage { .. } => e.into(),
        _ => RegistrationError::IdentityUnchecked,
    }
}
