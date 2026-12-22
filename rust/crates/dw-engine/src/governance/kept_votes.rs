//! The wallet's votes no peer has taken yet, on disk (MG-05 §5). A vote cast
//! with no peer connected is promised for the reconnect, so each vote is kept
//! in its wallet's local scope of `app.sqlite`, written before it is
//! announced, until a peer fetched it. The relay queue itself is in memory
//! and holds a kept vote only while governance is synced with a peer: at a
//! reconnect the queue goes out before the headers have caught up, so a vote
//! waiting there could leave after its deadline.
//!
//! A vote is dropped unsent at the voting deadline it was cast before (the
//! next superblock's cutoff): past it, it would vote on a payment the user
//! did not decide on then. So is one the same masternode's newer vote on the
//! proposal replaces, and one the store refuses for good (the network has it
//! already, or a newer one).

use std::sync::atomic::Ordering;

use dw_governance::clock;
use dw_governance::params::GovernanceParams;
use dw_governance::store::VoteRejection;
use dw_governance::vote::GovernanceVote;
use serde::{Deserialize, Serialize};

use super::Governance;
use super::reads::{is_proposal, now};
use crate::WalletId;

/// A kept vote's key, by its hash.
const PREFIX: &str = "governance.vote.";

/// The local scope of a vote signed elsewhere (`relay_vote`), which names no
/// wallet.
const NO_WALLET: &str = "governance";

#[derive(Debug, Serialize, Deserialize)]
struct Kept {
    /// The vote as it is relayed, hex.
    vote: String,
    /// The block height from which it is no longer sent.
    until: u32,
}

/// The deadline of a vote cast at `height`.
fn deadline(p: &GovernanceParams, height: u32) -> u32 {
    let cutoff = clock::clock(p, height, 0).voting_cutoff;
    match height < cutoff {
        true => cutoff,
        false => cutoff + p.superblock_cycle,
    }
}

/// A tip younger than this is the chain's.
const TIP_CURRENT: u64 = 60 * 60;

/// The chain's height at `now` when the wallet's `tip` is of `time`: a wallet
/// offline for long is blocks behind, past a deadline its tip does not show.
fn height_now(tip: u32, time: u64, now: u64) -> u32 {
    match now.saturating_sub(time) {
        behind if behind < TIP_CURRENT => tip,
        _ => clock::estimated_height(tip, time, now),
    }
}

/// A `Kept` row's vote and deadline; `None` for one that does not read.
fn read(row: &str) -> Option<(GovernanceVote, u32)> {
    let kept: Kept = serde_json::from_str(row).ok()?;
    let vote = GovernanceVote::decode(&hex::decode(&kept.vote).ok()?).ok()?;
    Some((vote, kept.until))
}

/// Whether the store's refusal of a kept vote stands whatever it syncs next.
/// Any other may pass: its masternode list or its proposal is not there yet.
fn refused_for_good(r: &VoteRejection) -> bool {
    matches!(
        r,
        VoteRejection::Duplicate
            | VoteRejection::Obsolete
            | VoteRejection::SameTimestamp
            | VoteRejection::Ignored
            | VoteRejection::Malformed
            | VoteRejection::BadSignature
            | VoteRejection::WrongVotingKey
    )
}

fn key(hash: &[u8; 32]) -> String {
    format!("{PREFIX}{}", hex::encode(hash))
}

/// The kept votes of the facade's session.
pub(super) struct KeptVotes<'a>(pub(super) &'a Governance);

impl KeptVotes<'_> {
    /// The tip and the chain's estimated height, once the tip's time is read.
    fn heights(&self) -> Option<(u32, u32)> {
        let tracker = self.0.session.hub.tracker();
        let (tip, time) = (tracker.tip_height()?, tracker.current_tip_time()?);
        Some((tip, height_now(tip, time, crate::events::unix_now())))
    }

    /// Keeps `vote`, which the store took, and has it announced: at once with
    /// a peer connected, else at a reconnect. The peers connected now.
    pub(super) async fn send_vote(&self, wallet: Option<WalletId>, vote: &GovernanceVote) -> u32 {
        let rt = &self.0.session.governance;
        rt.own_votes().insert(vote.hash());
        // A vote that could not be kept waits in memory, while the app runs.
        if !self.keep_vote(wallet, vote).await || rt.relaying() {
            return rt.shared.relay_vote(vote);
        }
        rt.shared.progress().peers
    }

    /// Writes `vote`'s row and drops those it replaces; whether it did.
    async fn keep_vote(&self, wallet: Option<WalletId>, vote: &GovernanceVote) -> bool {
        let height = match (self.heights(), self.0.tip()) {
            (Some((_, height)), _) => height,
            (None, Ok(tip)) => tip.height,
            (None, Err(_)) => {
                tracing::warn!("a vote is not kept for after a restart: no tip is known");
                return false;
            }
        };
        let kept = Kept {
            vote: hex::encode(vote.encode()),
            until: deadline(&self.0.params(), height),
        };
        let owner = wallet.map_or_else(|| NO_WALLET.to_owned(), |w| w.to_string());
        let (scope, own) = (dw_appdb::local_scope(&owner), key(&vote.hash()));
        let slot = (vote.masternode_outpoint, vote.parent_hash);
        let written = match serde_json::to_string(&kept) {
            Ok(row) => {
                (self.0.session)
                    .appdb_op(move |db| {
                        db.set_setting_durable(&scope, &own, Some(&row))?;
                        let mut replaced = Vec::new();
                        for (owner, key, row) in db.local_settings_with_prefix(PREFIX)? {
                            let Some((old, _)) = read(&row).filter(|_| key != own) else {
                                continue;
                            };
                            if (old.masternode_outpoint, old.parent_hash) == slot {
                                db.set_setting(&dw_appdb::local_scope(&owner), &key, None)?;
                                replaced.push(old.hash());
                            }
                        }
                        Ok(replaced)
                    })
                    .await
            }
            Err(e) => Err(crate::EngineError::Internal(e.to_string())),
        };
        let rt = &self.0.session.governance;
        match written {
            Ok(replaced) => {
                for hash in replaced {
                    rt.shared.withdraw_vote(&hash);
                }
                rt.votes_kept.store(true, Ordering::SeqCst);
                true
            }
            Err(e) => {
                tracing::warn!(error = %e, "a vote is not kept for after a restart");
                false
            }
        }
    }

    /// Drops the kept votes that are done with and has the others announced
    /// while they can be (module doc).
    pub(super) async fn resend_votes(&self) {
        let Ok(rt) = self.0.runtime() else { return };
        // Cleared before the read: a vote kept meanwhile sets it again.
        if !rt.votes_kept.swap(false, Ordering::SeqCst) {
            return;
        }
        let rows = match (self.0.session)
            .appdb_op(|db| db.local_settings_with_prefix(PREFIX))
            .await
        {
            Ok(rows) => rows,
            Err(e) => {
                tracing::warn!(error = %e, "could not read the kept votes");
                rt.votes_kept.store(true, Ordering::SeqCst);
                return;
            }
        };
        for (owner, key, row) in rows {
            let done = match read(&row) {
                Some((vote, until)) => self.settled(&vote, until),
                None => {
                    tracing::warn!("a kept vote is unreadable and dropped");
                    true
                }
            };
            if done {
                let scope = dw_appdb::local_scope(&owner);
                let dropped = (self.0.session)
                    .appdb_op(move |db| db.set_setting(&scope, &key, None))
                    .await;
                if dropped.is_ok() {
                    continue;
                }
            }
            rt.votes_kept.store(true, Ordering::SeqCst);
        }
    }

    /// Whether the kept `vote` is done with: fetched, past its deadline
    /// `until`, or refused for good. Otherwise it is queued while a peer is
    /// there to take it and the chain is known to be before `until`.
    fn settled(&self, vote: &GovernanceVote, until: u32) -> bool {
        let rt = &self.0.session.governance;
        let hash = vote.hash();
        if rt.shared.vote_fetched(&hash) {
            return true;
        }
        let heights = self.heights();
        if heights.is_some_and(|(tip, _)| tip >= until) {
            tracing::info!(until, "a vote no peer took is past its deadline");
            rt.shared.withdraw_vote(&hash);
            // Not shown as cast any more.
            if rt.own_votes().remove(&hash) && rt.shared.store().drop_vote(&vote.parent_hash, &hash)
            {
                (rt.shared.on_change)();
            }
            return true;
        }
        let in_time = heights.is_some_and(|(_, now)| now < until);
        if !in_time || !rt.relaying() {
            rt.shared.withdraw_vote(&hash);
            return false;
        }
        if rt.shared.is_queued(&hash) || !self.0.session.hub.tracker().caught_up() {
            return false;
        }
        let entered = {
            let mut store = rt.shared.store();
            if !is_proposal(&store, &vote.parent_hash) {
                return false;
            }
            store.add_own_vote(vote.clone(), now())
        };
        match entered {
            Ok(()) => {
                rt.own_votes().insert(hash);
                (rt.shared.on_change)();
            }
            // The store has it from this process, not from a peer.
            Err(VoteRejection::Duplicate) if rt.own_votes().contains(&hash) => {}
            Err(r) => return refused_for_good(&r),
        }
        rt.shared.relay_vote(vote);
        false
    }
}

#[cfg(test)]
mod tests {
    use dashcore::Network;
    use dw_governance::params::governance_params;

    use super::*;

    #[test]
    fn a_vote_is_for_the_next_deadline_after_it_was_cast() {
        let p = governance_params(Network::Mainnet);
        let (_, next) = clock::nearest_superblocks(&p, 2_600_000);
        let cutoff = next - p.maturity_window;
        assert_eq!(deadline(&p, cutoff - 1), cutoff);
        assert_eq!(deadline(&p, cutoff), cutoff + p.superblock_cycle);
        assert_eq!(deadline(&p, next - 1), cutoff + p.superblock_cycle);
        assert_eq!(deadline(&p, next), cutoff + p.superblock_cycle);
    }

    #[test]
    fn an_old_tip_stands_for_a_later_height() {
        assert_eq!(height_now(100, 10_000, 9_000), 100, "a clock behind");
        assert_eq!(height_now(100, 10_000, 13_599), 100);
        assert_eq!(height_now(100, 10_000, 10_000 + 86_400), 649);
    }
}
