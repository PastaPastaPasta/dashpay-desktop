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
//! - one exists that the search does not reach: the registration stops once,
//!   with nothing paid, so the user knows a new one costs again. Asked for
//!   again in this session, it goes on.
//! - none exists: the registration goes on.
//!
//! The other way an identity turns up is a bring-up that finds it while a
//! registration waits. One started in a wallet that had none stops then too
//! ([`overtaken`]). One found before the start, with the user already past the
//! screen that would have shown it, stops the start once ([`known_elsewhere`]).
//!
//! When it goes on, the locks Platform used are no possible lock of a step
//! that lost its marker, so the funding gate passes over them ([`cleared`]).

use std::collections::HashSet;
use std::sync::Arc;

use dashcore::OutPoint;
use dw_appdb::AppDb;

use super::errors::{PlatformError, RegistrationError};
use super::registration_flow::{LockStatus, RegistrationLib};
use super::registration_ledger::Ledger;
use super::restored_locks;
use crate::{NetworkSession, WalletId};

/// The mark of a registration started in a wallet with no identity, in the
/// wallet's local scope of `app.sqlite`, by draft. Drafts are never reused.
const FIRST_PREFIX: &str = "registration.first.";

/// What the look came to, short of an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Look {
    /// A registration may pay.
    Clear,
    /// An identity of the seed that the wallet did not know is stored now.
    Found,
    /// One exists that the wallet cannot find; said once a session.
    OutOfReach,
}

/// Looks for an identity the wallet does not know. Reads Platform only for a
/// registration lock no row and no step of this install accounts for, and that
/// no look of this session passed.
pub(super) async fn unknown_identity<L: RegistrationLib>(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &L,
) -> Result<Look, PlatformError> {
    let ledger = Ledger::load(session, wallet, lib).await?;
    let checks = &session.platform.identity_checks;
    let passed = checks.cleared(wallet);
    let locks: Vec<_> = (ledger.unaccounted())
        .filter(|l| !passed.contains(&l.outpoint))
        .collect();
    let mut made = Vec::new();
    for lock in &locks {
        if lib.find_identity(lock.outpoint).await?.is_some() {
            made.push(lock.outpoint);
        }
    }
    if !made.is_empty() {
        let searched = lib.search_identities().await;
        // First: a search that failed later on has stored what it found, and
        // the next look would take that for an identity already known.
        let known = ledger.identities();
        if (lib.identities().await?.iter()).any(|id| !known.contains(id)) {
            tracing::info!(wallet_id = %wallet, "an identity made elsewhere from this phrase was found before a registration");
            return Ok(Look::Found);
        }
        searched?;
        if checks.tell(wallet, made.iter().copied()) {
            tracing::info!(wallet_id = %wallet, "an identity made from this phrase is out of the search's reach");
            return Ok(Look::OutOfReach);
        }
        // An identity's lock is used, whether or not that was read here.
        for at in &made {
            restored_locks::record_used(session, wallet, *at).await;
        }
    }
    let used = (locks.iter())
        .filter(|l| l.status == LockStatus::Consumed)
        .map(|l| l.outpoint);
    if checks.clear(wallet, used.chain(made)) {
        session.leases.refresh_funding(wallet).await;
    }
    Ok(Look::Clear)
}

/// Whether the wallet holds an identity made elsewhere that no start of this
/// session was stopped at yet: a bring-up may have found it after the user
/// chose to register, and only a start asked for again pays for another.
pub(super) fn known_elsewhere(session: &NetworkSession, wallet: WalletId, ledger: &Ledger) -> bool {
    let made = ledger.identities_made_elsewhere().map(str::to_owned);
    (session.platform.identity_checks).tell_of(wallet, made)
}

/// Remembers that registration `draft` was started in a wallet with no
/// identity. Called in the job that inserts its row.
pub(super) fn started_with_none(
    db: &AppDb,
    wallet: WalletId,
    draft: i64,
) -> Result<(), PlatformError> {
    let scope = dw_appdb::local_scope(&wallet.to_string());
    db.set_setting(&scope, &format!("{FIRST_PREFIX}{draft}"), Some("1"))
        .map_err(super::registration_flow::db_error)
}

/// Whether registration `draft`, not paid for yet, was to make the wallet's
/// first identity, and the wallet has got one since that no registration here
/// made: a bring-up or a search found it.
pub(super) async fn overtaken<L: RegistrationLib>(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &L,
    draft: i64,
) -> Result<bool, PlatformError> {
    let ledger = Ledger::load(session, wallet, lib).await?;
    if ledger.identities_made_elsewhere().next().is_none() {
        return Ok(false);
    }
    let scope = dw_appdb::local_scope(&wallet.to_string());
    let first = session
        .appdb_op(move |db| db.setting(&scope, &format!("{FIRST_PREFIX}{draft}")))
        .await
        .map_err(PlatformError::from)?;
    Ok(first.is_some())
}

/// The used registration locks of `wallet` a look of this session passed:
/// [`unknown_identity`] found no identity of them the wallet can hold, and the
/// user went on.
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
