//! Keeps a phone's screen on while a first scan or a long catch-up runs: a
//! phone that sleeps suspends the app, and the download stops with it. Never
//! past the end of the catch-up, and not for one that stays stalled
//! ([`STALL_GRACE`]). The plugin drops it while the app is away or the phone
//! saves battery.
//!
//! Not while the stored blocks are looked through before the sync begins
//! ([`SyncStatus::checking`]): that reads the phone's own files, once after an
//! update, and downloads nothing. It goes on when the phone wakes, or begins
//! again if the app was ended meanwhile.
//!
//! The renderer hears it (`ShellEvent::Awake`): nobody may be there to put a
//! screen that stays on to sleep, so the wallet locks after its Auto-Lock
//! time without a touch meanwhile (settings/autoLock.ts).

use std::time::Duration;

use dw_engine::sync::STALL_AFTER;

use crate::bridge::AppEvent;
use crate::dto::SyncStatus;

/// Blocks left from which a catch-up is long: a week and a half. A shorter
/// one ends before a phone sleeps.
const LONG: u32 = 5_000;

/// How long after the engine calls the sync stalled the screen still stays
/// on: a slow peer is replaced by then, and a phone asleep would not.
pub(crate) const STALL_GRACE: Duration = Duration::from_secs(300);

/// The most blocks a phase of `sync` still has to go; a phase that does not
/// know its place yet counts for none.
fn left(sync: &SyncStatus) -> u32 {
    let of = |current: Option<u32>, target: Option<u32>| Some(target?.saturating_sub(current?));
    sync.phases
        .iter()
        .filter(|p| !p.done)
        .filter_map(|p| of(p.current_height, p.target_height))
        .max()
        .unwrap_or(0)
}

/// Whether the screen is kept on, by the sync's events so far.
pub(crate) struct Keeper {
    on: bool,
    /// Bumped by every event of a sync that is not stalled.
    progress: u64,
}

impl Keeper {
    pub(crate) const fn new() -> Self {
        Self {
            on: false,
            progress: 0,
        }
    }

    pub(crate) fn on(&self) -> bool {
        self.on
    }

    /// Takes in `event`. A stall is answered with what [`Self::give_up`]
    /// takes after [`STALL_GRACE`]: the engine says it once, then nothing
    /// until something comes in.
    pub(crate) fn hear(&mut self, event: &AppEvent) -> Option<u64> {
        match event {
            AppEvent::Sync { status, .. } => {
                let quiet = Duration::from_secs(status.seconds_since_progress.unwrap_or(0));
                let stalled = quiet >= STALL_AFTER;
                self.progress += u64::from(!stalled);
                self.on = status.running
                    && !status.caught_up
                    && if stalled {
                        self.on && quiet < STALL_AFTER + STALL_GRACE
                    } else {
                        self.on || left(status) >= LONG
                    };
                (stalled && self.on).then_some(self.progress)
            }
            AppEvent::SpvStateChanged { running: false, .. } | AppEvent::SessionClosed { .. } => {
                self.on = false;
                None
            }
            _ => None,
        }
    }

    /// Nothing came in since the stall that answered `progress`.
    pub(crate) fn give_up(&mut self, progress: u64) {
        self.on &= self.progress != progress;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dto::{DataCheckStatus, SyncPhaseName, SyncPhaseStatus};

    fn sync(current: Option<u32>, target: u32) -> SyncStatus {
        SyncStatus {
            running: true,
            checking: None,
            phases: vec![
                SyncPhaseStatus {
                    phase: SyncPhaseName::Headers,
                    current_height: Some(0),
                    target_height: Some(target),
                    done: true,
                },
                SyncPhaseStatus {
                    phase: SyncPhaseName::Filters,
                    current_height: current,
                    target_height: Some(target),
                    done: false,
                },
            ],
            active_phase: Some(SyncPhaseName::Filters),
            tip_height: Some(target),
            tip_time: None,
            chainlock_height: None,
            connected_peers: 3,
            caught_up: false,
            seconds_since_progress: Some(1),
            scan: None,
        }
    }

    fn event(status: SyncStatus) -> AppEvent {
        AppEvent::Sync {
            network: "mainnet".into(),
            status,
        }
    }

    fn quiet_for(secs: u64) -> AppEvent {
        event(SyncStatus {
            seconds_since_progress: Some(secs),
            ..sync(Some(100_000), 2_580_000)
        })
    }

    /// Kept on by a catch-up of 2,480,000 blocks.
    fn kept() -> Keeper {
        let mut keeper = Keeper::new();
        assert_eq!(keeper.hear(&quiet_for(1)), None);
        assert!(keeper.on());
        keeper
    }

    #[test]
    fn a_long_catch_up_keeps_the_screen_on_to_its_end() {
        let near = event(sync(Some(2_579_990), 2_580_000));
        let mut keeper = Keeper::new();
        keeper.hear(&near);
        assert!(!keeper.on(), "a new block is no catch-up");
        keeper.hear(&event(sync(None, 2_580_000)));
        assert!(!keeper.on(), "not known yet");

        let mut keeper = kept();
        keeper.hear(&near);
        assert!(keeper.on());
        keeper.hear(&event(SyncStatus {
            caught_up: true,
            ..sync(Some(2_580_000), 2_580_000)
        }));
        assert!(!keeper.on());
    }

    #[test]
    fn a_stall_ends_it_after_its_grace_and_only_progress_brings_it_back() {
        let stall = STALL_AFTER.as_secs();
        let mut keeper = kept();
        let quiet = keeper.hear(&quiet_for(stall)).unwrap();
        assert!(keeper.on());
        // Something came in meanwhile: that stall is over.
        keeper.hear(&quiet_for(0));
        keeper.give_up(quiet);
        assert!(keeper.on());
        // Nothing did.
        let quiet = keeper.hear(&quiet_for(stall)).unwrap();
        keeper.give_up(quiet);
        assert!(!keeper.on());
        assert_eq!(keeper.hear(&quiet_for(stall + 1)), None);
        assert!(!keeper.on(), "still stalled");
        keeper.hear(&quiet_for(0));
        assert!(keeper.on());

        // Peers that come and go without a block do not hold it on.
        keeper.hear(&quiet_for(stall + 60)).unwrap();
        keeper.hear(&quiet_for((STALL_AFTER + STALL_GRACE).as_secs()));
        assert!(!keeper.on());
    }

    /// A choice: the look reads the phone's own files, once, and a sleep only
    /// delays it.
    #[test]
    fn looking_through_the_stored_blocks_does_not_keep_the_screen_on() {
        let look = event(SyncStatus {
            running: false,
            checking: Some(DataCheckStatus { percent: Some(40) }),
            ..sync(Some(100_000), 2_580_000)
        });
        let mut keeper = Keeper::new();
        keeper.hear(&look);
        assert!(!keeper.on());
        keeper.hear(&quiet_for(1));
        assert!(keeper.on(), "the catch-up after it does");
        keeper.hear(&look);
        assert!(!keeper.on());
    }

    #[test]
    fn it_goes_when_the_sync_ends() {
        for end in [
            event(SyncStatus {
                running: false,
                ..sync(Some(100_000), 2_580_000)
            }),
            AppEvent::SpvStateChanged {
                network: "mainnet".into(),
                running: false,
            },
            AppEvent::SessionClosed {
                network: "mainnet".into(),
            },
        ] {
            let mut keeper = kept();
            keeper.hear(&AppEvent::Rates);
            assert!(keeper.on());
            keeper.hear(&end);
            assert!(!keeper.on());
        }
    }
}
