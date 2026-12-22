//! `Governance::vote` end to end on a regtest session (MG-05 §5, §7): a
//! voting lease, the vault's vote signer, the dispatch fence and the store.

use std::collections::HashMap;
use std::sync::Arc;

use dashcore::hashes::hash160;
use dashcore::{OutPoint, Txid};
use dpp::secp256k1::{PublicKey, SecretKey};
use dw_governance::object::{GovernanceObject, display_hex};
use dw_governance::store::ResolvedMasternode;
use dw_governance::sync::{Phase, Shared};
use dw_governance::vote::GovernanceVote;
use dw_vault::{Credential, GrantPurpose};

use super::super::collateral::tests::{snapshot, summary};
use super::super::kept_votes::KeptVotes;
use super::super::reads::now;
use super::super::{Governance, GovernanceError, NameVotingKey, VoteCast, VoteOutcome};
use crate::masternode_keys::MasternodeKeyRole;
use crate::masternodes::AttachedKeyRole;
use crate::masternodes::follow::set_key_id;
use crate::platform::FlowKind;
use crate::platform::lease::session_tests::{Fixture, fixture};
use crate::platform::lease::{
    AdmitRequest, ArtifactId, ArtifactKind, DispatchScope, Outcome, Verdict,
};
use crate::platform::{DispatchState, LeaseStateView};

/// The list's masternodes: A and B vote with the keychain keys at indexes
/// 0 and 3, C with an attached key, D's key is someone else's, E's
/// collateral is unresolved, G is only listed, and H has an attached key
/// that is not the list's.
const A: [u8; 32] = [0xa1; 32];
const B: [u8; 32] = [0xb2; 32];
const C: [u8; 32] = [0xc3; 32];
const D: [u8; 32] = [0xd4; 32];
const E: [u8; 32] = [0xe5; 32];
const G: [u8; 32] = [0x67; 32];
const H: [u8; 32] = [0x78; 32];
/// Not listed.
const F: [u8; 32] = [0xf6; 32];
const ATTACHED: [u8; 32] = [7; 32];
/// A second wallet's mnemonic (the BIP39 test vector after the fixture's).
const OTHER_PHRASE: &str =
    "legal winner thank year wave sausage worth useful legal winner thank yellow";
/// H's attached key, whose id is not H's listed `[0x11; 20]`.
const STRAY: [u8; 32] = [8; 32];

struct Voting {
    f: Fixture,
    gov: Governance,
    proposal: String,
    parent: [u8; 32],
    collateral: HashMap<[u8; 32], OutPoint>,
    /// The time every vote of the tests is stamped with: a batch repeated
    /// is the same vote, whatever the clock did between them.
    time: i64,
}

fn collateral_of(mn: &[u8; 32]) -> OutPoint {
    OutPoint::new(Txid::from_byte_array([mn[0] ^ 0xff; 32]), 1)
}

fn key_id(secret: [u8; 32]) -> [u8; 20] {
    let sk = SecretKey::from_secret_bytes(secret).unwrap();
    hash160::Hash::hash(&PublicKey::from_secret_key(&sk).serialize()).to_byte_array()
}

/// A synced store holding one proposal and the list above, with A–D's and
/// H's collaterals resolved.
fn voting() -> Voting {
    seeded(fixture(false), now())
}

/// [`voting`] on `f`, its proposal made at `t`.
fn seeded(f: Fixture, t: i64) -> Voting {
    let gov = f.session.governance();
    let keys = f
        .engine
        .block_on(
            f.session
                .masternode_keys(f.wallet, MasternodeKeyRole::Voting, 0, 20),
        )
        .unwrap();
    let id = |index: usize| {
        let pk = hex::decode(&keys[index].public_key_hex).unwrap();
        hash160::Hash::hash(&pk).to_byte_array()
    };
    // Each attached key's id as `attach_key` records it.
    let appdb = f.session.live().unwrap().appdb;
    for (mn, key) in [(C, ATTACHED), (H, STRAY)] {
        f.engine
            .block_on(
                f.session
                    .vault_op(move |v| v.store_masternode_key(&mn, "voting", &key)),
            )
            .unwrap();
        set_key_id(
            &appdb,
            &display_hex(&mn),
            AttachedKeyRole::Voting,
            Some(key_id(key)),
        )
        .unwrap();
    }

    let rt = &f.session.governance;
    rt.set_enabled_flag(true);
    rt.shared.progress().last_synced_at = Some(1);
    let data = format!(
        r#"{{"end_epoch":{},"name":"p","payment_address":"yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf","payment_amount":5,"start_epoch":1,"type":1,"url":"http://x.y"}}"#,
        t + 100_000
    );
    let p = GovernanceObject::new_proposal(1, t - 10, data.into_bytes());
    let parent = p.hash();
    {
        let mut store = rt.shared.store();
        store.set_confirmations(1);
        store.add_object(p, None, t).unwrap();
    }
    let entries = [
        (A, id(0)),
        (B, id(3)),
        (C, key_id(ATTACHED)),
        (D, [9; 20]),
        (E, id(5)),
        (G, [8; 20]),
        (H, [0x11; 20]),
    ];
    rt.apply_list(snapshot(
        entries
            .iter()
            .map(|(h, k)| summary(*h, *k, false))
            .collect(),
    ));
    let collateral: HashMap<_, _> = [A, B, C, D, H]
        .iter()
        .map(|h| (*h, collateral_of(h)))
        .collect();
    let resolved = entries
        .iter()
        .filter_map(|(h, k)| {
            Some((
                *collateral.get(h)?,
                ResolvedMasternode {
                    pro_tx_hash: *h,
                    voting_key_id: *k,
                    operator_key: [2; 48],
                    weight: 1,
                },
            ))
        })
        .collect();
    rt.shared.store().set_resolved(resolved);
    Voting {
        f,
        gov,
        proposal: display_hex(&parent),
        parent,
        collateral,
        time: t,
    }
}

impl Voting {
    fn grant(&self) -> String {
        self.f.grant(GrantPurpose::Governance, Credential::None)
    }

    fn vote(
        &self,
        outcome: VoteOutcome,
        mns: &[[u8; 32]],
        grant: String,
    ) -> Result<Vec<VoteCast>, GovernanceError> {
        self.vote_at(outcome, mns, grant, self.time)
    }

    fn vote_at(
        &self,
        outcome: VoteOutcome,
        mns: &[[u8; 32]],
        grant: String,
        time: i64,
    ) -> Result<Vec<VoteCast>, GovernanceError> {
        let mns = mns.iter().map(display_hex).collect();
        self.f.engine.block_on(self.gov.vote_stamped(
            self.f.wallet,
            self.proposal.clone(),
            outcome,
            mns,
            grant,
            move || time,
        ))
    }

    /// The outpoints of the store's current votes on the proposal.
    fn stored(&self) -> Vec<OutPoint> {
        let store = self.f.session.governance.shared.store();
        let mut out: Vec<_> = store.votes_on(&self.parent).map(|v| v.outpoint).collect();
        out.sort();
        out
    }

    /// The session's leases that are not ended.
    fn leases(&self) -> usize {
        let views = self.f.session.leases().unwrap();
        views
            .iter()
            .filter(|l| l.state != LeaseStateView::Ended)
            .count()
    }
}

fn reasons(cast: &[VoteCast]) -> Vec<(String, Option<&str>)> {
    cast.iter()
        .map(|c| (c.pro_tx_hash.clone(), c.rejected.as_deref()))
        .collect()
}

/// One vote per masternode: the keychain's and the attached key's are
/// signed, stored and fenced as sent; the others are refused each with its
/// reason; the lease ends with the call.
#[test]
fn vote_signs_and_stores_one_vote_per_masternode() {
    let v = voting();
    let cast = v
        .vote(VoteOutcome::Yes, &[A, B, C, D, E, F, H], v.grant())
        .unwrap();
    assert_eq!(
        reasons(&cast),
        vec![
            (display_hex(&A), None),
            (display_hex(&B), None),
            (display_hex(&C), None),
            (display_hex(&D), Some("no_voting_key")),
            (display_hex(&E), Some("collateral_unresolved")),
            (display_hex(&F), Some("unknown_masternode")),
            // Its attached key is not the list's: never signed with.
            (display_hex(&H), Some("no_voting_key")),
        ]
    );
    let mut expected: Vec<_> = [A, B, C].iter().map(|h| v.collateral[h]).collect();
    expected.sort();
    assert_eq!(v.stored(), expected);
    for c in &cast[..3] {
        // No peer is connected: stored, announced on the next connection.
        assert_eq!(c.peers, 0);
        let hash = dw_governance::object::parse_display_hex(c.hash.as_ref().unwrap()).unwrap();
        assert_eq!(
            v.f.session
                .leases
                .dispatch_status(v.f.wallet, ArtifactId(hash)),
            Some(DispatchState::Sent)
        );
    }
    assert!(cast[3..].iter().all(|c| c.hash.is_none() && c.peers == 0));
    assert_eq!(v.leases(), 0, "the lease ends with the call");

    // A second batch in the same second is refused by the store's rate
    // rules (Core's `CGovernanceObject::ProcessVote`): the same vote again
    // is a duplicate, a changed one (a higher outcome, so not
    // `same_timestamp`) too often.
    let again = v.vote(VoteOutcome::Yes, &[A], v.grant()).unwrap();
    assert_eq!(again[0].rejected.as_deref(), Some("duplicate"));
    let changed = v.vote(VoteOutcome::No, &[A], v.grant()).unwrap();
    assert_eq!(changed[0].rejected.as_deref(), Some("too_often"));
    assert_eq!(v.stored(), expected);
}

/// The vote sheet's masternodes: the keychain's by index, then the ones
/// whose attached voting key is the list's (C), each saying which key it
/// votes with. A masternode whose attached key is not the list's (H), or
/// whose key is someone else's (D, G), is not offered; E is, though its
/// collateral is unresolved, which the row says and its vote refuses.
/// Removing C's key drops
/// it.
#[test]
fn voting_masternodes_offers_keychain_then_attached_voting_keys() {
    let v = voting();
    let offered = |v: &Voting| {
        let mns =
            v.f.engine
                .block_on(v.gov.voting_masternodes(v.f.wallet, v.proposal.clone()))
                .unwrap();
        mns.into_iter()
            .map(|m| (m.pro_tx_hash, m.key, m.collateral_resolved))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        offered(&v),
        vec![
            (display_hex(&A), NameVotingKey::Keychain { index: 0 }, true),
            (display_hex(&B), NameVotingKey::Keychain { index: 3 }, true),
            (display_hex(&E), NameVotingKey::Keychain { index: 5 }, false),
            (display_hex(&C), NameVotingKey::Attached, true),
        ]
    );
    let cast = v.vote(VoteOutcome::No, &[C, E], v.grant()).unwrap();
    assert_eq!(
        reasons(&cast),
        vec![
            (display_hex(&C), None),
            (display_hex(&E), Some("collateral_unresolved")),
        ]
    );

    let appdb = v.f.session.live().unwrap().appdb;
    set_key_id(&appdb, &display_hex(&C), AttachedKeyRole::Voting, None).unwrap();
    assert_eq!(
        offered(&v).last(),
        Some(&(display_hex(&E), NameVotingKey::Keychain { index: 5 }, false))
    );
}

/// Whole-call errors come before the lease: the grant is not consumed and
/// votes afterwards.
#[test]
fn whole_call_errors_leave_the_grant_unused() {
    let v = voting();
    let grant = v.grant();
    let code = |r: Result<Vec<VoteCast>, GovernanceError>| r.unwrap_err().code();
    let a = display_hex(&A);
    for mns in [vec![], vec![A, A], vec![A, B, C, D, E, F, G, H]] {
        assert_eq!(
            code(v.vote(VoteOutcome::Yes, &mns, grant.clone())),
            "invalid_argument",
            "{mns:?}"
        );
    }
    let malformed = v.f.engine.block_on(v.gov.vote(
        v.f.wallet,
        v.proposal.clone(),
        VoteOutcome::Yes,
        vec![a[..63].to_owned()],
        grant.clone(),
    ));
    assert_eq!(code(malformed), "invalid_argument");
    let unknown = v.f.engine.block_on(v.gov.vote(
        v.f.wallet,
        display_hex(&[0x55; 32]),
        VoteOutcome::Yes,
        vec![a.clone()],
        grant.clone(),
    ));
    assert_eq!(code(unknown), "governance.proposal_not_found");
    let rt = &v.f.session.governance;
    rt.shared.progress().last_synced_at = None;
    assert_eq!(
        code(v.vote(VoteOutcome::Yes, &[A], grant.clone())),
        "governance.not_synced"
    );
    rt.shared.progress().last_synced_at = Some(1);
    rt.set_enabled_flag(false);
    assert_eq!(
        code(v.vote(VoteOutcome::Yes, &[A], grant.clone())),
        "governance.sync_disabled"
    );
    rt.set_enabled_flag(true);
    assert_eq!(v.leases(), 0);
    let cast = v.vote(VoteOutcome::Yes, &[A], grant.clone()).unwrap();
    assert_eq!(cast[0].rejected, None);
    // Then it is spent.
    assert_eq!(
        code(v.vote(VoteOutcome::Yes, &[B], grant)),
        "platform.grant_invalid"
    );
}

/// A voting lease takes a `Governance` grant only, and a vote enters the
/// fence only under a voting lease.
#[test]
fn a_vote_needs_a_governance_grant_and_a_voting_lease() {
    let v = voting();
    for purpose in [
        GrantPurpose::Spend { max_duffs: 1 },
        GrantPurpose::MasternodeOp { max_duffs: 1 },
        GrantPurpose::SignMessage,
    ] {
        let g = v.f.grant(purpose, Credential::None);
        let e = v.vote(VoteOutcome::Yes, &[A], g).unwrap_err();
        assert!(matches!(e, GovernanceError::Platform(_)), "{e:?}");
        assert_eq!(e.code(), "platform.grant_invalid");
    }
    assert!(v.stored().is_empty());

    // A vote handed off under a masternode lease is refused by the fence.
    let g = v.f.grant(
        GrantPurpose::MasternodeOp { max_duffs: 1 },
        Credential::None,
    );
    let lease = v.f.lease(FlowKind::MasternodeRegistration, &[g]).unwrap();
    let vote = GovernanceVote::funding(
        v.collateral[&A],
        v.parent,
        dw_governance::vote::VoteOutcome::Yes,
        now(),
    );
    let r = v.f.engine.block_on(v.gov.hand_off(&lease, &v.parent, vote));
    assert_eq!(r, Err("cancelled"));
    assert!(v.stored().is_empty());
}

/// A lock revokes the voting lease: a signed vote handed off after it is
/// refused and never reaches the store.
#[test]
fn a_lock_before_hand_off_cancels_the_vote() {
    let v = voting();
    let lease = v.f.lease(FlowKind::Voting, &[v.grant()]).unwrap();
    let signer = lease.vote_signer().unwrap();
    v.f.session.lock_vault_sync().unwrap();
    assert_eq!(
        signer.key_id(&dw_vault::VotingKey::Keychain { index: 0 }),
        Err(dw_vault::SignerError::Locked)
    );
    let vote = GovernanceVote::funding(
        v.collateral[&A],
        v.parent,
        dw_governance::vote::VoteOutcome::Yes,
        now(),
    );
    let r = v.f.engine.block_on(v.gov.hand_off(&lease, &v.parent, vote));
    assert_eq!(r, Err("cancelled"));
    assert!(v.stored().is_empty());
}

/// A vote another wallet of the session is handing off (the same bytes:
/// its masternode, outcome and second) is `in_flight` for this one, not
/// stored again (D13; review r1 F3, E8).
#[test]
fn a_vote_another_wallet_is_handing_off_is_in_flight() {
    let v = voting();
    let other =
        v.f.engine
            .block_on(v.f.session.import_wallet(
                zeroize::Zeroizing::new(OTHER_PHRASE.as_bytes().to_vec()),
                zeroize::Zeroizing::new(Vec::new()),
                crate::ImportOptions {
                    birth_height: Some(0),
                    core_compat: false,
                    ..Default::default()
                },
            ))
            .unwrap();
    let grant = |w: crate::WalletId| {
        let vault = v.f.session.vault();
        let g = vault.authorize(GrantPurpose::Governance, Some(&w.0), Credential::None);
        g.unwrap().id
    };
    let theirs =
        v.f.engine
            .block_on(
                v.f.session
                    .begin_lease(other, FlowKind::Voting, &[grant(other)]),
            )
            .unwrap();
    let vote = GovernanceVote::funding(
        v.collateral[&A],
        v.parent,
        dw_governance::vote::VoteOutcome::Yes,
        v.time,
    );
    let (table, artifact) = (Arc::clone(&theirs.table), ArtifactId(vote.hash()));
    let held = v.f.engine.block_on(theirs.scope(async move {
        table
            .admit(AdmitRequest {
                wallet: other,
                artifact,
                kind: ArtifactKind::Vote,
                tracked_row: false,
                scope: DispatchScope::current(),
            })
            .await
    }));
    let Verdict::First(permit) = held else {
        panic!("expected First, got {held:?}");
    };
    let ours = v.f.lease(FlowKind::Voting, &[v.grant()]).unwrap();
    let r = v.f.engine.block_on(v.gov.hand_off(&ours, &v.parent, vote));
    assert_eq!(r, Err("in_flight"));
    assert!(v.stored().is_empty());
    permit.finish(Outcome::NotSent);
}

/// The votes kept on disk, by hash.
fn kept(v: &Voting) -> Vec<String> {
    let appdb = v.f.session.live().unwrap().appdb;
    (appdb.local_settings_with_prefix("governance.vote."))
        .unwrap()
        .into_iter()
        .map(|(_, key, _)| key.trim_start_matches("governance.vote.").to_owned())
        .collect()
}

impl Voting {
    /// The headers caught up at `height`, of this moment.
    fn tip(&self, height: u32) {
        self.tip_of(height, 0);
    }

    /// The headers caught up at `height`, `secs` old.
    fn tip_of(&self, height: u32, secs: u64) {
        let mut tracker = self.f.session.hub.tracker();
        tracker.set_tip_height(height);
        tracker.set_tip_time(height, Some(now() as u64 - secs));
    }

    fn shared(&self) -> Arc<Shared> {
        Arc::clone(&self.f.session.governance.shared)
    }

    /// One look at the kept votes, governance synced with `peers`.
    fn resend_to(&self, peers: u32) {
        {
            let shared = self.shared();
            let mut p = shared.progress();
            (p.phase, p.peers) = (Phase::Synced, peers);
        }
        self.f.engine.block_on(KeptVotes(&self.gov).resend_votes());
    }

    fn resend(&self) {
        self.resend_to(1);
    }

    /// Whether A's current vote is in the store.
    fn cast(&self, hash: &[u8; 32]) -> bool {
        self.shared().store().has_vote(hash)
    }

    /// Casts A's vote with no peer connected; its hash.
    fn cast_offline(&self) -> [u8; 32] {
        let cast = self.vote(VoteOutcome::Yes, &[A], self.grant()).unwrap();
        assert_eq!((cast[0].peers, &cast[0].rejected), (0, &None));
        dw_governance::object::parse_display_hex(cast[0].hash.as_ref().unwrap()).unwrap()
    }

    /// The app closed and opened again, governance synced from the network,
    /// which does not have the vote.
    fn restarted(self) -> Self {
        let Voting { mut f, time, .. } = self;
        f.reopen();
        f.session
            .governance
            .manual_ticks
            .store(true, std::sync::atomic::Ordering::SeqCst);
        seeded(f, time)
    }
}

/// The voting cutoff of regtest's first superblock.
const CUTOFF: u32 = 1_490;

/// A vote cast offline is sent after a restart: it enters the store and the
/// relay queue again, and stays kept until a peer fetched it.
#[test]
fn a_vote_cast_offline_is_sent_after_a_restart() {
    let v = voting();
    v.tip(1_480);
    let hash = v.cast_offline();
    assert_eq!(kept(&v), [hex::encode(hash)]);

    let v = v.restarted();
    v.tip(1_481);
    let shared = v.shared();
    v.f.engine.block_on(KeptVotes(&v.gov).resend_votes());
    assert!(!shared.is_queued(&hash), "governance has not synced yet");
    v.resend();
    assert!(shared.is_queued(&hash));
    assert_eq!(v.stored(), [v.collateral[&A]]);
    v.resend();
    assert_eq!(kept(&v).len(), 1, "no peer took it yet");

    shared.note_object_fetch(&hash, "127.0.0.1:19999".parse().unwrap());
    v.resend();
    assert!(kept(&v).is_empty());
    let v = v.restarted();
    v.tip(1_482);
    v.resend();
    assert!(!v.shared().is_queued(&hash));
}

/// The same in the app that cast it: the vote is queued once a peer is
/// there, taken out when the peers go, and queued again for the next.
#[test]
fn a_vote_cast_offline_is_queued_while_a_peer_is_connected() {
    let v = voting();
    v.tip(1_480);
    let hash = v.cast_offline();
    let shared = v.shared();
    for peers in [0, 1, 0, 2] {
        v.resend_to(peers);
        assert_eq!(shared.is_queued(&hash), peers > 0, "{peers}");
        assert!(v.cast(&hash) && kept(&v).len() == 1);
    }
}

/// Past the deadline it was cast before, a vote no peer took is dropped,
/// after a restart and in the running app alike, where it is not shown as
/// cast any more.
#[test]
fn a_vote_no_peer_took_is_not_sent_after_its_deadline() {
    for restart in [false, true] {
        let v = voting();
        v.tip(1_480);
        let hash = v.cast_offline();
        let v = if restart { v.restarted() } else { v };
        v.tip(CUTOFF - 1);
        v.resend();
        assert!(v.shared().is_queued(&hash) && v.cast(&hash));
        v.tip(CUTOFF);
        v.resend();
        assert!(!v.shared().is_queued(&hash) && !v.cast(&hash));
        assert!(kept(&v).is_empty());
    }
}

/// While the headers are behind, the chain may be past the deadline though
/// the tip is not: the vote waits for them. One cast on an old tip is for
/// the deadline the chain has ahead, not the one that has passed.
#[test]
fn an_old_tip_neither_sends_nor_drops_a_vote() {
    const DAY: u64 = 86_400;
    let v = voting();
    v.tip(1_480);
    let hash = v.cast_offline();
    v.tip_of(1_481, DAY);
    v.resend();
    assert!(!v.shared().is_queued(&hash));
    assert_eq!(kept(&v).len(), 1);
    v.tip(CUTOFF - 1);
    v.resend();
    assert!(v.shared().is_queued(&hash));

    let v = voting();
    v.tip_of(1_480, 2 * 3_600);
    let hash = v.cast_offline();
    v.tip(1_526);
    v.resend();
    assert!(
        v.shared().is_queued(&hash),
        "cast before the cutoff of 1530"
    );
}

/// A masternode's newer vote on the proposal takes the older one's place,
/// which is not sent any more.
#[test]
fn a_newer_vote_replaces_the_kept_one() {
    let v = voting();
    v.tip(1_480);
    let at = now();
    let cast = |outcome, time: i64| {
        let grant = v.grant();
        let cast = v.vote_at(outcome, &[A], grant, time).unwrap();
        dw_governance::object::parse_display_hex(cast[0].hash.as_ref().unwrap()).unwrap()
    };
    let old = cast(VoteOutcome::Yes, at - 7_200);
    v.resend();
    assert!(v.shared().is_queued(&old));
    let new = cast(VoteOutcome::No, at);
    assert_eq!(kept(&v), [hex::encode(new)]);
    assert!(!v.shared().is_queued(&old));
    v.resend();
    assert!(v.shared().is_queued(&new) && !v.shared().is_queued(&old));
}

/// A kept vote the network already has is not sent again.
#[test]
fn a_kept_vote_the_network_has_is_dropped() {
    let v = voting();
    v.tip(1_480);
    v.cast_offline();
    let row = {
        let appdb = v.f.session.live().unwrap().appdb;
        let rows = appdb
            .local_settings_with_prefix("governance.vote.")
            .unwrap();
        serde_json::from_str::<serde_json::Value>(&rows[0].2).unwrap()
    };
    let vote = hex::decode(row["vote"].as_str().unwrap()).unwrap();
    let vote = GovernanceVote::decode(&vote).unwrap();
    let hash = vote.hash();
    let v = v.restarted();
    v.tip(1_481);
    (v.shared().store()).add_own_vote(vote, now()).unwrap();
    v.resend();
    assert!(!v.shared().is_queued(&hash));
    assert!(kept(&v).is_empty() && v.cast(&hash));
}
