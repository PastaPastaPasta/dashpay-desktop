//! The identity locks a restore from the phrase finds: an asset lock an
//! earlier install sent for a top-up or a registration (this app's or an
//! official mobile app's, whose locks pay the same keys) and whose Platform
//! step is not known to have run.
//!
//! - **Accounts.** A top-up of identity `i` pays a key of the account
//!   `IdentityTopUp { i }`, which no wallet has before its first top-up: the
//!   path is hardened, so it needs the seed. [`adopt_accounts`] gives the
//!   wallet the account of each of its identities as soon as the vault
//!   answers without a prompt: when a bring-up or a discovery found them, at
//!   the unlock after it, and before a list of pending top-ups. The account
//!   is added without key-wallet's rewind of the scan to the wallet's birth:
//!   it holds no coins, and a lock paying it spends the wallet's own, so the
//!   scan finds the lock with or without the account.
//! - **Locks.** [`track_found`] therefore reads the transactions the scan
//!   already stored: each asset lock in a ChainLocked block whose credit
//!   output pays one of those accounts, and that the library does not track,
//!   is tracked `RecoveredFromChain`, as the library tracks a lock of an
//!   account the wallet had during the scan. Nothing is downloaded, and a
//!   lock scanned later is the library's to find.
//! - **Checks.** A restored lock was most likely applied long ago, so it is
//!   neither listed nor in the way until Platform's proved state says it is
//!   unused ([`check_next`], one read at a time, no signature). An unused
//!   top-up then pends on its identity; an unused registration gets its row,
//!   as "Finish transfers" gives it one. One proved used is recorded for
//!   good and never read again.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use dashcore::blockdata::transaction::special_transaction::TransactionPayload;
use dashcore::{Address, OutPoint, Transaction, TxOut};
use dpp::identity::state_transition::asset_lock_proof::chain::ChainAssetLockProof;
use dpp::prelude::AssetLockProof;
use key_wallet::account::AccountType;
use key_wallet::bip32::ExtendedPubKey;
use key_wallet::managed_account::managed_account_trait::ManagedAccountTrait;
use key_wallet::managed_account::managed_core_keys_account::ManagedCoreKeysAccount;
use key_wallet::transaction_checking::TransactionContext;
use key_wallet::{Network, Wallet};
use platform_wallet::changeset::{
    AccountAddressPoolEntry, AccountRegistrationEntry, AssetLockChangeSet, PlatformWalletChangeSet,
    PlatformWalletPersistence,
};
use platform_wallet::{
    AssetLockFundingType, AssetLockStatus, PlatformWalletInfo, TrackedAssetLock,
};

use super::bringup::unattended_scan_key;
use super::errors::PlatformError;
use super::registration;
use super::registration_flow::PwLib;
use super::topup::{self, TopUpLib};
use super::unfinished_auto::{KindChecks, PACE, RECHECK_AFTER};
use super::unfinished_locks::SpentRead;
use crate::{EngineError, NetworkSession, PlatformChange, WalletId};

/// How long the check waits for the scan and the bring-up before it looks
/// again: an in-memory read.
const LOOK_AGAIN: Duration = if cfg!(test) {
    Duration::from_millis(200)
} else {
    Duration::from_secs(30)
};

/// The record, in the wallet's local scope of `app.sqlite`, of a restored
/// identity lock Platform proved used up, by outpoint.
const USED_PREFIX: &str = "recovery.identity.used.";

/// One wallet's checks in this session.
#[derive(Default)]
pub(crate) struct Checks {
    kind: Arc<KindChecks>,
    /// A later look is scheduled.
    waking: AtomicBool,
}

/// Every wallet's checks in this session.
#[derive(Default)]
pub(crate) struct IdentityChecks(Mutex<HashMap<WalletId, Arc<Checks>>>);

impl IdentityChecks {
    fn of(&self, wallet: WalletId) -> Arc<Checks> {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(all.entry(wallet).or_default())
    }

    /// The restored identity locks Platform proved unused in this session,
    /// recently.
    pub(super) fn unspent(&self, wallet: WalletId) -> HashSet<OutPoint> {
        self.of(wallet).kind.unspent()
    }
}

fn top_up_account(index: u32) -> AccountType {
    AccountType::IdentityTopUp {
        registration_index: index,
    }
}

/// The wallet's identity indexes with no top-up account.
fn missing_accounts(wallet: &Wallet, info: &PlatformWalletInfo, id: WalletId) -> BTreeSet<u32> {
    let managed = &info.core_wallet.accounts.identity_topup;
    (info.identity_manager.wallet_managed_identities(&id.0))
        .filter_map(|m| m.identity_index)
        .filter(|i| !managed.contains_key(i) || !wallet.accounts.identity_topup.contains_key(i))
        .collect()
}

/// Gives wallet `id` the top-up account of each of its identities (module
/// doc). Nothing while the vault would need a prompt: the next unlock calls
/// it again.
pub(super) async fn adopt_accounts(session: &Arc<NetworkSession>, id: WalletId) {
    let Ok(manager) = session.manager() else {
        return;
    };
    let wm = manager.wallet_manager_arc();
    let missing = {
        let wm = wm.read().await;
        match wm.get_wallet_and_info(&id.0) {
            Some((wallet, info)) => missing_accounts(wallet, info, id),
            None => return,
        }
    };
    if missing.is_empty() || !session.platform.lock.borrow().prompt_free {
        return;
    }
    let network = session.network.core_network();
    let keys = (session.platform.key_work)
        .run(session.vault.clone(), move |vault| {
            account_keys(&unattended_scan_key(vault, id)?, network, &missing)
        })
        .await;
    let (Some(keys), Ok(live)) = (keys, session.live()) else {
        return;
    };
    let mut wm = wm.write().await;
    let Some((wallet, info)) = wm.get_wallet_mut_and_info_mut(&id.0) else {
        return;
    };
    for (index, xpub) in keys {
        match add_account(wallet, info, index, xpub, |changes| {
            live.store.store(id.0, changes).map_err(|e| e.to_string())
        }) {
            Ok(()) => {
                tracing::info!(wallet_id = %id, index, "an identity's top-up account was added")
            }
            Err(e) => {
                tracing::warn!(wallet_id = %id, index, error = %e, "an identity's top-up account could not be added; the next unlock tries again");
            }
        }
    }
}

/// The extended public key of each identity's top-up account.
fn account_keys(
    scan: &super::VaultScanKey,
    network: Network,
    indexes: &BTreeSet<u32>,
) -> Result<Vec<(u32, ExtendedPubKey)>, EngineError> {
    let refused = |e: String| EngineError::InvalidArgument(e);
    let master = scan.resolve().map_err(|e| refused(e.to_string()))?;
    (indexes.iter())
        .map(|&index| {
            let path = (top_up_account(index).derivation_path(network))
                .map_err(|e| refused(e.to_string()))?;
            let key = master
                .derive_priv(&path)
                .map_err(|e| refused(e.to_string()))?;
            Ok((index, ExtendedPubKey::from_priv(&key)))
        })
        .collect()
}

/// Adds the account as the library's top-up does (`asset_lock/build.rs`
/// `ensure_identity_topup_account`), but with the scan left where it is, and
/// takes it out again when `store` fails, so a later call stores it.
fn add_account(
    wallet: &mut Wallet,
    info: &mut PlatformWalletInfo,
    index: u32,
    xpub: ExtendedPubKey,
    store: impl FnOnce(PlatformWalletChangeSet) -> Result<(), String>,
) -> Result<(), String> {
    let account_type = top_up_account(index);
    let wallet_side = !wallet.accounts.identity_topup.contains_key(&index);
    if wallet_side {
        (wallet.add_account(account_type, Some(xpub))).map_err(|e| e.to_string())?;
    }
    let account = (wallet.accounts.identity_topup.get(&index)).ok_or("the account is missing")?;
    let account_xpub = account.account_xpub;
    let accounts = &mut info.core_wallet.accounts.identity_topup;
    let managed_side = !accounts.contains_key(&index);
    let stored = (|| {
        if managed_side {
            let managed =
                ManagedCoreKeysAccount::from_account(account).map_err(|e| e.to_string())?;
            accounts.insert(index, managed);
        }
        let account_address_pools =
            (accounts.get(&index)).map_or_else(Vec::new, |a| pool_entries(index, a));
        store(PlatformWalletChangeSet {
            account_registrations: vec![AccountRegistrationEntry {
                account_type,
                account_xpub,
            }],
            account_address_pools,
            ..Default::default()
        })
    })();
    if stored.is_err() {
        if managed_side {
            accounts.remove(&index);
        }
        if wallet_side {
            wallet.accounts.identity_topup.remove(&index);
        }
    }
    stored
}

fn pool_entries(index: u32, account: &ManagedCoreKeysAccount) -> Vec<AccountAddressPoolEntry> {
    (account.managed_account_type().address_pools().into_iter())
        .map(|pool| AccountAddressPoolEntry {
            account_type: top_up_account(index),
            pool_type: pool.pool_type(),
            addresses: pool.addresses().values().cloned().collect(),
        })
        .filter(|entry| !entry.addresses.is_empty())
        .collect()
}

/// An asset lock of the wallet's history in a ChainLocked block.
struct FoundLock {
    height: u32,
    tx: Transaction,
}

impl FoundLock {
    fn credit_outputs(&self) -> &[TxOut] {
        match &self.tx.special_transaction_payload {
            Some(TransactionPayload::AssetLockPayloadType(p)) => &p.credit_outputs,
            _ => &[],
        }
    }
}

/// Tracks the locks of the wallet's stored transactions that pay an
/// identity's top-up account and that the library never tracked (module
/// doc); whether any was.
pub(super) async fn track_found(session: &NetworkSession, id: WalletId) -> bool {
    let (Ok(manager), Ok(live)) = (session.manager(), session.live()) else {
        return false;
    };
    // Each asset lock in a block, with whether its own block is ChainLocked.
    let mined: Vec<(FoundLock, bool)> = session.hub.history.read(&id, |txs| {
        (txs.values())
            .filter(|e| {
                matches!(
                    e.tx.special_transaction_payload,
                    Some(TransactionPayload::AssetLockPayloadType(_))
                )
            })
            .filter_map(|e| {
                let height = e.context.block_info()?.height();
                let locked = matches!(e.context, TransactionContext::InChainLockedBlock(_));
                let tx = e.tx.clone();
                Some((FoundLock { height, tx }, locked))
            })
            .collect()
    });
    // The store keeps a lock applied before the last start, and the library
    // no longer lists it. One whose row does not read waits for a later look.
    let stored = |at: &OutPoint| !matches!(live.persister.asset_lock_status(&id.0, at), Ok(None));
    let wm = manager.wallet_manager_arc();
    {
        let wm = wm.read().await;
        let untracked = |info: &PlatformWalletInfo| {
            (mined.iter()).any(|(lock, _)| untracked_top_up(info, lock, stored))
        };
        if !wm.get_wallet_info(&id.0).is_some_and(untracked) {
            return false;
        }
    }
    let mut wm = wm.write().await;
    let Some((wallet, info)) = wm.get_wallet_mut_and_info_mut(&id.0) else {
        return false;
    };
    let chain_lock = crate::history_ops::applied_chainlock(info);
    let mut found: Vec<FoundLock> = (mined.into_iter())
        .filter(|(l, locked)| *locked || chain_lock >= Some(l.height))
        .map(|(l, _)| l)
        .collect();
    found.sort_by_key(|l| (l.height, l.tx.txid()));
    let (locks, used) = track(wallet, info, &found, stored);
    if locks.is_empty() && used.is_empty() {
        return false;
    }
    let accounts = &info.core_wallet.accounts.identity_topup;
    let changes = PlatformWalletChangeSet {
        account_address_pools: (used.iter())
            .filter_map(|i| Some(pool_entries(*i, accounts.get(i)?)))
            .flatten()
            .collect(),
        asset_locks: (!locks.is_empty()).then(|| AssetLockChangeSet {
            asset_locks: (locks.iter()).map(|(at, l)| (*at, l.into())).collect(),
            ..Default::default()
        }),
        ..Default::default()
    };
    if let Err(e) = live.store.store(id.0, changes) {
        tracing::warn!(wallet_id = %id, error = %e, "restored top-up locks could not be stored; the next look finds them again");
        return false;
    }
    for (at, lock) in &locks {
        tracing::info!(wallet_id = %id, %at, index = lock.identity_index, "a restored top-up lock is tracked");
    }
    let tracked = !locks.is_empty();
    info.tracked_asset_locks.extend(locks);
    tracked
}

/// Whether a credit output of `lock` pays a top-up account and neither the
/// library nor the store (`stored`) has it.
fn untracked_top_up(
    info: &PlatformWalletInfo,
    lock: &FoundLock,
    stored: impl Fn(&OutPoint) -> bool,
) -> bool {
    let accounts = &info.core_wallet.accounts.identity_topup;
    let txid = lock.tx.txid();
    (0u32..).zip(lock.credit_outputs()).any(|(vout, output)| {
        let at = OutPoint::new(txid, vout);
        (accounts.values()).any(|a| a.contains_script_pub_key(&output.script_pubkey))
            && !info.tracked_asset_locks.contains_key(&at)
            && !stored(&at)
    })
}

/// The locks among `found` that pay a top-up account and are untracked, and
/// the accounts whose pools changed: a key a lock pays is used, so the
/// pool's window moves past it and no later top-up pays it again.
fn track(
    wallet: &Wallet,
    info: &mut PlatformWalletInfo,
    found: &[FoundLock],
    stored: impl Fn(&OutPoint) -> bool,
) -> (BTreeMap<OutPoint, TrackedAssetLock>, BTreeSet<u32>) {
    let (mut locks, mut used) = (BTreeMap::new(), BTreeSet::new());
    let network = info.core_wallet.network;
    loop {
        let mut widened = false;
        for lock in found {
            let txid = lock.tx.txid();
            for (vout, output) in (0u32..).zip(lock.credit_outputs()) {
                let accounts = &mut info.core_wallet.accounts.identity_topup;
                let Some((&index, account)) = (accounts.iter_mut())
                    .find(|(_, a)| a.contains_script_pub_key(&output.script_pubkey))
                else {
                    continue;
                };
                if let Ok(address) = Address::from_script(&output.script_pubkey, network)
                    && account.mark_address_used(&address)
                {
                    used.insert(index);
                    let source = wallet.key_source_for_account(top_up_account(index));
                    for pool in account.managed_account_type_mut().address_pools_mut() {
                        match pool.maintain_gap_limit(&source) {
                            Ok(added) => widened |= !added.is_empty(),
                            Err(e) => {
                                tracing::warn!(index, error = %e, "a top-up account's keys could not be extended");
                            }
                        }
                    }
                }
                let at = OutPoint::new(txid, vout);
                if info.tracked_asset_locks.contains_key(&at) || stored(&at) {
                    continue;
                }
                locks.entry(at).or_insert_with(|| TrackedAssetLock {
                    operation_id: None,
                    shielded_recipient: None,
                    out_point: at,
                    transaction: lock.tx.clone(),
                    account_index: 0,
                    funding_type: AssetLockFundingType::IdentityTopUp,
                    identity_index: index,
                    amount: output.value,
                    status: AssetLockStatus::RecoveredFromChain,
                    proof: Some(AssetLockProof::Chain(ChainAssetLockProof {
                        core_chain_locked_height: lock.height,
                        out_point: at,
                    })),
                });
            }
        }
        if !widened {
            return (locks, used);
        }
    }
}

/// The restored identity locks recorded used; none when they cannot be read
/// (they are then read from Platform again).
pub(super) async fn used(session: &NetworkSession, wallet: WalletId) -> HashSet<OutPoint> {
    let scope = dw_appdb::local_scope(&wallet.to_string());
    let read = session
        .appdb_op(move |db| db.settings_with_prefix(&scope, USED_PREFIX))
        .await;
    match read {
        Ok(rows) => (rows.iter())
            .filter_map(|(key, _)| key.strip_prefix(USED_PREFIX)?.parse().ok())
            .collect(),
        Err(e) => {
            tracing::warn!(wallet_id = %wallet, error = %e, "the used identity locks could not be read");
            HashSet::new()
        }
    }
}

/// Records, durably, that Platform proved the lock `at` used up.
pub(super) async fn record_used(session: &NetworkSession, wallet: WalletId, at: OutPoint) {
    let scope = dw_appdb::local_scope(&wallet.to_string());
    let key = format!("{USED_PREFIX}{at}");
    if let Err(e) = session
        .appdb_op(move |db| db.set_setting_durable(&scope, &key, Some("1")))
        .await
    {
        tracing::warn!(wallet_id = %wallet, %at, error = %e, "a used identity lock could not be recorded");
    }
}

/// Reads Platform's proved state of the first of `locks` that no recent read
/// answered, and keeps what it says; `None` when every one is answered.
pub(super) async fn check_next(
    session: &NetworkSession,
    wallet: WalletId,
    lib: &impl TopUpLib,
    locks: &[OutPoint],
) -> Option<SpentRead> {
    let kind = &session.platform.identity_checks.of(wallet).kind;
    let at = kind.first_due(locks)?;
    let read = lib.spent(at).await;
    tracing::info!(wallet_id = %wallet, %at, ?read, "a restored identity lock was checked");
    if read == SpentRead::Consumed {
        record_used(session, wallet, at).await;
    }
    kind.note(at, read);
    Some(read)
}

/// How one step of the check ended.
enum Step {
    /// A lock was read: more may be due.
    Read(SpentRead),
    /// The scan or the bring-up has not answered.
    Early,
    /// Nothing is due.
    Done,
}

async fn step(session: &Arc<NetworkSession>, wallet: WalletId, lib: &PwLib) -> Step {
    adopt_accounts(session, wallet).await;
    track_found(session, wallet).await;
    if TopUpLib::funding_hold(lib).is_some() || !session.leases.journal_ready() {
        return Step::Early;
    }
    let mut locks = topup::restored(session, wallet, lib).await;
    locks.extend(registration::restored_free(session, wallet, lib).await);
    if let Some(read) = check_next(session, wallet, lib, &locks).await {
        return Step::Read(read);
    }
    let unspent = session.platform.identity_checks.unspent(wallet);
    registration::import_restored(session, wallet, lib, &unspent).await;
    Step::Done
}

/// Starts the background look at the wallet's restored identity locks,
/// unless one runs. It takes no lease and signs nothing. It ends when
/// nothing is due, and looks again for a scan still under way and, while it
/// remembers an answer, after [`RECHECK_AFTER`]: another device may finish
/// the lock.
pub(super) fn start(session: &Arc<NetworkSession>, wallet: WalletId) {
    let checks = session.platform.identity_checks.of(wallet);
    let Some(running) = checks.kind.begin() else {
        return;
    };
    let weak = Arc::downgrade(session);
    session.rt.spawn(async move {
        let _running = running;
        let (mut unread, mut read_any) = (0, false);
        let wake = loop {
            let Some(session) = weak.upgrade() else {
                return;
            };
            let ended = topup::on_lib(&session, wallet, move |session, lib| async move {
                Ok::<_, PlatformError>(step(&session, wallet, &lib).await)
            })
            .await;
            drop(session);
            match ended {
                Ok(Step::Read(read)) => {
                    read_any = true;
                    unread = if read == SpentRead::Unread { unread + 1 } else { 0 };
                    if unread >= super::unfinished_auto::UNREAD_IN_A_ROW {
                        break Some(RECHECK_AFTER);
                    }
                }
                Ok(Step::Early) => break Some(LOOK_AGAIN),
                Ok(Step::Done) => break checks.kind.remembers().then(|| checks.kind.next_wakeup()),
                // The wallet or the session left.
                Err(e) => {
                    tracing::debug!(wallet_id = %wallet, error = %e, "the look at restored identity locks ended");
                    break None;
                }
            }
            tokio::time::sleep(PACE).await;
        };
        if read_any && let Some(session) = weak.upgrade() {
            (session.hub.pump).mark_platform(
                wallet,
                [
                    PlatformChange::Registration { draft: None },
                    PlatformChange::Identities,
                ],
            );
        }
        if let Some(delay) = wake
            && !checks.waking.swap(true, Ordering::SeqCst)
        {
            let checks = Arc::clone(&checks);
            tokio::spawn(async move {
                tokio::time::sleep(delay).await;
                checks.waking.store(false, Ordering::SeqCst);
                if let Some(session) = weak.upgrade() {
                    start(&session, wallet);
                }
            });
        }
    });
}
