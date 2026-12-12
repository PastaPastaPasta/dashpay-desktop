//! The shell's own lock (a phone's Auto-Lock and its return) and the signing window's end when the
//! app leaves or the machine sleeps. Both reach the vault through
//! [`AppState::session_for_lock`], so a command holding the session slot never makes them wait or
//! give up, and the lock fails closed ([`away::lock_closed`]).

use std::sync::Arc;

use dw_engine::NetworkSession;
use tauri::{AppHandle, Manager, Runtime};

use super::away;
use crate::error::AppError;
use crate::state::AppState;

/// Ends the signing window of the active session's vault now.
pub(crate) fn end_signing_window(state: &AppState) {
    if let Some(session) = state.session_for_lock() {
        session.vault().end_signing_window();
    }
}

fn reads_unlocked(vault: &dw_vault::Vault) -> bool {
    let status = vault.status();
    status.encrypted
        && matches!(
            status.state,
            dw_vault::LockState::Unlocked | dw_vault::LockState::UnlockedMixingOnly
        )
}

/// Locks the active session's vault for Auto-Lock; whether it reads locked after (`true` with no
/// vault to lock). The engine's auto-lock runs first: it keeps the key for mixing toward a target,
/// revokes the leases and emits the lock. If it fails, or the vault does not read locked within
/// [`away::ENGINE_LOCK_WITHIN`], the vault locks itself (fully, mixing included). The engine's
/// drain finishes in the background; what follows a lock (WalletConnect's relay, gift-card
/// sign-ins) starts once the vault reads locked, not after that drain.
pub(crate) async fn lock_fail_closed<R: Runtime>(app: &AppHandle<R>, why: &str) -> bool {
    lock_using(app, why, away::ENGINE_LOCK_WITHIN, |session| async move {
        session.auto_lock_vault().await?;
        Ok(())
    })
    .await
}

/// [`lock_fail_closed`] with the engine's lock and its bound given (tests).
async fn lock_using<R: Runtime, F>(
    app: &AppHandle<R>,
    why: &str,
    within: std::time::Duration,
    engine_lock: impl FnOnce(Arc<NetworkSession>) -> F,
) -> bool
where
    F: std::future::Future<Output = Result<(), AppError>> + Send + 'static,
{
    let Some(state) = app.try_state::<AppState>() else {
        return true;
    };
    let Some(session) = state.session_for_lock() else {
        return true;
    };
    let vault = session.vault().clone();
    if !reads_unlocked(&vault) {
        return true;
    }
    let started = std::time::Instant::now();
    let why = why.to_owned();
    let engine = {
        let why = why.clone();
        let locking = engine_lock(session);
        async move {
            match locking.await {
                Ok(()) => eprintln!(
                    "dw-lifecycle: lock finished in {} ms ({why})",
                    started.elapsed().as_millis()
                ),
                Err(e) => eprintln!("dw-lifecycle: lock failed ({why}): {:?}", e.code),
            }
        }
    };
    let here = {
        let (vault, why) = (vault.clone(), why.clone());
        move || {
            eprintln!("dw-lifecycle: the vault locks itself ({why})");
            vault.lock();
        }
    };
    let locked = away::lock_closed(engine, move || !reads_unlocked(&vault), here, within).await;
    // Not after the engine's drain, which can take half a minute (a shielded pass in flight).
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(state) = app.try_state::<AppState>() {
            crate::api::vault::after_lock(&state).await;
        }
    });
    if locked {
        eprintln!(
            "dw-lifecycle: vault reads locked after {} ms ({why})",
            started.elapsed().as_millis()
        );
    } else {
        eprintln!("dw-lifecycle: vault still reads unlocked ({why})");
    }
    locked
}

#[cfg(test)]
#[path = "vault_lock_tests.rs"]
mod tests;
