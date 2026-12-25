//! A payment that first moves Dash from the Shielded or the Platform balance
//! to the Dash wallet needs the sync for its second step: with SPV off the
//! wallet never sees that Dash come in, and no Platform proof confirms the
//! move. Each such move is refused before its grant is redeemed, unless it is
//! the user's own.

use tokio::sync::MutexGuard;

use super::errors::PlatformError;
use super::incoming::PurchaseIntent;
use super::startup_status::SpvState;
use crate::session::Manager;
use crate::{EngineError, NetworkSession};

/// What a move to the wallet's own Dash wallet is for. Every caller says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MovePurpose {
    /// A payment waits for this Dash.
    Payment,
    /// The user's own move, or a payment that is done with it: it may go while
    /// the sync is off, and the wallet shows it once the sync runs again.
    Own,
}

/// What a move from Shielded is for ([`super::DashPay::shielded_move`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MoveFor {
    /// A payment of this gift card order waits for the Dash, which is found
    /// by it again after a restart.
    Purchase(PurchaseIntent),
    Payment,
    Own,
}

impl MoveFor {
    pub(super) fn split(self) -> (MovePurpose, Option<PurchaseIntent>) {
        match self {
            Self::Purchase(purchase) => (MovePurpose::Payment, Some(purchase)),
            Self::Payment => (MovePurpose::Payment, None),
            Self::Own => (MovePurpose::Own, None),
        }
    }
}

/// Whether a payment that waits for Dash on its way can start now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaymentSync {
    /// The sync runs, with or without peers: the Dash shows once it is in.
    Ready,
    /// It starts, or starts again, and is there in a moment.
    Starting,
    /// It starts, or starts again, and looks through the stored blocks first:
    /// that can take minutes.
    Checking,
    /// It is off, and nothing starts it: its start or its run failed, or it was
    /// stopped.
    Stopped,
}

impl PaymentSync {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Starting => "starting",
            Self::Checking => "checking",
            Self::Stopped => "stopped",
        }
    }
}

/// dash-spv's own loop, which ends by itself while its client stays started:
/// for good when it fails, which it reports (`SessionHub::on_error`), and for
/// a moment to follow a fork or to fetch damaged data again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SyncLoop {
    Runs,
    Failed,
    Recovers,
}

impl SyncLoop {
    fn of(running: bool, failed: bool) -> Self {
        match (running, failed) {
            (true, _) => Self::Runs,
            (false, true) => Self::Failed,
            (false, false) => Self::Recovers,
        }
    }
}

impl NetworkSession {
    /// [`PaymentSync`] now. In-memory read.
    pub fn payment_sync(&self) -> Result<PaymentSync, EngineError> {
        let _op = self.try_enter()?;
        Ok(match self.platform.lifecycle.try_lock() {
            Ok(_held) => self.payment_sync_held()?,
            Err(_) => self.starting(),
        })
    }

    /// Refuses a move for `purpose` that could not go now, before any work is
    /// done for it. No answer for later: [`Self::admit_move`] asks again.
    pub(super) fn check_move(&self, purpose: MovePurpose) -> Result<(), PlatformError> {
        self.admit_move(purpose).map(drop)
    }

    /// Lets a move for `purpose` go: with the guard under which SPV neither
    /// stops nor restarts, for its caller to hold until the grant is redeemed.
    /// Never waits for that guard: a stop holds it while it waits for the pass
    /// that the caller's own hold keeps out.
    pub(super) fn admit_move(
        &self,
        purpose: MovePurpose,
    ) -> Result<Option<MutexGuard<'_, ()>>, PlatformError> {
        if purpose == MovePurpose::Own {
            return Ok(None);
        }
        let Ok(held) = self.platform.lifecycle.try_lock() else {
            return Err(PlatformError::SyncNotReady {
                state: self.starting(),
            });
        };
        match self.payment_sync_held().map_err(PlatformError::from)? {
            PaymentSync::Ready => Ok(Some(held)),
            state => Err(PlatformError::SyncNotReady { state }),
        }
    }

    fn payment_sync_held(&self) -> Result<PaymentSync, EngineError> {
        let manager = self.manager()?;
        Ok(match self.platform_spv_state(&manager) {
            SpvState::Running => match self.sync_loop(&manager) {
                SyncLoop::Runs => PaymentSync::Ready,
                SyncLoop::Failed => PaymentSync::Stopped,
                SyncLoop::Recovers => self.starting(),
            },
            SpvState::Stopped => PaymentSync::Stopped,
            SpvState::Starting => self.starting(),
        })
    }

    /// [`SyncLoop`] now. With no peer it runs.
    fn sync_loop(&self, manager: &Manager) -> SyncLoop {
        #[cfg(test)]
        if (self.platform.spv_state_in_tests.lock().unwrap()).is_some() {
            return SyncLoop::Runs;
        }
        SyncLoop::of(manager.spv().is_running(), self.hub.tracker().failed())
    }

    /// What a start says, or a restart, which holds the guard while it looks
    /// through the stored blocks.
    fn starting(&self) -> PaymentSync {
        match self.hub.tracker().snapshot().checking {
            Some(_) => PaymentSync::Checking,
            None => PaymentSync::Starting,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::SyncLoop;

    /// Only a reported error ends the loop for good: a client that stays
    /// started without one is about to run again.
    #[test]
    fn a_loop_that_ended_without_an_error_recovers() {
        assert_eq!(SyncLoop::of(true, false), SyncLoop::Runs);
        assert_eq!(SyncLoop::of(true, true), SyncLoop::Runs);
        assert_eq!(SyncLoop::of(false, true), SyncLoop::Failed);
        assert_eq!(SyncLoop::of(false, false), SyncLoop::Recovers);
    }
}
