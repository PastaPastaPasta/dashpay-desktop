//! Reads a user waits on in an open sheet end within [`READ_BUDGET`]: past it
//! the read is aborted and the call is `platform.timeout`, so the sheet says
//! so and can be tried again. The bound waits on the task that runs
//! the read, from outside it, so a read whose proof blocks its worker while
//! SPV verifies the quorum (`platform/trust.rs` `wait_for_verified`, up to
//! 120 s a quorum) still ends on time. Writes are never bounded here.
//!
//! Inside the read, its quorum waits are bounded too ([`WaitBound`]): they
//! end at [`INTERACTIVE_QUORUM_WAIT`] (`platform.timeout`), and at once when
//! the read is left or runs out of its budget, so the read gives back its
//! worker and its session slot instead of holding them through the wait.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use futures_util::FutureExt;
use futures_util::future::{AbortHandle, AbortRegistration, Abortable};

use crate::NetworkSession;
use crate::platform::PlatformError;
use crate::platform::trust::{Cut, INTERACTIVE_QUORUM_WAIT, WaitBound};

/// One round of reads a sheet waits on: a check of two or three proved
/// Platform reads in turn, each well under a second on a good connection and
/// a few seconds on a slow phone one, with room for one failed SDK attempt
/// (10 s) besides; or a local read (the wallet's coins, the masternode list)
/// that takes well under a second and only waits this long when something
/// holds it. The same as a contact's names fetch.
pub(crate) const READ_BUDGET: Duration = Duration::from_secs(30);

/// [`READ_BUDGET`], or a test's.
pub(crate) fn read_budget(session: &NetworkSession) -> Duration {
    #[cfg(test)]
    if let Some(budget) = *(session.platform.read_budget.lock()).unwrap_or_else(|p| p.into_inner())
    {
        return budget;
    }
    let _ = session;
    READ_BUDGET
}

/// Leaves one read: aborts its body and ends its quorum waits.
#[derive(Clone)]
pub(crate) struct ReadCancel {
    abort: AbortHandle,
    waits: Arc<WaitBound>,
}

impl ReadCancel {
    pub(crate) fn cancel(&self) {
        self.waits.cancel();
        self.abort.abort();
    }
}

/// What [`abortable`] runs a read's body under.
pub(crate) struct ReadStart {
    registration: AbortRegistration,
    waits: Arc<WaitBound>,
}

/// A read's cancel and start, its quorum waits bounded by
/// [`INTERACTIVE_QUORUM_WAIT`] from now.
pub(crate) fn read_handles() -> (ReadCancel, ReadStart) {
    read_handles_for(1)
}

/// [`read_handles`] for a read of `rounds` rounds, each with its own
/// [`INTERACTIVE_QUORUM_WAIT`].
pub(crate) fn read_handles_for(rounds: u32) -> (ReadCancel, ReadStart) {
    let (abort, registration) = AbortHandle::new_pair();
    let waits = WaitBound::new(INTERACTIVE_QUORUM_WAIT * rounds.max(1));
    (
        ReadCancel {
            abort,
            waits: Arc::clone(&waits),
        },
        ReadStart {
            registration,
            waits,
        },
    )
}

/// `read`, or `platform.timeout` once `budget` passes, `cancel` then leaving
/// it ([`abortable`]).
pub(crate) async fn bounded<T, E, Fut>(
    budget: Duration,
    cancel: &ReadCancel,
    read: Fut,
) -> Result<T, E>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    tokio::time::timeout(budget, read)
        .await
        .unwrap_or_else(|_| {
            cancel.cancel();
            Err(PlatformError::Timeout.into())
        })
}

/// `body` under its read's quorum-wait bound, on the task that polls it:
/// `platform.timeout` once a wait ended at the deadline, `platform.cancelled`
/// once the read was left, each as soon as the body next yields.
pub(crate) fn abortable<T, E, Fut>(
    start: ReadStart,
    body: Fut,
) -> impl Future<Output = Result<T, E>> + Send
where
    T: Send,
    Fut: Future<Output = Result<T, E>> + Send,
    E: From<PlatformError> + Send,
{
    let ReadStart {
        registration,
        waits,
    } = start;
    under(
        waits,
        Abortable::new(body, registration)
            .map(|ended| ended.unwrap_or_else(|_| Err(PlatformError::Cancelled.into()))),
    )
}

/// `read`, one the user waits on, as such reads run by default: ended
/// `platform.timeout` at `budget`, its quorum waits at
/// [`INTERACTIVE_QUORUM_WAIT`] (also in the runtime task the engine starts
/// for it, `WaitBound::carry`), and those waits ended at once when the
/// caller drops it. Its own steps are never aborted: what it writes after
/// its proof (a balance stored, keys folded) completes or never starts.
pub(crate) async fn interactive<T, E, Fut>(budget: Duration, read: Fut) -> Result<T, E>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    let (cancel, start) = read_handles();
    let _left = Left(&cancel);
    bounded(budget, &cancel, under(start.waits, read)).await
}

/// A payment quote's budget: the read budget past rule 5's wait, which its
/// read of the payment account keeps (`platform_moves::read`).
pub(crate) fn quote_budget(session: &NetworkSession) -> Duration {
    read_budget(session) + session.platform.money_gate.waits().wait
}

/// Ends a read's quorum waits once its caller is done with it.
struct Left<'a>(&'a ReadCancel);

impl Drop for Left<'_> {
    fn drop(&mut self) {
        self.0.waits.cancel();
    }
}

/// `body` under `waits`, ended as soon as they are.
async fn under<T, E, Fut>(waits: Arc<WaitBound>, body: Fut) -> Result<T, E>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    let watch = Arc::clone(&waits);
    let refused = |cut: Option<Cut>, otherwise: E| match cut {
        Some(Cut::Deadline) => PlatformError::Timeout.into(),
        Some(Cut::Cancel) => PlatformError::Cancelled.into(),
        None => otherwise,
    };
    tokio::select! {
        biased;
        ended = WaitBound::scope(waits, body) => ended.map_err(|e| refused(watch.cut(), e)),
        cut = watch.ended() => Err(refused(Some(cut), PlatformError::Cancelled.into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap()
    }

    /// A read whose task blocks its worker, as a proof waiting for SPV does:
    /// the bound still ends the call on time, and the abort ends the body at
    /// its next await.
    #[test]
    fn a_read_that_blocks_its_worker_ends_at_the_budget() {
        let rt = runtime();
        let (cancel, start) = read_handles();
        let after = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let seen = std::sync::Arc::clone(&after);
        let task = rt.spawn(abortable(start, async move {
            std::thread::sleep(Duration::from_millis(1500));
            tokio::task::yield_now().await;
            seen.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok::<_, PlatformError>(())
        }));
        let started = std::time::Instant::now();
        let read = async { task.await.unwrap() };
        let ended = rt.block_on(bounded(Duration::from_millis(200), &cancel, read));
        assert_eq!(ended, Err(PlatformError::Timeout));
        assert!(
            started.elapsed() < Duration::from_millis(1200),
            "{:?}",
            started.elapsed()
        );
        std::thread::sleep(Duration::from_millis(1800));
        assert!(
            !after.load(std::sync::atomic::Ordering::SeqCst),
            "the body ran on"
        );
    }

    #[test]
    fn a_read_within_the_budget_is_its_answer() {
        let rt = runtime();
        let (cancel, start) = read_handles();
        let read = abortable(start, async { Ok::<_, PlatformError>(7) });
        assert_eq!(rt.block_on(bounded(READ_BUDGET, &cancel, read)), Ok(7));
        let (cancel, start) = read_handles();
        cancel.cancel();
        let read = abortable(start, async { Ok::<_, PlatformError>(7) });
        assert_eq!(
            rt.block_on(bounded(READ_BUDGET, &cancel, read)),
            Err(PlatformError::Cancelled)
        );
    }
}
