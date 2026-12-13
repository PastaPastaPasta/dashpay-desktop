//! A move out of Shielded larger than one transition carries
//! (`shielded_move`): its plan and Max, one grant for every transition, a
//! stop before any transition that differs from the review, and a resume
//! after a stop or a kill at each boundary that never sends a transition
//! twice.

use std::time::Instant;

use dpp::shielded::compute_shielded_unshield_fee;
use dpp::shielded::compute_shielded_withdrawal_fee;

use super::super::shielded::ShieldedSpendQuote;
use super::super::shielded_move::plan_tests::{plan_of, read_all, whole_of, write};
use super::super::shielded_move::{
    self as moves, MoveRecord, MoveStep, ShieldedMoveState as State, ShieldedMoveTo as To, StepNote,
};
use super::*;

const DASH: u64 = 100_000_000_000;

fn wfee(notes: usize) -> u64 {
    compute_shielded_withdrawal_fee(notes.max(2), version(LATEST)).unwrap()
}

fn ufee(notes: usize) -> u64 {
    compute_shielded_unshield_fee(notes.max(2), version(LATEST)).unwrap()
}

/// Six notes of 1 DASH and three of 0.5: 7.5 DASH that one transition
/// cannot move.
fn nine() -> Vec<ShieldedNote> {
    let mut notes: Vec<ShieldedNote> = (10..16).map(|n| note(n, DASH)).collect();
    notes.extend((16..19).map(|n| note(n, DASH / 2)));
    notes
}

fn wallet_of(notes: Vec<ShieldedNote>) -> Arc<FakeShielded> {
    let lib = Arc::new(FakeShielded::default());
    *lib.notes_now.lock().unwrap() = Some(notes);
    lib.consumes.store(true, Ordering::SeqCst);
    lib
}

fn start(
    fx: &Fixture,
    lib: &Arc<FakeShielded>,
    to: To,
    credits: u64,
    grant: &str,
) -> Result<moves::ShieldedMoveOutcome, ShieldedError> {
    let (wallet, grant) = (fx.wallet, grant.to_owned());
    run(fx, lib, move |s, lib| async move {
        moves::start(&s, wallet, &*lib, to, credits, &grant, false).await
    })
}

fn finish(
    fx: &Fixture,
    lib: &Arc<FakeShielded>,
    id: &str,
    grant: &str,
) -> Result<moves::ShieldedMoveOutcome, ShieldedError> {
    let (wallet, id, grant) = (fx.wallet, id.to_owned(), grant.to_owned());
    run(fx, lib, move |s, lib| async move {
        moves::finish(&s, wallet, &*lib, &id, &grant).await
    })
}

fn quote(
    fx: &Fixture,
    lib: &Arc<FakeShielded>,
    to: To,
    credits: u64,
) -> Result<ShieldedSpendQuote, ShieldedError> {
    run(fx, lib, move |_, lib| async move {
        moves::move_quote(&*lib, to, credits).await
    })
}

fn records(fx: &Fixture) -> Vec<MoveRecord> {
    let (s, wallet) = (Arc::clone(&fx.s), fx.wallet);
    fx.engine
        .block_on(async move { read_all(&s, wallet).await })
}

fn put(fx: &Fixture, record: &MoveRecord) {
    let (s, wallet, record) = (Arc::clone(&fx.s), fx.wallet, record.clone());
    fx.engine
        .block_on(async move { write(&s, wallet, &record).await });
}

/// A record of the plan of `credits` over `notes` to the wallet's receive
/// address, each step noted as `notes_of` says.
fn record_of(notes: &[ShieldedNote], credits: u64, noted: &[StepNote]) -> MoveRecord {
    let mut steps = plan_of(notes, credits, To::Core, version(LATEST)).unwrap();
    for (s, n) in steps.iter_mut().zip(noted) {
        s.noted = n.clone();
    }
    MoveRecord {
        id: "feed".into(),
        to: To::Core,
        address: core_address(9).to_string(),
        created_at: 1,
        steps,
        dismissed: false,
    }
}

/// Marks spent, in `lib`, the notes of `step` (Platform executed it).
fn spend_notes(lib: &FakeShielded, step: &MoveStep) {
    let gone: HashSet<String> = step.notes.iter().cloned().collect();
    let mut now = lib.notes_now.lock().unwrap();
    let notes = now.clone().unwrap();
    let mut all = lib.all_notes.lock().unwrap();
    let mut every = all.clone().unwrap_or_else(|| notes.clone());
    for n in every.iter_mut() {
        if gone.contains(&hex::encode(n.nullifier)) {
            n.is_spent = true;
        }
    }
    *all = Some(every);
    *now = Some(
        (notes.into_iter())
            .filter(|n| !gone.contains(&hex::encode(n.nullifier)))
            .collect(),
    );
}

/// Takes `step`'s notes out of the free set without spending them (the
/// library holds them for a transition it finishes).
fn hold_notes(lib: &FakeShielded, step: &MoveStep) {
    let gone: HashSet<String> = step.notes.iter().cloned().collect();
    let mut now = lib.notes_now.lock().unwrap();
    let notes = now.clone().unwrap();
    *now = Some(
        (notes.into_iter())
            .filter(|n| !gone.contains(&hex::encode(n.nullifier)))
            .collect(),
    );
}

// MARK: the plan and Max

/// The formula: one transition moves the six largest notes less their fee;
/// a move moves every note less the fee of each transition.
#[test]
fn max_is_every_note_less_each_transitions_fee() {
    let v = version(LATEST);
    let notes = nine();
    let one = 6 * DASH - wfee(6);
    let all = 6 * DASH + 3 * (DASH / 2) - wfee(6) - wfee(3);
    assert_eq!(whole_of(&notes, To::Core, v), (all, true));
    let steps = plan_of(&notes, all, To::Core, v).unwrap();
    assert_eq!(
        steps.iter().map(|s| (s.credits, s.fee)).collect::<Vec<_>>(),
        vec![(one, wfee(6)), (3 * (DASH / 2) - wfee(3), wfee(3))]
    );
    assert_eq!(steps[0].notes.len(), 6);
    assert_eq!(steps[1].notes.len(), 3);
    let to_platform = 6 * DASH + 3 * (DASH / 2) - ufee(6) - ufee(3);
    assert_eq!(whole_of(&notes, To::Platform, v), (to_platform, true));

    // At the one-transition cap and under it: one transition, its own fee.
    let at_cap = plan_of(&notes, one, To::Core, v).unwrap();
    assert_eq!(at_cap.len(), 1);
    assert_eq!(at_cap[0].fee, wfee(6));
    let under = plan_of(&notes, DASH, To::Core, v).unwrap();
    assert_eq!(under.len(), 1);
    assert_eq!(under[0].fee, wfee(2));
    // Just above the cap: two, the first spending its six notes whole.
    let above = plan_of(&notes, one + DASH / 10, To::Core, v).unwrap();
    assert_eq!(above.len(), 2);
    assert_eq!(above[0].credits, one);
    assert_eq!(above[1].credits, DASH / 10);
}

/// The owner's case: 17.04 held, the six largest move 14.80 after their
/// fee, the other 2.24 in four notes.
#[test]
fn the_owners_case_moves_17_03_in_two_transitions() {
    let v = version(LATEST);
    let big = (14_80 * DASH / 100 + wfee(6)) / 6;
    let mut notes: Vec<ShieldedNote> = (10..16).map(|n| note(n, big)).collect();
    let small = (17_04 * DASH / 100 - 6 * big) / 4;
    notes.extend((16..20).map(|n| note(n, small)));
    let (all, every) = whole_of(&notes, To::Core, v);
    assert!(every);
    assert_eq!(all, 6 * big + 4 * small - wfee(6) - wfee(4));
    let one = whole_of(&notes[..6], To::Core, v).0;
    assert_eq!(one, 6 * big - wfee(6));
    eprintln!(
        "owner's case: one transition {one}, every note {all}, fees {} + {}",
        wfee(6),
        wfee(4)
    );
}

/// Many small receipts: Max stops at the ceiling of transitions, and says
/// the notes are not all taken.
#[test]
fn max_stops_at_the_ceiling_of_transitions() {
    let v = version(LATEST);
    let notes: Vec<ShieldedNote> = (0..60).map(|n| note(n, DASH / 10)).collect();
    let (all, every) = whole_of(&notes, To::Core, v);
    assert_eq!(all, 8 * (6 * (DASH / 10) - wfee(6)));
    assert!(!every);
    assert!(plan_of(&notes, all, To::Core, v).unwrap().len() == moves::MAX_TRANSITIONS);
    assert!(plan_of(&notes, all + 1, To::Core, v).is_none());
}

/// A note worth less than the fee of its action, and a last transition
/// under the withdrawal minimum, are left out of Max.
#[test]
fn a_transition_under_its_fee_or_the_minimum_is_left_out() {
    let v = version(LATEST);
    let all = 6 * DASH + 3 * (DASH / 2) - wfee(6) - wfee(3);
    let mut notes = nine();
    let action = wfee(3) - wfee(2);
    notes.extend((30..33).map(|n| note(n, action / 2)));
    assert_eq!(whole_of(&notes, To::Core, v), (all, false));

    let min = Rules::at(v).unwrap().min;
    let mut notes: Vec<ShieldedNote> = (10..22).map(|n| note(n, DASH)).collect();
    notes.push(note(40, min));
    let twelve = 12 * DASH - 2 * wfee(6);
    assert_eq!(whole_of(&notes, To::Core, v), (twelve, false));
    assert!(plan_of(&notes, twelve + 1, To::Core, v).is_none());
}

/// The quote above the cap is the plan's totals; above the plan's most,
/// `insufficient_funds` whose figures give that most in one derivation.
#[test]
fn the_quote_sums_the_fees_and_a_refusal_names_the_most() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let q = quote(&fx, &lib, To::Core, all).unwrap();
    assert_eq!(q.credits, all);
    assert_eq!(q.fee_credits, wfee(6) + wfee(3));
    assert_eq!(q.total_credits, 7 * DASH + DASH / 2);
    assert_eq!(q.grant.max_credits, q.total_credits);
    let v = version(LATEST);
    let arrives = expected_duffs(6 * DASH - wfee(6), v).unwrap()
        + expected_duffs(3 * (DASH / 2) - wfee(3), v).unwrap();
    assert_eq!(q.expected_duffs, Some(arrives));

    let probe = 7 * DASH + DASH / 2;
    let e = quote(&fx, &lib, To::Core, probe).unwrap_err();
    let ShieldedError::InsufficientFunds { needed, available } = e else {
        panic!("{e:?}")
    };
    assert_eq!(available - (needed - probe), all);

    // The ordinary quote of one transition is unchanged.
    let one = quote(&fx, &lib, To::Core, DASH).unwrap();
    let single = run(&fx, &lib, |_, lib| async move {
        pool::unshield_quote(&*lib, DASH, None).await
    })
    .unwrap();
    assert_eq!(one, single);
}

// MARK: moves

/// Max from Shielded moves every note in two transitions under one grant of
/// the reviewed total; the grant is charged exactly that.
#[test]
fn a_move_of_every_note_runs_two_transitions_under_one_grant() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let lease = fx.flow(FlowKind::ShieldedSpend, vec![fx.grant(7 * DASH + DASH / 2)]);
    let started = Instant::now();
    let got = start(&fx, &lib, To::Core, all, &lease).unwrap();
    eprintln!("two transitions in the harness: {:?}", started.elapsed());
    assert_eq!(got.view.state, State::Done);
    assert_eq!(got.view.moved_credits, all);
    assert_eq!(got.view.fee_credits, wfee(6) + wfee(3));
    assert_eq!((got.view.transitions, got.view.done_transitions), (2, 2));
    let spent = lib.spent();
    assert_eq!(
        spent
            .iter()
            .map(|s| (s.operation, s.credits))
            .collect::<Vec<_>>(),
        vec![
            ("withdraw", 6 * DASH - wfee(6)),
            ("withdraw", 3 * (DASH / 2) - wfee(3))
        ]
    );
    assert_eq!(spent[0].to, spent[1].to, "one address for every transition");
    assert_eq!(fx.credits_spent(&lease), 7 * DASH + DASH / 2);
    assert!(lib.notes_now.lock().unwrap().as_ref().unwrap().is_empty());
    let kept = records(&fx);
    assert_eq!(kept.len(), 1);
    assert!(kept[0].steps.iter().all(|s| s.noted == StepNote::Done));
}

/// A vault grant (not a lease) is redeemed once and covers both
/// transitions.
#[test]
fn one_vault_grant_covers_every_transition() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let grant = fx.grant(7 * DASH + DASH / 2);
    let got = start(
        &fx,
        &lib,
        To::Platform,
        all + wfee(6) + wfee(3) - ufee(6) - ufee(3),
        &grant,
    )
    .unwrap();
    assert_eq!(got.view.state, State::Done);
    assert_eq!(lib.spent().len(), 2);
    assert!(lib.spent().iter().all(|s| s.operation == "unshield"));
    assert!(!fx.unused(&grant));
}

/// At or under the cap the move is the ordinary spend: one transition, its
/// fee, no record.
#[test]
fn at_the_cap_a_move_is_one_ordinary_transition() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let one = 6 * DASH - wfee(6);
    let lease = fx.flow(FlowKind::ShieldedSpend, vec![fx.grant(6 * DASH)]);
    let got = start(&fx, &lib, To::Core, one, &lease).unwrap();
    assert_eq!(got.view.state, State::Done);
    assert_eq!(got.view.id, None);
    assert_eq!(lib.spent().len(), 1);
    assert_eq!(fx.credits_spent(&lease), 6 * DASH);
    assert!(records(&fx).is_empty());
}

/// A grant short of the plan's total is refused before anything: the grant
/// kept, nothing sent, no record.
#[test]
fn a_grant_short_of_the_total_is_refused_before_anything() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let grant = fx.grant(7 * DASH);
    let e = start(&fx, &lib, To::Core, all, &grant).unwrap_err();
    assert_eq!(e.code(), "platform.grant_exceeded");
    assert!(fx.unused(&grant));
    assert!(lib.spent().is_empty());
    assert!(records(&fx).is_empty());
}

/// A note of the second transition spent elsewhere after the first: the
/// move stops before signing it, says what moved, and keeps the rest.
#[test]
fn a_note_spent_elsewhere_stops_the_move_before_its_transition() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    *lib.after_spend.lock().unwrap() = Some(Box::new(|n, lib: &FakeShielded| {
        if n == 0 {
            let mut now = lib.notes_now.lock().unwrap();
            now.as_mut().unwrap().retain(|n| n.position != 18);
        }
    }));
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let grant = fx.grant(7 * DASH + DASH / 2);
    let got = start(&fx, &lib, To::Core, all, &grant).unwrap();
    assert_eq!(got.view.state, State::Stopped);
    assert_eq!(got.view.moved_credits, 6 * DASH - wfee(6));
    assert_eq!(got.stopped.as_deref(), Some("shielded.coins_changed"));
    assert_eq!(
        lib.spent().len(),
        1,
        "the second transition was never signed"
    );
    // Nothing resumes it.
    let id = got.view.id.unwrap();
    let again = finish(&fx, &lib, &id, &fx.grant(DASH)).unwrap();
    assert_eq!(again.view.state, State::Stopped);
    assert_eq!(lib.spent().len(), 1);
}

/// A transition whose fee would differ from the review stops the move
/// before it is signed.
#[test]
fn a_fee_unlike_the_review_stops_before_signing() {
    let fx = Fixture::new(0);
    let notes = nine();
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let mut record = record_of(&notes, all, &[StepNote::Done, StepNote::Planned]);
    record.steps[1].fee += 1;
    let lib = wallet_of(notes);
    spend_notes(&lib, &record.steps[0]);
    put(&fx, &record);
    let got = finish(&fx, &lib, "feed", &fx.grant(2 * DASH)).unwrap();
    assert_eq!(got.view.state, State::Stopped);
    assert_eq!(got.view.moved_credits, 6 * DASH - wfee(6));
    assert_eq!(got.stopped.as_deref(), Some("shielded.coins_changed"));
    assert!(lib.spent().is_empty());
    assert!(records(&fx)[0].dismissed, "it never runs again");
    let again = finish(&fx, &lib, "feed", &fx.grant(2 * DASH)).unwrap();
    assert_eq!(again.view.state, State::Stopped);
    assert!(lib.spent().is_empty());
}

/// The first transition refused with nothing sent: the call's error, and
/// nothing of the move runs later.
#[test]
fn a_refused_first_transition_is_the_calls_error_and_never_runs_later() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    *lib.fail_at.lock().unwrap() = Some((0, PlatformWalletError::ShieldedBuildError("x".into())));
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let e = start(&fx, &lib, To::Core, all, &fx.grant(7 * DASH + DASH / 2)).unwrap_err();
    assert_eq!(lib.spent().len(), 1);
    let kept = records(&fx);
    assert_eq!(kept.len(), 1);
    assert!(kept[0].dismissed, "{e:?}");
    let got = finish(&fx, &lib, &kept[0].id, &fx.grant(10 * DASH)).unwrap();
    assert_eq!(got.view.state, State::Stopped);
    assert_eq!(got.view.moved_credits, 0);
    assert_eq!(lib.spent().len(), 1);
}

/// A transition noted handed off whose notes read free is noted planned
/// again at the next read, so a later spend of those notes elsewhere never
/// counts as this move's.
#[test]
fn a_handed_off_transition_whose_notes_read_free_is_planned_again() {
    let fx = Fixture::new(0);
    let notes = nine();
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let record = record_of(&notes, all, &[StepNote::Done, StepNote::Sending]);
    let lib = wallet_of(notes);
    spend_notes(&lib, &record.steps[0]);
    put(&fx, &record);
    let wallet = fx.wallet;
    let read = |fx: &Fixture, lib: &Arc<FakeShielded>| {
        run(fx, lib, move |s, lib| async move {
            moves::views(&s, wallet, &*lib).await
        })
        .unwrap()
    };
    assert_eq!(read(&fx, &lib)[0].state, State::Unfinished);
    assert_eq!(records(&fx)[0].steps[1].noted, StepNote::Planned);
    // Another payment then takes those notes.
    spend_notes(&lib, &record.steps[1]);
    let after = read(&fx, &lib);
    assert_eq!(after[0].state, State::Stopped);
    assert_eq!(after[0].moved_credits, 6 * DASH - wfee(6));
}

/// While the wallet holds a spend whose record was lost, a finish is
/// refused as any send is, before the grant: nothing signed.
#[test]
fn a_finish_waits_for_an_unrecorded_spend() {
    let fx = Fixture::new(0);
    let notes = nine();
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let record = record_of(&notes, all, &[StepNote::Done, StepNote::Planned]);
    let lib = wallet_of(notes);
    spend_notes(&lib, &record.steps[0]);
    put(&fx, &record);
    let (s, wallet) = (Arc::clone(&fx.s), fx.wallet);
    fx.engine
        .block_on(async move {
            (s.leases)
                .record_unrecorded_spend(wallet, [9; 32], [7; 32], vec![[200; 32]])
                .await
        })
        .unwrap();
    let grant = fx.grant(10 * DASH);
    let e = finish(&fx, &lib, "feed", &grant).unwrap_err();
    assert_eq!(e.code(), "shielded.unrecorded_spend");
    assert!(fx.unused(&grant));
    assert!(lib.spent().is_empty());
}

/// A refusal of the second transition with nothing sent leaves the move
/// unfinished; a finish runs only the rest.
#[test]
fn a_refused_transition_resumes_and_runs_only_the_rest() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    *lib.fail_at.lock().unwrap() = Some((1, PlatformWalletError::ShieldedBuildError("x".into())));
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let got = start(&fx, &lib, To::Core, all, &fx.grant(7 * DASH + DASH / 2)).unwrap();
    assert_eq!(got.view.state, State::Unfinished);
    assert_eq!(got.view.moved_credits, 6 * DASH - wfee(6));
    let rest = 3 * (DASH / 2);
    assert_eq!(got.view.remaining_credits, rest);
    let id = got.view.id.unwrap();

    // Short of what is left: refused, nothing signed.
    let short = fx.grant(rest - 1);
    assert_eq!(
        finish(&fx, &lib, &id, &short).unwrap_err().code(),
        "platform.grant_exceeded"
    );
    assert!(fx.unused(&short));
    assert_eq!(lib.spent().len(), 2);

    let lease = fx.flow(FlowKind::ShieldedSpend, vec![fx.grant(10 * DASH)]);
    let done = finish(&fx, &lib, &id, &lease).unwrap();
    assert_eq!(done.view.state, State::Done);
    assert_eq!(done.view.moved_credits, all);
    assert_eq!(fx.credits_spent(&lease), rest, "only the reviewed rest");
    assert_eq!(lib.spent().len(), 3);
    // Idempotent: a second finish sends nothing.
    let again = finish(&fx, &lib, &id, &fx.grant(10 * DASH)).unwrap();
    assert_eq!(again.view.state, State::Done);
    assert_eq!(lib.spent().len(), 3);
}

/// An unconfirmed second transition leaves the move pending: nothing runs
/// it again.
#[test]
fn an_unconfirmed_transition_is_pending_and_never_sent_again() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    *lib.fail_at.lock().unwrap() = Some((
        1,
        PlatformWalletError::ShieldedSpendUnconfirmed {
            operation: "withdraw",
            reason: "timeout".into(),
        },
    ));
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let got = start(&fx, &lib, To::Core, all, &fx.grant(7 * DASH + DASH / 2)).unwrap();
    assert_eq!(got.view.state, State::Pending);
    let id = got.view.id.unwrap();
    let record = &records(&fx)[0];
    assert_eq!(record.steps[1].noted, StepNote::Pending);
    hold_notes(&lib, &record.steps[1]);
    let again = finish(&fx, &lib, &id, &fx.grant(10 * DASH)).unwrap();
    assert_eq!(again.view.state, State::Pending);
    assert_eq!(lib.spent().len(), 2);
}

// MARK: kill and resume

/// The app was killed at each boundary of a two-transition move; a finish
/// after the restart sends exactly the transitions that never went.
#[test]
fn a_kill_at_every_boundary_resumes_without_sending_twice() {
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    struct Cell {
        name: &'static str,
        noted: [StepNote; 2],
        /// Step 0's notes: spent (Platform executed it) or held.
        first: Option<bool>,
        second: Option<bool>,
        state: State,
        after: State,
        sent: usize,
    }
    use StepNote::*;
    let cells = [
        Cell {
            name: "record written, first not handed off",
            noted: [Sending, Planned],
            first: None,
            second: None,
            state: State::Unfinished,
            after: State::Done,
            sent: 2,
        },
        Cell {
            name: "first sent and executed, not noted",
            noted: [Sending, Planned],
            first: Some(true),
            second: None,
            state: State::Unfinished,
            after: State::Done,
            sent: 1,
        },
        Cell {
            name: "first sent, held by the library",
            noted: [Sending, Planned],
            first: Some(false),
            second: None,
            state: State::Pending,
            after: State::Pending,
            sent: 0,
        },
        Cell {
            name: "between transitions",
            noted: [Done, Planned],
            first: Some(true),
            second: None,
            state: State::Unfinished,
            after: State::Done,
            sent: 1,
        },
        Cell {
            name: "second handed off, not sent",
            noted: [Done, Sending],
            first: Some(true),
            second: None,
            state: State::Unfinished,
            after: State::Done,
            sent: 1,
        },
        Cell {
            name: "second sent and held",
            noted: [Done, Sending],
            first: Some(true),
            second: Some(false),
            state: State::Pending,
            after: State::Pending,
            sent: 0,
        },
        Cell {
            name: "after the last, before its note",
            noted: [Done, Sending],
            first: Some(true),
            second: Some(true),
            state: State::Done,
            after: State::Done,
            sent: 0,
        },
    ];
    for cell in cells {
        let fx = Fixture::new(0);
        let notes = nine();
        let record = record_of(&notes, all, &cell.noted);
        let lib = wallet_of(notes);
        for (i, gone) in [cell.first, cell.second].into_iter().enumerate() {
            match gone {
                Some(true) => spend_notes(&lib, &record.steps[i]),
                Some(false) => hold_notes(&lib, &record.steps[i]),
                None => {}
            }
        }
        put(&fx, &record);
        let views = run(&fx, &lib, {
            let wallet = fx.wallet;
            move |s, lib| async move { moves::views(&s, wallet, &*lib).await }
        })
        .unwrap();
        assert_eq!(views[0].state, cell.state, "{}", cell.name);
        let lease = fx.flow(FlowKind::ShieldedSpend, vec![fx.grant(10 * DASH)]);
        let got = finish(&fx, &lib, "feed", &lease).unwrap();
        assert_eq!(got.view.state, cell.after, "{}", cell.name);
        assert_eq!(lib.spent().len(), cell.sent, "{}", cell.name);
        let charged: u64 = (record.steps.iter().rev().take(cell.sent))
            .map(|s| s.credits + s.fee)
            .sum();
        if cell.sent > 0 {
            assert_eq!(fx.credits_spent(&lease), charged, "{}", cell.name);
        }
    }
}

/// A dismissed move runs nothing more.
#[test]
fn a_dismissed_move_runs_nothing() {
    let fx = Fixture::new(0);
    let notes = nine();
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let record = record_of(&notes, all, &[StepNote::Done, StepNote::Planned]);
    let lib = wallet_of(notes);
    spend_notes(&lib, &record.steps[0]);
    put(&fx, &record);
    let wallet = fx.wallet;
    let view = run(&fx, &lib, move |s, lib| async move {
        moves::dismiss(&s, wallet, &*lib, "feed").await
    })
    .unwrap();
    assert_eq!(view.state, State::Stopped);
    assert_eq!(view.moved_credits, 6 * DASH - wfee(6));
    let got = finish(&fx, &lib, "feed", &fx.grant(10 * DASH)).unwrap();
    assert_eq!(got.view.state, State::Stopped);
    assert!(lib.spent().is_empty());
}

/// A step refused earlier whose notes something else spent is not counted
/// as moved.
#[test]
fn notes_spent_by_another_spend_never_count_as_moved() {
    let fx = Fixture::new(0);
    let notes = nine();
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let record = record_of(
        &notes,
        all,
        &[
            StepNote::Done,
            StepNote::Refused {
                code: "platform.unavailable".into(),
            },
        ],
    );
    let lib = wallet_of(notes);
    spend_notes(&lib, &record.steps[0]);
    spend_notes(&lib, &record.steps[1]);
    put(&fx, &record);
    let got = finish(&fx, &lib, "feed", &fx.grant(10 * DASH)).unwrap();
    assert_eq!(got.view.state, State::Stopped);
    assert_eq!(got.view.moved_credits, 6 * DASH - wfee(6));
    assert!(lib.spent().is_empty());
}

/// The lease ends after the first transition (its key lapsed, or the vault
/// locked): the second is not signed, the move is unfinished, and a finish
/// under a new grant of what is left runs it.
#[test]
fn a_lease_that_ends_mid_move_stops_before_signing_and_resumes() {
    let fx = Fixture::new(0);
    let lib = wallet_of(nine());
    let lease = fx.flow(FlowKind::ShieldedSpend, vec![fx.grant(7 * DASH + DASH / 2)]);
    let (s, wallet, l) = (Arc::clone(&fx.s), fx.wallet, lease.clone());
    *lib.after_spend.lock().unwrap() = Some(Box::new(move |n, _: &FakeShielded| {
        if n == 0 {
            s.lease_for(&wallet, &l).unwrap().unwrap().end();
        }
    }));
    let all = 7 * DASH + DASH / 2 - wfee(6) - wfee(3);
    let got = start(&fx, &lib, To::Core, all, &lease).unwrap();
    assert_eq!(got.view.state, State::Unfinished);
    assert!(got.stopped.is_some());
    assert_eq!(got.view.moved_credits, 6 * DASH - wfee(6));
    assert_eq!(lib.spent().len(), 1, "nothing signed after the lease ended");
    assert_eq!(records(&fx)[0].steps[1].noted, StepNote::Planned);
    let id = got.view.id.unwrap();
    let done = finish(&fx, &lib, &id, &fx.grant(got.view.remaining_credits)).unwrap();
    assert_eq!(done.view.state, State::Done);
    assert_eq!(lib.spent().len(), 2);
}
