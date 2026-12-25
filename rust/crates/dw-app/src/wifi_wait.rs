//! "Wait for Wi-Fi": a restore's download, held back while the phone's
//! connection may charge for data. The wait outlives the app: a mark in the
//! data root holds SPV off at every open, until the connection is free, or
//! the user starts the download anyway. A computer's connection is never
//! asked about, so nothing waits there.

use std::io;
use std::path::Path;
use std::sync::Arc;

use dw_engine::NetworkSession;

use crate::error::{AppCode, AppError};
use crate::shell::device::DeviceError;
use crate::state::AppState;

const MARK: &str = "sync-waits-for-wifi";

pub(crate) fn waits(root: &Path) -> bool {
    root.join(MARK).exists()
}

pub(crate) fn begin(root: &Path) -> io::Result<()> {
    dw_fs::create_owned_file(root, Path::new(MARK))
}

/// A mark that stays would hold the next open's download back.
pub(crate) fn end(root: &Path) -> io::Result<()> {
    match std::fs::remove_file(root.join(MARK)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Refuses, before anything moves, a payment that needs Dash moved to the Dash
/// wallet first: with SPV off the wallet never sees it come in.
pub(crate) fn refuse_payment(state: &AppState) -> Result<(), AppError> {
    if waits(&state.data_root) {
        return Err(AppError::app(
            AppCode::SyncWaitsForWifi,
            "the sync this payment needs waits for Wi-Fi",
        ));
    }
    Ok(())
}

/// Whether the connection charges for nothing. A phone that cannot say may
/// charge; a computer is not asked.
pub(crate) async fn is_free(state: &AppState) -> bool {
    let device = state.shell.device();
    let metered = tauri::async_runtime::spawn_blocking(move || device.metered()).await;
    matches!(metered, Ok(Ok(false) | Err(DeviceError::Unsupported)))
}

/// Whether SPV stays off now. A wait whose connection is free is over; one
/// that goes on is watched until it is.
pub(crate) async fn holds(state: &AppState) -> bool {
    if !waits(&state.data_root) {
        return false;
    }
    if !is_free(state).await {
        #[cfg(mobile)]
        crate::shell::mobile::watch_for_wifi();
        return true;
    }
    if let Err(e) = end(&state.data_root) {
        tracing::warn!(error = %e, "the wait for Wi-Fi was not ended");
    }
    false
}

/// Whether SPV stays off as `session` holds no wallet yet and the connection
/// may charge for data: the user has not been asked, and the chain without a
/// wallet is hundreds of megabytes. [`wallet_added`] starts it.
pub(crate) async fn awaits_a_wallet(state: &AppState, session: &Arc<NetworkSession>) -> bool {
    let none = session.wallet_load_states().is_ok_and(|w| w.is_empty());
    let awaits = none && !is_free(state).await;
    let network = awaits.then(|| session.network().dir_name());
    *awaiting(state) = network;
    awaits
}

fn awaiting(state: &AppState) -> std::sync::MutexGuard<'_, Option<String>> {
    let network = state.sync_awaits_a_wallet.lock();
    network.unwrap_or_else(|e| e.into_inner())
}

/// `network` has a wallet: starts the SPV that waited for one, unless the
/// user has it wait for Wi-Fi. That answer may come while this starts it.
pub(crate) async fn wallet_added(state: &AppState, network: &str) -> Result<(), AppError> {
    let awaited = awaiting(state).take_if(|awaited| *awaited == *network);
    if awaited.is_none() || waits(&state.data_root) {
        return Ok(());
    }
    let session = state.session().await?;
    if session.network().dir_name() != network {
        return Ok(());
    }
    session.start_spv().await?;
    // The connection first: an answer that ends the wait meanwhile counts.
    if !is_free(state).await && waits(&state.data_root) {
        session.stop_spv().await?;
    }
    Ok(())
}

/// Starts the download: the connection is free, or the user wants it now. The
/// mark is gone when the start is announced; one that fails is tried again.
pub(crate) async fn start(state: &AppState) -> Result<(), AppError> {
    let session = state.session().await?;
    let waited = waits(&state.data_root);
    let ended = end(&state.data_root);
    if let Err(e) = session.start_spv().await {
        if waited {
            if let Err(e) = begin(&state.data_root) {
                tracing::warn!(error = %e, "the wait for Wi-Fi was not kept");
            }
            #[cfg(mobile)]
            crate::shell::mobile::watch_for_wifi();
        }
        return Err(e.into());
    }
    Ok(ended.map_err(dw_engine::EngineError::from)?)
}
