//! What a locked wallet answers (issue 139). While the open network's vault is locked, every command is
//! refused before it runs, but the ones [`ALLOWED`] lists with their reason. A new command is refused
//! until it is listed there.
//!
//! The page keeps its own, narrower list (`api/lockGate.ts`), so it asks for nothing else while it shows
//! the lock screen; this one holds whatever the page asks. A vault that is unlocked for mixing only, one
//! without a passphrase and a network without a vault are not locked.
//!
//! The wallet's data on disk is not encrypted (only the vault is): this is about the window, not the files.

use dw_vault::LockState;
use tauri::ipc::Invoke;
use tauri::{Manager, Runtime};

use crate::bridge::AppEvent;
use crate::error::{AppError, ErrorData, VaultCode};
use crate::state::AppState;

/// The commands a locked wallet answers, by why it does.
pub(crate) const ALLOWED: &[(&str, &[&str])] = &[
    (
        "the window itself: its start, its settings, its end and the project's own pages",
        &[
            "launch_info",
            "startup_mark",
            "ui_settings",
            "set_ui_settings",
            "open_releases_page",
            "open_project_link",
            "quit_app",
            "restart_app",
        ],
    ),
    (
        "opening and choosing a network, whose vault opens locked, and what is offered when its data can't be opened",
        &[
            "open_network",
            "active_network",
            "get_network_choice",
            "switch_network",
            "restore_available",
            "request_restore",
            "keep_current_files",
            "cancel_restore",
            "finish_without_platform",
            "recover_in_fresh_folder",
        ],
    ),
    (
        "the lock, and every way to open it",
        &[
            "lock_status",
            "lock",
            "auto_lock",
            "unlock",
            "unlock_mixing_only",
            "unlock_with_pin",
            "unlock_with_device",
            "unlock_with_biometrics",
            "quick_unlock_provider",
            "quick_unlock",
            "device_unlock_status",
            "device_unlock_pin_probe",
            "reset_pin_with_biometric",
        ],
    ),
    (
        "Forgot passphrase: the wallets' names to choose from, the phrase, and the new passphrase or PIN",
        &[
            "wallet_names",
            "check_mnemonic",
            "recover_with_mnemonic",
            "recover_with_pin",
            "recover_with_device",
        ],
    ),
    (
        "what the lock cut short: the lock's report, and the calls that end a flow, a grant, a draft or a Trezor's prompt",
        &[
            "last_lock_report",
            "leases",
            "dispatch_status",
            "end_flow",
            "revoke_grant",
            "draft_abandon",
            "close_draft",
            "trezor_cancel",
            "bitrefill_gift_card_cancel_sign_in",
        ],
    ),
    (
        "sync goes on: a chain reset under way starts it again even if the wallet locked meanwhile",
        &["start_spv"],
    ),
    (
        "links and the menus: a link is held until the unlock",
        &["take_links", "route_link", "shell_sync"],
    ),
    (
        "the lock screen's Receive and Scan to pay: the current address, its QR code, and what a scanned code is",
        &[
            "current_receive_address",
            "build_payment_uri",
            "qr_matrix",
            "scan_qr_image",
            "classify_address",
        ],
    ),
    (
        "the device's own functions, which know nothing of a wallet",
        &[
            "device_info",
            "device_haptic",
            "device_share",
            "device_set_status_bar",
            "device_open_maps",
            "device_notifications",
            "device_notify",
            "device_paste_text",
            "device_paste_hint",
            "device_paste_button",
            "device_copy_secret",
            "device_open_app_settings",
            "device_open_location_settings",
            "device_set_screen_bright",
            "device_locate",
            "device_uncover",
            "device_page_loaded",
            "device_set_texts",
        ],
    ),
    (
        "the self-test, in builds made for it only",
        &[
            "selftest_report",
            "selftest_checkpoint",
            "selftest_unlock",
            "selftest_link_routed",
            "ipc_bench_rows",
            "history_page_timed",
        ],
    ),
];

pub(crate) fn allowed(command: &str) -> bool {
    ALLOWED.iter().any(|(_, names)| names.contains(&command))
}

fn locked<R: Runtime>(app: &impl Manager<R>) -> bool {
    let Some(state) = app.try_state::<AppState>() else {
        return false;
    };
    #[cfg(test)]
    if state
        .lock_gate_off
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return false;
    }
    let session = state.session_for_lock();
    session.is_some_and(|session| session.vault().lock_state() == LockState::Locked)
}

/// `invoke`, or nothing when the wallet is locked and does not answer it: it is then refused, and its
/// command never ran.
pub(crate) fn admit<R: Runtime>(invoke: Invoke<R>) -> Option<Invoke<R>> {
    if allowed(invoke.message.command()) || !locked(invoke.message.webview_ref()) {
        return Some(invoke);
    }
    let refused =
        AppError::new(VaultCode::Locked, "the wallet is locked").with(ErrorData::LockGate);
    invoke.resolver.reject(refused);
    None
}

/// An event for the page. A locked wallet's keeps no amount and none of the news itself: the page reads
/// both again after the unlock.
pub(crate) fn event<R: Runtime>(app: &impl Manager<R>, mut event: AppEvent) -> AppEvent {
    let content = matches!(
        event,
        AppEvent::Balances { .. } | AppEvent::DashPayNews { .. }
    );
    if content && locked(app) {
        match &mut event {
            AppEvent::Balances { balances, .. } => *balances = None,
            AppEvent::DashPayNews { events, more, .. } => {
                *more = more.saturating_add(u32::try_from(events.len()).unwrap_or(u32::MAX));
                events.clear();
            }
            _ => {}
        }
    }
    event
}
