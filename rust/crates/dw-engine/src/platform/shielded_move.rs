//! A move of the Shielded balance to the wallet's own Dash wallet or
//! Platform address that takes more notes than one transition carries
//! ([`bound::max_notes`]): one transfer of up to [`MAX_TRANSITIONS`]
//! transitions, quoted, reviewed and authorised once.
//!
//! The plan is the library's own largest-first selection
//! (`select_notes_with_fee`) run once per transition over the notes left by
//! the transitions before it. Every transition but the last spends its notes
//! whole: a change note is the library's only once a pass finds it, so no
//! later transition could use it. The quote is the plan's totals: what
//! arrives, the sum of every transition's fee, and a grant of both; at or
//! under one transition the plan is that transition and the move is the
//! ordinary spend, unchanged.
//!
//! The move is a durable record in the wallet's settings scope
//! (`shielded-move:<id>`, JSON), written under the spend's hold before the
//! first transition is handed to the library. It keeps each transition's
//! amount, fee and the nullifiers of its notes. A transition signs only when
//! the selection under its hold is exactly those notes, that amount and that
//! fee ([`pool::arm_checked`]); anything else stops the move before that
//! transition is signed, with the rest still in Shielded. The notes are the
//! transition's identity across a restart: a transition whose notes are no
//! longer free is never sent again, and a transition whose notes all read
//! free never reached the library, or Platform refuses its nullifiers.
//!
//! A transition's state is derived on every read, from its note and the
//! notes now:
//! - noted done, or (handed off) every note spent: done;
//! - handed off and no note free: pending (the library finishes it);
//! - every note free: ready;
//! - otherwise blocked: a note was spent by something else.
//!
//! The move is done when every transition is; pending while one is; while
//! the first not done is ready and the move was not dismissed, unfinished
//! ([`DashPay::shielded_move_finish`] runs the rest, under a grant of at most
//! what is left of the reviewed total); else stopped, with what moved.
//!
//! [`DashPay::shielded_move_finish`]: super::dashpay::DashPay

use std::collections::HashSet;
use std::sync::Arc;

use dpp::version::PlatformVersion;
use platform_wallet::PlatformWalletError;
use platform_wallet::wallet::shielded::ShieldedNote;
use platform_wallet::wallet::shielded::note_selection::{ShieldedFeeKind, select_notes_with_fee};
use serde::{Deserialize, Serialize};

use super::errors::{PlatformError, ShieldedError};
use super::flows::{BudgetPurpose, FlowKind};
use super::lease::Lease;
use super::registration::grant_cap;
use super::shielded::{
    ShieldedPendingReason, ShieldedSpendOutcome, ShieldedSpendQuote, ShieldedSpendState,
    UnresolvedSpend, UnshieldToPlatformOutcome,
};
use super::shielded_bound as bound;
use super::shielded_pool::{self as pool, MEMO_BYTES, MIN_ACTIONS, Quoting, ShieldedLib, To};
use super::withdrawal::{Rules, expected_duffs};
use crate::{EngineError, NetworkSession, WalletId};

/// The most transitions one move plans: at 10 to 30 s each, a few minutes.
pub const MAX_TRANSITIONS: usize = 8;

/// Settings key prefix of a move record in its wallet's scope.
pub(crate) const MOVE_PREFIX: &str = "shielded-move:";

/// A finished or dismissed record is kept this long, for History.
const KEEP_SECS: u64 = 30 * 24 * 3600;

/// Where a move goes: the wallet's own Dash wallet (a withdrawal to a fresh
/// receive address) or its own Platform address (an unshield).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShieldedMoveTo {
    Core,
    Platform,
}

impl ShieldedMoveTo {
    fn kind(self) -> ShieldedFeeKind {
        match self {
            Self::Core => ShieldedFeeKind::Withdrawal,
            Self::Platform => ShieldedFeeKind::Unshield,
        }
    }

    fn quoting(self) -> Quoting<'static> {
        match self {
            Self::Core => Quoting::Withdraw,
            Self::Platform => Quoting::Unshield,
        }
    }
}

/// Which spend [`DashPay::shielded_most`] reads the most of.
///
/// [`DashPay::shielded_most`]: super::dashpay::DashPay
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShieldedSpendKind {
    Send,
    Core,
    Platform,
}

impl ShieldedSpendKind {
    fn fee_kind(self) -> ShieldedFeeKind {
        match self {
            Self::Send => ShieldedFeeKind::Base,
            Self::Core => ShieldedFeeKind::Withdrawal,
            Self::Platform => ShieldedFeeKind::Unshield,
        }
    }
}

/// The most a spend moves out of the Shielded balance now, fee out, in
/// credits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShieldedMost {
    /// In one transition.
    pub one: u64,
    /// `one` takes every spendable note.
    pub one_every: bool,
    /// In up to [`MAX_TRANSITIONS`] transitions (a move to Core or Platform).
    pub whole: u64,
    /// `whole` takes every spendable note.
    pub whole_every: bool,
    /// The spendable balance.
    pub spendable: u64,
}

/// A transition's amount and Platform's fee for it, and its first and
/// nullifier-identified notes, as the move's record keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveStep {
    pub credits: u64,
    pub fee: u64,
    /// The nullifiers of the notes it spends, hex, sorted.
    pub notes: Vec<String>,
    pub noted: StepNote,
}

/// What the record knows of a transition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StepNote {
    /// Not handed to the library.
    Planned,
    /// Handed to the library; its outcome was not noted (it runs, or the
    /// app stopped meanwhile).
    Sending,
    /// Platform executed it.
    Done,
    /// The library could not confirm it and finishes it.
    Pending,
    /// Refused with nothing of it sent (`code`).
    Refused { code: String },
}

/// The record of a move.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveRecord {
    pub id: String,
    pub to: ShieldedMoveTo,
    /// The address every transition pays.
    pub address: String,
    pub created_at: u64,
    pub steps: Vec<MoveStep>,
    #[serde(default)]
    pub dismissed: bool,
}

impl MoveRecord {
    pub fn credits(&self) -> u64 {
        self.steps.iter().map(|s| s.credits).sum()
    }

    pub fn fee(&self) -> u64 {
        self.steps.iter().map(|s| s.fee).sum()
    }
}

/// Where a transition stands, derived ([module doc](self)).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Done,
    Pending,
    Ready,
    Blocked,
}

/// Where a move stands, derived ([module doc](self)).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShieldedMoveState {
    Done,
    Pending,
    Unfinished,
    Stopped,
}

/// A move as the views and the call's answer show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShieldedMoveView {
    /// The record's id; `None` for a move of one transition (no record).
    pub id: Option<String>,
    pub to: ShieldedMoveTo,
    /// The address every transition pays.
    pub address: String,
    /// What arrives once every transition is done, in credits.
    pub credits: u64,
    /// The sum of every transition's fee.
    pub fee_credits: u64,
    /// What the done transitions moved (arriving amounts).
    pub moved_credits: u64,
    /// What is left to sign: the amounts and fees of the transitions not
    /// done, while the move is unfinished; else 0.
    pub remaining_credits: u64,
    /// For a move to Core, what reaches the Dash wallet once every
    /// transition is done, in duffs.
    pub expected_duffs: Option<u64>,
    pub transitions: u32,
    pub done_transitions: u32,
    pub state: ShieldedMoveState,
    pub created_at: u64,
    /// The amount of each transition, in order: the rows History groups.
    pub steps: Vec<u64>,
}

/// What a move call did: the move, and what the last transition left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShieldedMoveOutcome {
    pub view: ShieldedMoveView,
    /// The shielded balance after.
    pub balance: u64,
    /// The refusal that stopped the move (or left it unfinished), when one
    /// did: its code.
    pub stopped: Option<String>,
    /// For a pending transition, the library's record of it.
    pub unresolved: Option<UnresolvedSpend>,
    pub pending_reason: Option<ShieldedPendingReason>,
    /// A move of one transition to Platform: its `FromShielded` row.
    pub record: Option<String>,
}

/// Per-transition bounds of a move: Platform's withdrawal range for Core,
/// more than nothing for Platform.
#[derive(Debug, Clone, Copy)]
struct Limits {
    min: u64,
    max: u64,
}

fn limits(to: ShieldedMoveTo, version: &PlatformVersion) -> Result<Limits, ShieldedError> {
    Ok(match to {
        ShieldedMoveTo::Core => {
            let rules = Rules::at(version)?;
            Limits {
                min: rules.min,
                max: rules.max,
            }
        }
        ShieldedMoveTo::Platform => Limits {
            min: 1,
            max: i64::MAX as u64,
        },
    })
}

fn hex32(n: &[u8; 32]) -> String {
    hex::encode(n)
}

fn sorted_notes<'a>(notes: impl IntoIterator<Item = &'a ShieldedNote>) -> Vec<String> {
    let mut out: Vec<String> = notes.into_iter().map(|n| hex32(&n.nullifier)).collect();
    out.sort_unstable();
    out
}

/// The most one transition moves from `pool` with no change, and how many of
/// its largest notes it spends (the fewest that reach it).
fn most_in_one(
    pool: &[&ShieldedNote],
    max: usize,
    kind: ShieldedFeeKind,
    version: &PlatformVersion,
) -> Result<(u64, usize), ShieldedError> {
    let mut values: Vec<u64> = pool.iter().map(|n| n.value).collect();
    values.sort_unstable_by(|a, b| b.cmp(a));
    let (mut sum, mut most, mut taken) = (0u64, 0u64, 0usize);
    for (i, value) in values.into_iter().take(max).enumerate() {
        sum = sum.saturating_add(value);
        let moved = sum.saturating_sub(bound::fee(kind, i + 1, version)?);
        if moved > most {
            (most, taken) = (moved, i + 1);
        }
    }
    Ok((most, taken))
}

fn unspent(notes: &[ShieldedNote]) -> Vec<&ShieldedNote> {
    let mut pool: Vec<&ShieldedNote> = notes.iter().filter(|n| !n.is_spent).collect();
    pool.sort_by_key(|n| std::cmp::Reverse(n.value));
    pool
}

/// The most up to [`MAX_TRANSITIONS`] transitions of `kind` move from
/// `notes`, and whether that takes every note. A transition that would
/// move nothing after its fee, or less than `limits.min`, is left out.
fn whole(
    notes: &[ShieldedNote],
    kind: ShieldedFeeKind,
    version: &PlatformVersion,
    limits: Limits,
    transitions: usize,
) -> Result<(u64, bool), ShieldedError> {
    let max = bound::max_notes(kind, version)?;
    let mut pool = unspent(notes);
    let mut total = 0u64;
    for _ in 0..transitions {
        let (most, taken) = most_in_one(&pool, max, kind, version)?;
        if most == 0 || most < limits.min {
            break;
        }
        if most > limits.max {
            return Ok((total.saturating_add(limits.max), false));
        }
        total = total.saturating_add(most);
        pool.drain(..taken);
    }
    Ok((total, pool.is_empty()))
}

/// The transitions that move `credits` from `notes` ([module doc](self)),
/// or `None` when they would be more than [`MAX_TRANSITIONS`] or one would
/// fall outside `limits`.
fn plan(
    notes: &[ShieldedNote],
    credits: u64,
    kind: ShieldedFeeKind,
    version: &PlatformVersion,
    limits: Limits,
) -> Result<Option<Vec<MoveStep>>, ShieldedError> {
    let max = bound::max_notes(kind, version)?;
    let mut pool = unspent(notes);
    let mut left = credits;
    let mut steps = Vec::new();
    while left > 0 {
        if steps.len() == MAX_TRANSITIONS {
            return Ok(None);
        }
        let (most, _) = most_in_one(&pool, max, kind, version)?;
        let mut take = left.min(most).min(limits.max);
        let rest = left - take;
        if rest > 0 && rest < limits.min {
            // A last transition under the minimum: this one moves less.
            take = left.saturating_sub(limits.min);
        }
        if take == 0 || take < limits.min {
            return Ok(None);
        }
        let owned: Vec<ShieldedNote> = pool.iter().map(|n| (*n).clone()).collect();
        let (selected, total, fee) =
            match select_notes_with_fee(&owned, take, MIN_ACTIONS, kind, version) {
                Ok(s) => s,
                Err(
                    PlatformWalletError::ShieldedInsufficientBalance { .. }
                    | PlatformWalletError::ShieldedNoUnspentNotes,
                ) => return Ok(None),
                Err(e) => return Err(PlatformError::from(e).into()),
            };
        let last = take == left;
        if selected.len() > max || (!last && total != take.saturating_add(fee) && take == most) {
            return Ok(None);
        }
        let picked: HashSet<[u8; 32]> = selected.iter().map(|n| n.nullifier).collect();
        steps.push(MoveStep {
            credits: take,
            fee,
            notes: sorted_notes(selected.iter().copied()),
            noted: StepNote::Planned,
        });
        pool.retain(|n| !picked.contains(&n.nullifier));
        left -= take;
    }
    Ok(Some(steps))
}

/// What a move of `credits` to `to` takes: the plan's transitions and the
/// quote of their totals. Refused as one transition is (`below_minimum`,
/// the version gates); above the most the plan moves,
/// `shielded.insufficient_funds` whose figures give that most
/// (`available - (needed - credits)`).
pub(crate) async fn move_plan(
    lib: &impl ShieldedLib,
    to: ShieldedMoveTo,
    credits: u64,
) -> Result<(ShieldedSpendQuote, Vec<MoveStep>), ShieldedError> {
    let version = pool::priced_gate(lib).await?;
    let limits = limits(to, version)?;
    if credits == 0 || credits < limits.min {
        return Err(ShieldedError::BelowMinimum {
            min: limits.min.max(1),
            max: None,
        });
    }
    pool::ready_ledger(lib).await?;
    let notes = lib.unspent().await?;
    let kind = to.kind();
    let (most, _) = whole(&notes, kind, version, limits, MAX_TRANSITIONS)?;
    let free = (notes.iter().filter(|n| !n.is_spent)).fold(0u64, |t, n| t.saturating_add(n.value));
    let short = || ShieldedError::InsufficientFunds {
        needed: credits.saturating_add(free.saturating_sub(most)),
        available: free,
    };
    if credits > most {
        return Err(short());
    }
    let steps = plan(&notes, credits, kind, version, limits)?.ok_or_else(short)?;
    let fee: u64 = steps.iter().map(|s| s.fee).sum();
    let expected = match to {
        ShieldedMoveTo::Core => {
            let mut duffs = 0u64;
            for s in &steps {
                duffs = duffs.saturating_add(expected_duffs(s.credits, version)?);
            }
            Some(duffs)
        }
        ShieldedMoveTo::Platform => None,
    };
    Ok((pool::spend_quote(credits, fee, expected), steps))
}

pub(crate) async fn move_quote(
    lib: &impl ShieldedLib,
    to: ShieldedMoveTo,
    credits: u64,
) -> Result<ShieldedSpendQuote, ShieldedError> {
    pool::keyset_closed(lib)?;
    Ok(move_plan(lib, to, credits).await?.0)
}

/// [`ShieldedMost`] of `kind`.
pub(crate) async fn most(
    lib: &impl ShieldedLib,
    kind: ShieldedSpendKind,
) -> Result<ShieldedMost, ShieldedError> {
    pool::keyset_closed(lib)?;
    let version = pool::priced_gate(lib).await?;
    let ledger = pool::ready_ledger(lib).await?;
    let notes = lib.unspent().await?;
    let limits = match kind {
        ShieldedSpendKind::Send => Limits {
            min: 1,
            max: u64::MAX,
        },
        ShieldedSpendKind::Core => limits(ShieldedMoveTo::Core, version)?,
        ShieldedSpendKind::Platform => limits(ShieldedMoveTo::Platform, version)?,
    };
    let fee_kind = kind.fee_kind();
    let (one, one_every) = whole(&notes, fee_kind, version, limits, 1)?;
    let (whole, whole_every) = match kind {
        ShieldedSpendKind::Send => (one, one_every),
        _ => whole(&notes, fee_kind, version, limits, MAX_TRANSITIONS)?,
    };
    Ok(ShieldedMost {
        one,
        one_every,
        whole,
        whole_every,
        spendable: ledger.spendable,
    })
}

// MARK: state

/// The nullifiers of the notes free to spend now, and of the spent ones.
async fn note_sets(
    lib: &impl ShieldedLib,
) -> Result<(HashSet<String>, HashSet<String>), ShieldedError> {
    let free = (lib.unspent().await?.iter())
        .map(|n| hex32(&n.nullifier))
        .collect();
    let spent = (lib.all_notes().await?.iter())
        .filter(|n| n.is_spent)
        .map(|n| hex32(&n.nullifier))
        .collect();
    Ok((free, spent))
}

pub(crate) fn step_state(
    step: &MoveStep,
    free: &HashSet<String>,
    spent: &HashSet<String>,
) -> StepState {
    let all = |set: &HashSet<String>| step.notes.iter().all(|n| set.contains(n));
    let none_free = step.notes.iter().all(|n| !free.contains(n));
    let handed = matches!(step.noted, StepNote::Sending | StepNote::Pending);
    match &step.noted {
        StepNote::Done => StepState::Done,
        _ if handed && all(spent) => StepState::Done,
        _ if all(free) => StepState::Ready,
        StepNote::Sending | StepNote::Pending if none_free => StepState::Pending,
        _ => StepState::Blocked,
    }
}

pub(crate) fn move_state(record: &MoveRecord, states: &[StepState]) -> ShieldedMoveState {
    if states.iter().all(|s| *s == StepState::Done) {
        return ShieldedMoveState::Done;
    }
    if states.contains(&StepState::Pending) {
        return ShieldedMoveState::Pending;
    }
    match states.iter().find(|s| **s != StepState::Done) {
        Some(StepState::Ready) if !record.dismissed => ShieldedMoveState::Unfinished,
        _ => ShieldedMoveState::Stopped,
    }
}

pub(crate) fn view_of(
    record: &MoveRecord,
    states: &[StepState],
    version: Option<&PlatformVersion>,
) -> ShieldedMoveView {
    let state = move_state(record, states);
    let done = |i: usize| states.get(i) == Some(&StepState::Done);
    let moved = (record.steps.iter().enumerate())
        .filter(|(i, _)| done(*i))
        .map(|(_, s)| s.credits)
        .sum();
    let remaining = match state {
        ShieldedMoveState::Unfinished => (record.steps.iter().enumerate())
            .filter(|(i, _)| !done(*i))
            .map(|(_, s)| s.credits.saturating_add(s.fee))
            .sum(),
        _ => 0,
    };
    let expected_duffs = match (record.to, version) {
        (ShieldedMoveTo::Core, Some(v)) => (record.steps.iter())
            .map(|s| expected_duffs(s.credits, v).ok())
            .sum::<Option<u64>>(),
        _ => None,
    };
    ShieldedMoveView {
        id: Some(record.id.clone()),
        to: record.to,
        address: record.address.clone(),
        credits: record.credits(),
        fee_credits: record.fee(),
        moved_credits: moved,
        remaining_credits: remaining,
        expected_duffs,
        transitions: record.steps.len() as u32,
        done_transitions: states.iter().filter(|s| **s == StepState::Done).count() as u32,
        state,
        created_at: record.created_at,
        steps: record.steps.iter().map(|s| s.credits).collect(),
    }
}

async fn states_of(
    lib: &impl ShieldedLib,
    record: &MoveRecord,
) -> Result<Vec<StepState>, ShieldedError> {
    let (free, spent) = note_sets(lib).await?;
    Ok((record.steps.iter())
        .map(|s| step_state(s, &free, &spent))
        .collect())
}

// MARK: records

fn read_record(value: &str) -> Option<MoveRecord> {
    serde_json::from_str(value).ok()
}

fn engine(e: EngineError) -> ShieldedError {
    PlatformError::Storage {
        detail: e.to_string(),
    }
    .into()
}

fn json(record: &MoveRecord) -> Result<String, ShieldedError> {
    serde_json::to_string(record).map_err(|e| {
        PlatformError::Internal {
            detail: e.to_string(),
        }
        .into()
    })
}

pub(crate) async fn records(
    session: &NetworkSession,
    wallet: WalletId,
) -> Result<Vec<MoveRecord>, ShieldedError> {
    let scope = wallet.to_string();
    let mut records: Vec<MoveRecord> = session
        .appdb_op(move |db| db.settings_with_prefix(&scope, MOVE_PREFIX))
        .await
        .map_err(engine)?
        .into_iter()
        .filter_map(|(key, value)| {
            let record = read_record(&value);
            if record.is_none() {
                tracing::warn!(%key, "a shielded move record does not read");
            }
            record
        })
        .collect();
    records.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
    Ok(records)
}

async fn record(
    session: &NetworkSession,
    wallet: WalletId,
    id: &str,
) -> Result<MoveRecord, ShieldedError> {
    let (scope, key) = (wallet.to_string(), format!("{MOVE_PREFIX}{id}"));
    let value = session
        .appdb_op(move |db| db.setting(&scope, &key))
        .await
        .map_err(engine)?;
    value
        .as_deref()
        .and_then(read_record)
        .ok_or_else(|| PlatformError::InvalidArgument {
            detail: "no such shielded move".into(),
        })
        .map_err(Into::into)
}

/// Writes `after` in place of `before` (`None`: a new record), durably and
/// only if the record still reads as `before`.
async fn replace(
    session: &NetworkSession,
    wallet: WalletId,
    before: Option<&MoveRecord>,
    after: &MoveRecord,
) -> Result<(), ShieldedError> {
    let scope = wallet.to_string();
    let key = format!("{MOVE_PREFIX}{}", after.id);
    let old = before.map(json).transpose()?;
    let new = json(after)?;
    let written = session
        .appdb_op(move |db| {
            db.set_scoped_settings_if_durable(
                Some((&scope, &key, old.as_deref())),
                &[(&scope, &key, Some(&new))],
            )
        })
        .await
        .map_err(engine)?;
    if !written {
        return Err(PlatformError::Internal {
            detail: "the shielded move record changed".into(),
        }
        .into());
    }
    Ok(())
}

/// Forgets finished and dismissed records older than [`KEEP_SECS`].
async fn prune(session: &NetworkSession, wallet: WalletId, lib: &impl ShieldedLib) {
    let Ok(all) = records(session, wallet).await else {
        return;
    };
    let now = crate::coins::now_secs();
    let Ok((free, spent)) = note_sets(lib).await else {
        return;
    };
    for r in all {
        if now.saturating_sub(r.created_at) < KEEP_SECS {
            continue;
        }
        let states: Vec<StepState> = (r.steps.iter())
            .map(|s| step_state(s, &free, &spent))
            .collect();
        let state = move_state(&r, &states);
        if matches!(state, ShieldedMoveState::Done | ShieldedMoveState::Stopped) {
            let (scope, key) = (wallet.to_string(), format!("{MOVE_PREFIX}{}", r.id));
            let _ = session
                .appdb_op(move |db| {
                    db.set_scoped_settings_if_durable(None, &[(&scope, &key, None)])
                })
                .await;
        }
    }
}

// MARK: moves

/// Where `record`'s transitions pay.
fn destination(lib: &impl ShieldedLib, record: &MoveRecord) -> Result<To, ShieldedError> {
    Ok(match record.to {
        ShieldedMoveTo::Core => To::Core(pool::core_address(lib.network(), &record.address)?),
        ShieldedMoveTo::Platform => {
            let address = dpp::address_funds::PlatformAddress::from_bech32m_string(&record.address)
                .map_err(|_| ShieldedError::InvalidAddress {
                    detail: "not a Platform address".into(),
                })?;
            To::Platform(address)
        }
    })
}

fn noted(record: &MoveRecord, i: usize, note: StepNote) -> MoveRecord {
    let mut after = record.clone();
    after.steps[i].noted = note;
    after
}

/// Whether a refusal may still go through ([`pool::send_armed`]): such a
/// transition is noted pending, never refused.
fn may_have_gone(e: &ShieldedError) -> bool {
    matches!(
        e,
        ShieldedError::Platform(PlatformError::BroadcastUnknown { .. })
    )
}

struct Ran {
    record: MoveRecord,
    balance: Option<u64>,
    stopped: Option<String>,
    unresolved: Option<UnresolvedSpend>,
    pending_reason: Option<ShieldedPendingReason>,
}

/// Runs `record`'s ready transitions in order under `grant`, from the
/// first not done ([module doc](self)); `fresh`: the record is not written
/// yet, and is written under the first transition's hold before its
/// hand-off. A transition whose selection or fee no longer matches the
/// record stops the move for good, nothing of it signed; a refusal of the
/// first transition of a fresh move is the call's error. Called under the
/// wallet's shielded lock.
async fn run(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &impl ShieldedLib,
    mut record: MoveRecord,
    grant: String,
    mut fresh: bool,
) -> Result<Ran, ShieldedError> {
    let to = destination(lib, &record)?;
    let mut grant = grant;
    let mut held: Option<Lease> = None;
    let mut ran = Ran {
        record: record.clone(),
        balance: None,
        stopped: None,
        unresolved: None,
        pending_reason: None,
    };
    let initial = fresh;
    let mut first = true;
    loop {
        let states = match states_of(lib, &record).await {
            Ok(states) => states,
            Err(e) if first => return Err(e),
            Err(e) => {
                ran.stopped = Some(e.code().to_owned());
                break;
            }
        };
        let Some(i) = states.iter().position(|s| *s != StepState::Done) else {
            break;
        };
        if states[i] == StepState::Blocked {
            ran.stopped = Some(ShieldedError::CoinsChanged.code().to_owned());
        }
        if states[i] != StepState::Ready || record.dismissed {
            break;
        }
        let step = record.steps[i].clone();
        let version = match pool::priced_gate(lib).await {
            Ok(version) => version,
            Err(e) if first => return Err(e),
            Err(e) => {
                ran.stopped = Some(e.code().to_owned());
                break;
            }
        };
        let kind = record.to.kind();
        let check = |quote: &ShieldedSpendQuote, notes: &[ShieldedNote]| {
            let same = quote.credits == step.credits && quote.fee_credits == step.fee;
            let selected = select_notes_with_fee(notes, step.credits, MIN_ACTIONS, kind, version)
                .map(|(s, _, fee)| (sorted_notes(s), fee));
            match selected {
                Ok((notes, fee)) if same && fee == step.fee && notes == step.notes => Ok(()),
                _ => Err(ShieldedError::CoinsChanged),
            }
        };
        let armed = pool::arm_checked(
            session,
            wallet,
            lib,
            (step.credits, record.to.quoting()),
            &grant,
            FlowKind::ShieldedSpend,
            Some(check),
        )
        .await;
        let armed = match armed {
            Ok(armed) => armed,
            Err(e) if first && fresh => return Err(e),
            Err(e) => {
                if e == ShieldedError::CoinsChanged {
                    record = stop(session, wallet, &record).await;
                }
                ran.stopped = Some(e.code().to_owned());
                break;
            }
        };
        if held.is_none() {
            held = Some(armed.lease.clone());
            grant = armed.lease.id_string();
        }
        let sending = noted(&record, i, StepNote::Sending);
        match replace(session, wallet, (!fresh).then_some(&record), &sending).await {
            Ok(()) => {}
            Err(e) if first => return Err(e),
            Err(e) => {
                ran.stopped = Some(e.code().to_owned());
                break;
            }
        }
        let opening = initial && first;
        (record, fresh, first) = (sending, false, false);
        let sent = pool::send_armed(session, wallet, lib, armed, &to, [0; MEMO_BYTES]).await;
        let (note, go_on) = match &sent {
            Ok(spent) if spent.state == ShieldedSpendState::Done => (StepNote::Done, true),
            Ok(_) => (StepNote::Pending, false),
            Err(e) if may_have_gone(e) => (StepNote::Pending, false),
            Err(e) => (
                StepNote::Refused {
                    code: e.code().to_owned(),
                },
                false,
            ),
        };
        let mut after = noted(&record, i, note);
        // The first transition refused with nothing sent: the move never
        // began, and nothing of it runs later.
        let refused_first = opening && matches!(after.steps[i].noted, StepNote::Refused { .. });
        after.dismissed |= refused_first;
        let written = replace(session, wallet, Some(&record), &after).await;
        if let Err(e) = &written {
            // The record still reads `Sending`, which the notes settle.
            tracing::warn!(error = %e, "a shielded move's transition outcome was not noted");
        } else {
            record = after;
        }
        match sent {
            Ok(spent) => {
                ran.balance = Some(spent.balance);
                ran.unresolved = spent.unresolved;
                ran.pending_reason = spent.pending_reason;
            }
            Err(e) if refused_first && written.is_ok() => return Err(e),
            Err(e) => ran.stopped = Some(e.code().to_owned()),
        }
        if !go_on || written.is_err() {
            break;
        }
    }
    drop(held);
    ran.record = record;
    Ok(ran)
}

/// `record` given up for good: no transition of it runs again. Best effort:
/// a record that cannot be written stays as it was, and its next
/// transition's check refuses again.
async fn stop(session: &NetworkSession, wallet: WalletId, record: &MoveRecord) -> MoveRecord {
    let mut after = record.clone();
    after.dismissed = true;
    match replace(session, wallet, Some(record), &after).await {
        Ok(()) => after,
        Err(e) => {
            tracing::warn!(error = %e, "a stopped shielded move was not noted");
            record.clone()
        }
    }
}

/// A transition noted handed off whose notes all read free never reached
/// Platform, and the library holds nothing of it: it is noted planned
/// again, so a later spend of those notes reads as one elsewhere, never as
/// this move's. Only while the wallet has no unrecorded spend (whose notes
/// read free while it may still go through).
async fn settle_free(
    session: &NetworkSession,
    wallet: WalletId,
    lib: &impl ShieldedLib,
    record: MoveRecord,
) -> Result<MoveRecord, ShieldedError> {
    let handed = |s: &MoveStep| matches!(s.noted, StepNote::Sending | StepNote::Pending);
    if !record.steps.iter().any(handed) {
        return Ok(record);
    }
    let markers = (session.leases.unrecorded_spends(wallet).await)
        .map_err(|detail| PlatformError::Storage { detail })?;
    if !markers.is_empty() {
        return Ok(record);
    }
    let (free, _) = note_sets(lib).await?;
    let mut after = record.clone();
    for s in after.steps.iter_mut() {
        if handed(s) && s.notes.iter().all(|n| free.contains(n)) {
            s.noted = StepNote::Planned;
        }
    }
    if after == record {
        return Ok(record);
    }
    replace(session, wallet, Some(&record), &after).await?;
    Ok(after)
}

/// What the record's notes say of each transition, without the notes now:
/// for an outcome whose read of them failed after a transition went.
fn noted_states(record: &MoveRecord) -> Vec<StepState> {
    (record.steps.iter())
        .map(|s| match s.noted {
            StepNote::Done => StepState::Done,
            StepNote::Sending | StepNote::Pending => StepState::Pending,
            StepNote::Planned | StepNote::Refused { .. } => StepState::Ready,
        })
        .collect()
}

async fn outcome(lib: &impl ShieldedLib, ran: Ran) -> Result<ShieldedMoveOutcome, ShieldedError> {
    let states = match states_of(lib, &ran.record).await {
        Ok(states) => states,
        Err(e) if ran.record.steps.iter().any(|s| s.noted == StepNote::Done) => {
            tracing::warn!(error = %e, "a shielded move's notes could not be read after it ran");
            noted_states(&ran.record)
        }
        Err(e) => return Err(e),
    };
    let version = pool::priced_gate(lib).await.ok();
    let balance = match ran.balance {
        Some(b) => b,
        None => pool::ready_ledger(lib).await.map_or(0, |l| l.spendable),
    };
    Ok(ShieldedMoveOutcome {
        view: view_of(&ran.record, &states, version),
        balance,
        stopped: ran.stopped,
        unresolved: ran.unresolved,
        pending_reason: ran.pending_reason,
        record: None,
    })
}

fn single_view(
    to: ShieldedMoveTo,
    address: String,
    quote: &ShieldedSpendQuote,
    done: bool,
) -> ShieldedMoveView {
    ShieldedMoveView {
        id: None,
        to,
        address,
        credits: quote.credits,
        fee_credits: quote.fee_credits,
        moved_credits: if done { quote.credits } else { 0 },
        remaining_credits: 0,
        expected_duffs: quote.expected_duffs,
        transitions: 1,
        done_transitions: u32::from(done),
        state: if done {
            ShieldedMoveState::Done
        } else {
            ShieldedMoveState::Pending
        },
        created_at: crate::coins::now_secs(),
        steps: vec![quote.credits],
    }
}

fn from_spend(
    to: ShieldedMoveTo,
    quote: &ShieldedSpendQuote,
    o: ShieldedSpendOutcome,
) -> ShieldedMoveOutcome {
    let done = o.state == ShieldedSpendState::Done;
    ShieldedMoveOutcome {
        view: single_view(to, o.to, quote, done),
        balance: o.balance,
        stopped: None,
        unresolved: o.unresolved,
        pending_reason: o.pending_reason,
        record: None,
    }
}

fn from_unshield(quote: &ShieldedSpendQuote, o: UnshieldToPlatformOutcome) -> ShieldedMoveOutcome {
    let done = o.state == ShieldedSpendState::Done;
    ShieldedMoveOutcome {
        view: single_view(ShieldedMoveTo::Platform, o.to, quote, done),
        balance: o.balance,
        stopped: None,
        unresolved: o.unresolved,
        pending_reason: o.pending_reason,
        record: o.record,
    }
}

/// A move of `credits` to `to` under `grant` ([module doc](self)). A plan
/// of one transition is the ordinary spend ([`pool::unshield`],
/// [`pool::unshield_to_platform`]), unchanged. A larger one is refused
/// before anything is reserved or signed when the grant does not cover its
/// total (`platform.grant_exceeded`, the grant kept); its first transition's
/// refusal is the call's error, with no record written.
pub(crate) async fn start(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &impl ShieldedLib,
    to: ShieldedMoveTo,
    credits: u64,
    grant: &str,
    confirmed: bool,
) -> Result<ShieldedMoveOutcome, ShieldedError> {
    pool::unhooked(lib).await?;
    let (quote, steps) = move_plan(lib, to, credits).await?;
    if steps.len() <= 1 {
        return match to {
            ShieldedMoveTo::Core => {
                let o =
                    pool::unshield(session, wallet, lib, credits, None, grant, confirmed).await?;
                Ok(from_spend(to, &quote, o))
            }
            ShieldedMoveTo::Platform => {
                let o = pool::unshield_to_platform(
                    session, wallet, lib, credits, None, grant, confirmed,
                )
                .await?;
                Ok(from_unshield(&quote, o))
            }
        };
    }
    let lock = pool::wallet_lock(session, wallet);
    let _moving = lock.lock().await;
    pool::confirm_unrecorded(session, wallet, confirmed).await?;
    let (quote, steps) = move_plan(lib, to, credits).await?;
    let remaining = grant_cap(session, wallet, grant, BudgetPurpose::Credits).await?;
    if quote.total_credits > remaining {
        return Err(PlatformError::GrantExceeded {
            purpose: BudgetPurpose::Credits,
            needed: quote.total_credits,
            remaining,
        }
        .into());
    }
    let address = match to {
        ShieldedMoveTo::Core => {
            let address = lib.receive_address().await?;
            pool::core_address(lib.network(), &address)?;
            address.trim().to_owned()
        }
        ShieldedMoveTo::Platform => pool::own_platform_address(lib, None)
            .await?
            .to_bech32m_string(lib.network()),
    };
    let record = MoveRecord {
        id: hex::encode(rand::random::<[u8; 16]>()),
        to,
        address,
        created_at: crate::coins::now_secs(),
        steps,
        dismissed: false,
    };
    prune(session, wallet, lib).await;
    let ran = run(session, wallet, lib, record, grant.to_owned(), true).await?;
    outcome(lib, ran).await
}

/// Runs the rest of the unfinished move `id` under `grant`, which must
/// cover what is left of its reviewed total: `platform.grant_exceeded`
/// before anything is signed, the grant kept. Only the record's own
/// transitions run, each only as reviewed.
pub(crate) async fn finish(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &impl ShieldedLib,
    id: &str,
    grant: &str,
) -> Result<ShieldedMoveOutcome, ShieldedError> {
    pool::unhooked(lib).await?;
    let lock = pool::wallet_lock(session, wallet);
    let _moving = lock.lock().await;
    pool::confirm_unrecorded(session, wallet, false).await?;
    let record = record(session, wallet, id).await?;
    let record = settle_free(session, wallet, lib, record).await?;
    let states = states_of(lib, &record).await?;
    let view = view_of(&record, &states, None);
    if view.state != ShieldedMoveState::Unfinished {
        return outcome(
            lib,
            Ran {
                record,
                balance: None,
                stopped: None,
                unresolved: None,
                pending_reason: None,
            },
        )
        .await;
    }
    let remaining = grant_cap(session, wallet, grant, BudgetPurpose::Credits).await?;
    if view.remaining_credits > remaining {
        return Err(PlatformError::GrantExceeded {
            purpose: BudgetPurpose::Credits,
            needed: view.remaining_credits,
            remaining,
        }
        .into());
    }
    let ran = run(session, wallet, lib, record, grant.to_owned(), false).await?;
    outcome(lib, ran).await
}

/// Gives up the rest of the move `id`: no transition of it runs again. A
/// transition the library holds still finishes.
pub(crate) async fn dismiss(
    session: &Arc<NetworkSession>,
    wallet: WalletId,
    lib: &impl ShieldedLib,
    id: &str,
) -> Result<ShieldedMoveView, ShieldedError> {
    let lock = pool::wallet_lock(session, wallet);
    let _moving = lock.lock().await;
    let before = record(session, wallet, id).await?;
    let mut after = before.clone();
    after.dismissed = true;
    if after != before {
        replace(session, wallet, Some(&before), &after).await?;
    }
    let states = states_of(lib, &after).await?;
    Ok(view_of(&after, &states, pool::priced_gate(lib).await.ok()))
}

/// The wallet's moves, oldest first.
pub(crate) async fn views(
    session: &NetworkSession,
    wallet: WalletId,
    lib: &impl ShieldedLib,
) -> Result<Vec<ShieldedMoveView>, ShieldedError> {
    // Settled only while no move or spend of the wallet runs: one that
    // runs may hand a transition off between its note and its reservation.
    // Best effort: a record that cannot be settled reads as it is.
    let lock = pool::wallet_lock(session, wallet);
    let idle = lock.try_lock().ok();
    let mut all = records(session, wallet).await?;
    if all.is_empty() {
        return Ok(Vec::new());
    }
    if idle.is_some() {
        for r in all.iter_mut() {
            match settle_free(session, wallet, lib, r.clone()).await {
                Ok(settled) => *r = settled,
                Err(e) => tracing::warn!(error = %e, "a shielded move record was not settled"),
            }
        }
    }
    drop(idle);
    let (free, spent) = note_sets(lib).await?;
    let version = pool::priced_gate(lib).await.ok();
    Ok((all.iter())
        .map(|r| {
            let states: Vec<StepState> = (r.steps.iter())
                .map(|s| step_state(s, &free, &spent))
                .collect();
            view_of(r, &states, version)
        })
        .collect())
}

#[cfg(test)]
pub(crate) mod plan_tests {
    use super::*;

    pub(crate) fn plan_of(
        notes: &[ShieldedNote],
        credits: u64,
        to: ShieldedMoveTo,
        version: &PlatformVersion,
    ) -> Option<Vec<MoveStep>> {
        plan(
            notes,
            credits,
            to.kind(),
            version,
            limits(to, version).unwrap(),
        )
        .unwrap()
    }

    pub(crate) async fn write(session: &NetworkSession, wallet: WalletId, record: &MoveRecord) {
        replace(session, wallet, None, record).await.unwrap();
    }

    pub(crate) async fn read_all(session: &NetworkSession, wallet: WalletId) -> Vec<MoveRecord> {
        records(session, wallet).await.unwrap()
    }

    pub(crate) fn whole_of(
        notes: &[ShieldedNote],
        to: ShieldedMoveTo,
        version: &PlatformVersion,
    ) -> (u64, bool) {
        whole(
            notes,
            to.kind(),
            version,
            limits(to, version).unwrap(),
            MAX_TRANSITIONS,
        )
        .unwrap()
    }
}
