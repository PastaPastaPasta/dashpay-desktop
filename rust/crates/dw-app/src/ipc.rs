//! The command manifest.
//!
//! Each domain module under `api/` declares its commands once, in one
//! [`commands!`] block. The block expands to:
//!
//! - the `#[tauri::command]` functions, each `async` and returning
//!   `Result<T, AppError>`;
//! - `NAMES` and `invoke`, the module's slice of the app's invoke handler
//!   (`api::invoke` dispatches on the command name);
//! - `specs()`, one [`CommandSpec`] per command: its arguments and result as
//!   ts-rs types, its doc comment and the engine facade methods it reaches.
//!
//! A block that starts with `#![cfg(..)]` compiles its functions and
//! registers them only under that condition; its specs are always there.
//!
//! `codegen` turns the specs into `apps/desktop/src/api/generated/commands.ts`,
//! so the TypeScript signature of every command comes from its Rust one, and
//! `coverage` checks the facade claims against the engine's sources.
//!
//! ```ignore
//! commands! {
//!     /// Balance buckets of one wallet known so far; `null` before its state is first read.
//!     #[facade("NetworkSession::balances")]
//!     fn balance(state, wallet_id: String) -> Option<Balances> {
//!         let id = parse_wallet_id(&wallet_id)?;
//!         Ok(state.session().await?.balances(&id)?.map(Balances::from))
//!     }
//! }
//! ```
//!
//! The first parameter names the `State<AppState>` binding; the others are
//! the IPC arguments, which the renderer passes in camelCase. Every command
//! is async: Tauri runs sync commands on the main thread, and no engine call
//! may block it. Its body runs boxed, so the future Tauri's handler builds on
//! the main thread is a few words, not the engine's state machine (#2094).

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use ts_rs::{Config, TS, TypeVisitor};

/// One command as the code generator and the coverage check see it.
pub struct CommandSpec {
    /// The IPC name (snake_case, as `invoke` sends it).
    pub name: &'static str,
    /// The Rust doc comment, one line per `///` line.
    pub docs: &'static [&'static str],
    /// Engine facade methods the command reaches, as `Type::method`.
    pub facade: &'static [&'static str],
    pub args: Vec<(&'static str, TypeSpec)>,
    /// The `Ok` type; every command rejects with `AppError`.
    pub ret: TypeSpec,
}

/// A Rust type crossing the IPC boundary, seen through ts-rs.
#[derive(Clone, Copy)]
pub struct TypeSpec {
    name: fn(&Config) -> String,
    export: fn(&Config, &mut Exports) -> Result<(), String>,
}

/// TypeScript identifier → file (relative to the generated directory) of
/// every named type a signature mentions.
pub type Imports = BTreeMap<String, PathBuf>;

/// What an export run has written so far.
#[derive(Default)]
pub struct Exports {
    /// The names signatures mention (`commands.ts` imports them).
    pub imports: Imports,
    /// Every named type reached, by output file, with its declaration and
    /// Rust name: ts-rs writes one file per TypeScript name, so two Rust
    /// types of one name would overwrite each other silently. (Distinct
    /// types may share a file when they declare the same thing, as ts-rs's
    /// `serde_json::Value` shadow does.)
    pub files: HashMap<PathBuf, (String, &'static str)>,
}

impl TypeSpec {
    pub fn of<T: TS + 'static>() -> Self {
        TypeSpec {
            name: T::name,
            export: export_with_imports::<T>,
        }
    }

    /// The type as written in a TypeScript signature (`Balances | null`).
    pub fn ts_name(&self, cfg: &Config) -> String {
        (self.name)(cfg)
    }

    /// Writes the type's declaration and its dependencies' into the
    /// config's directory, and records the names a signature must import.
    /// Fails when another Rust type already took one of the files.
    pub fn export(&self, cfg: &Config, exports: &mut Exports) -> Result<(), String> {
        (self.export)(cfg, exports)
    }
}

/// Exports `T` (and, through its generic arguments, the `X` of `Option<X>`
/// and `Vec<X>`) with all dependencies.
fn export_with_imports<T: TS + 'static>(cfg: &Config, exports: &mut Exports) -> Result<(), String> {
    struct Visit<'a> {
        cfg: &'a Config,
        exports: &'a mut Exports,
        /// Named types are recorded in `imports` only at the signature's level.
        top: bool,
        result: Result<(), String>,
    }
    impl TypeVisitor for Visit<'_> {
        fn visit<U: TS + 'static + ?Sized>(&mut self) {
            let Some(path) = U::output_path() else {
                // A wrapper (`Option`, `Vec`, `Box`): its arguments are what is named.
                U::visit_generics(self);
                return;
            };
            if self.top {
                self.exports
                    .imports
                    .insert(U::ident(self.cfg), path.clone());
            }
            let decl = U::decl(self.cfg);
            let rust = std::any::type_name::<U>();
            match self.exports.files.get(&path) {
                Some((seen, _)) if *seen == decl => return,
                Some((_, other)) => {
                    if self.result.is_ok() {
                        self.result =
                            Err(format!("{rust} and {other} are both {}", path.display()));
                    }
                    return;
                }
                None => {
                    self.exports.files.insert(path, (decl, rust));
                }
            }
            if self.result.is_ok() {
                self.result = U::export(self.cfg).map_err(|e| e.to_string());
            }
            let top = std::mem::replace(&mut self.top, false);
            U::visit_dependencies(self);
            self.top = top;
        }
    }
    let mut visit = Visit {
        cfg,
        exports,
        top: true,
        result: Ok(()),
    };
    visit.visit::<T>();
    visit.result
}

/// Commands allowed while the open network session's vault is `Locked` (#139).
/// Every other IPC command is refused at the IPC boundary with `vault.locked`
/// so code running in the webview cannot read wallet balances, history,
/// addresses, or contacts while the lock screen is shown.
pub(crate) const LOCKED_ALLOWED_COMMANDS: &[&str] = &[
    // App & window chrome / settings
    "launch_info",
    "startup_mark",
    "recent_notices",
    "ui_settings",
    "set_ui_settings",
    "open_releases_page",
    "open_project_link",
    "quit_app",
    "restart_app",
    // Network lifecycle & store-upgrade recovery
    "open_network",
    "close_network",
    "active_network",
    "get_network_choice",
    "existing_networks",
    "network_chosen",
    "switch_network",
    "restore_status",
    "restore_retry",
    "restore_network",
    "restore_available",
    "request_restore",
    "keep_current_files",
    "cancel_restore",
    "recover_in_fresh_folder",
    // Vault lock / unlock / recovery / PIN / device unlock / self-authenticating credential ops
    "lock_status",
    "lock",
    "auto_lock",
    "unlock",
    "unlock_mixing_only",
    "unlock_for",
    "authorize",
    "change_passphrase",
    "add_passphrase",
    "change_pin",
    "pin_to_passphrase",
    "device_to_pin",
    "enroll_biometric_unlock",
    "remove_biometric_unlock",
    "relock_pending",
    "last_lock_report",
    "quick_unlock_provider",
    "quick_unlock",
    "device_approval_eligible",
    "device_unlock_status",
    "device_unlock_pin_probe",
    "unlock_with_device",
    "unlock_with_biometrics",
    "unlock_with_pin",
    "reset_pin_with_biometric",
    "recover_with_device",
    "recover_with_pin",
    "check_mnemonic",
    "recover_with_mnemonic",
    "destroy_vault",
    // Lock report reconciliation & cleanup of actions cut short by lock
    "leases",
    "dispatch_status",
    "end_flow",
    "finish_without_platform",
    "revoke_grant",
    "draft_abandon",
    "close_draft",
    "bitrefill_gift_card_cancel_sign_in",
    // Forgot passphrase / tapped notification wallet-id lookup (balances redacted while locked)
    "list_wallets",
    // Shell links, stashed links & native menus
    "take_links",
    "route_link",
    "stashed_links",
    "open_stashed_link",
    "dismiss_stashed_link",
    "shell_sync",
    // Lock-screen receive QR & scan-to-pay intake (read no balances/history)
    "current_receive_address",
    "build_payment_uri",
    "qr_matrix",
    "scan_qr_image",
    "scan_qr_file",
    "screen_scan_mode",
    "scan_qr_screen",
    "cancel_screen_scan",
    "classify_address",
    // Sync resume after reset past lock
    "start_spv",
    // Device / OS chrome (no wallet content)
    "device_info",
    "device_haptic",
    "device_set_status_bar",
    "device_notifications",
    "device_notify",
    "device_paste_text",
    "device_paste_hint",
    "device_paste_button",
    "device_open_app_settings",
    "device_set_screen_bright",
    "device_uncover",
    "device_page_loaded",
    "device_set_texts",
    // Self-test harness (compiled only with `feature = "selftest"`)
    "selftest_report",
    "selftest_checkpoint",
    "selftest_unlock",
    "selftest_link_routed",
];

/// Refuses commands outside [`LOCKED_ALLOWED_COMMANDS`] with `vault.locked`
/// while the open session's vault is in `LockState::Locked` (#139).
pub(crate) fn check_locked_gate(
    command: &str,
    state: &crate::state::AppState,
) -> Result<(), crate::error::AppError> {
    if state.is_vault_locked() && !LOCKED_ALLOWED_COMMANDS.contains(&command) {
        return Err(crate::error::AppError::from(dw_vault::VaultError::Locked));
    }
    Ok(())
}

/// The size of what `f` returns.
#[cfg(test)]
pub(crate) fn output_size<A, R>(_: impl FnOnce(A) -> R) -> usize {
    std::mem::size_of::<R>()
}

/// See the module documentation.
macro_rules! commands {
    // `#![cfg(..)]` first in the block compiles the functions and registers
    // them only under that condition (the self-test's, E0-13 D17). The specs
    // stay, so the generated bindings are the same in every build.
    (#![cfg($cfg:meta)] $($commands:tt)*) => {
        $crate::ipc::commands!(@cfg($cfg) $($commands)*);
    };
    (@cfg($cfg:meta) $(
        $(#[doc = $doc:literal])*
        #[facade($($facade:literal),* $(,)?)]
        fn $name:ident($state:ident $(, $arg:ident : $ty:ty)* $(,)?) -> $ret:ty $body:block
    )*) => {
        $(
            $(#[doc = $doc])*
            #[cfg($cfg)]
            #[tauri::command]
            // The state handle counts too: a command of seven arguments has eight.
            #[allow(clippy::too_many_arguments)]
            pub async fn $name(
                $state: ::tauri::State<'_, $crate::state::AppState>,
                $($arg: $ty),*
            ) -> ::std::result::Result<$ret, $crate::error::AppError> {
                #[allow(clippy::too_many_arguments)]
                async fn command_body(
                    $state: ::tauri::State<'_, $crate::state::AppState>,
                    $($arg: $ty),*
                ) -> ::std::result::Result<$ret, $crate::error::AppError> {
                    $crate::ipc::check_locked_gate(stringify!($name), &$state)?;
                    let _ = &$state;
                    $body
                }
                // On the heap: Tauri's handler builds this future and moves
                // it into the async runtime on the thread that received the
                // request, Windows' 1 MiB main thread (#2094).
                ::std::boxed::Box::pin(command_body($state, $($arg),*)).await
            }
        )*

        /// The commands this module declares.
        pub(crate) const NAMES: &[&str] = &[$(stringify!($name)),*];

        /// The size of each command's future, which Tauri's handler builds
        /// and moves on the thread that received the request.
        #[cfg(all(test, $cfg))]
        pub(crate) fn future_sizes() -> Vec<(&'static str, usize)> {
            vec![$((
                stringify!($name),
                $crate::ipc::output_size(
                    |($state, $($arg,)*): (
                        ::tauri::State<'static, $crate::state::AppState>,
                        $($ty,)*
                    )| $name($state, $($arg),*),
                ),
            )),*]
        }

        /// Without the condition no command is compiled.
        #[cfg(all(test, not($cfg)))]
        pub(crate) fn future_sizes() -> Vec<(&'static str, usize)> {
            Vec::new()
        }

        /// Runs one of [`NAMES`]; `false` for any other command.
        #[cfg($cfg)]
        pub(crate) fn invoke<R: ::tauri::Runtime>(invoke: ::tauri::ipc::Invoke<R>) -> bool {
            let handler: fn(::tauri::ipc::Invoke<R>) -> bool =
                ::tauri::generate_handler![$($name),*];
            handler(invoke)
        }

        /// Without the condition none of [`NAMES`] is registered: `false`,
        /// Tauri's "command not found".
        #[cfg(not($cfg))]
        pub(crate) fn invoke<R: ::tauri::Runtime>(_: ::tauri::ipc::Invoke<R>) -> bool {
            false
        }

        /// What `codegen` and `coverage` read.
        pub(crate) fn specs() -> Vec<$crate::ipc::CommandSpec> {
            vec![$(
                $crate::ipc::CommandSpec {
                    name: stringify!($name),
                    docs: &[$($doc),*],
                    facade: &[$($facade),*],
                    args: vec![$((stringify!($arg), $crate::ipc::TypeSpec::of::<$ty>())),*],
                    ret: $crate::ipc::TypeSpec::of::<$ret>(),
                }
            ),*]
        }
    };
    ($($commands:tt)*) => {
        $crate::ipc::commands!(@cfg(all()) $($commands)*);
    };
}

pub(crate) use commands;
