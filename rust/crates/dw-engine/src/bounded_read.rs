//! Reads a user waits on in an open sheet end within [`READ_BUDGET`]: past it
//! the read is aborted and the call is `platform.timeout`, so the sheet says
//! so and can be tried again. The bound waits on the task that runs
//! the read, from outside it, so a read whose proof blocks its worker while
//! SPV verifies the quorum (`platform/trust.rs` `wait_for_verified`, up to
//! 120 s a quorum) still ends on time. Writes are never bounded here.

use std::future::Future;
use std::time::Duration;

use futures_util::FutureExt;
use futures_util::future::{AbortHandle, AbortRegistration, Abortable};

use crate::NetworkSession;
use crate::platform::PlatformError;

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
    if let Some(budget) = *crate::platform::runtime::guard(&session.platform.read_budget) {
        return budget;
    }
    #[cfg(not(test))]
    let _ = session;
    READ_BUDGET
}

/// `read`, or `platform.timeout` once `budget` passes, `abort` then aborting
/// the read's body ([`abortable`]).
/// The read and the body are boxed as they are wrapped, here and in
/// [`bounded_unaborted`] and [`abortable`], so a caller's future holds a
/// pointer, not the read (tests/future_sizes.rs).
pub(crate) fn bounded<T, E, Fut>(
    budget: Duration,
    abort: &AbortHandle,
    read: Fut,
) -> impl Future<Output = Result<T, E>>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    let read = Box::pin(read);
    async move {
        tokio::time::timeout(budget, read)
            .await
            .unwrap_or_else(|_| {
                abort.abort();
                Err(PlatformError::Timeout.into())
            })
    }
}

/// `read`, or `platform.timeout` once `budget` passes. Nothing is aborted:
/// a task the read started runs on to its end (for work that must, such as
/// a first bind of the shielded accounts).
pub(crate) fn bounded_unaborted<T, E, Fut>(
    budget: Duration,
    read: Fut,
) -> impl Future<Output = Result<T, E>>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    let read = Box::pin(read);
    async move {
        tokio::time::timeout(budget, read)
            .await
            .unwrap_or_else(|_| Err(PlatformError::Timeout.into()))
    }
}

/// `body`, ended `platform.cancelled` at its next await once its
/// [`AbortHandle`] aborts.
pub(crate) fn abortable<T, E, Fut>(
    registration: AbortRegistration,
    body: Fut,
) -> impl Future<Output = Result<T, E>> + Send
where
    Fut: Future<Output = Result<T, E>> + Send,
    E: From<PlatformError>,
{
    Abortable::new(Box::pin(body), registration)
        .map(|ended| ended.unwrap_or_else(|_| Err(PlatformError::Cancelled.into())))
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

    /// A read whose task blocks its worker, as a proof waiting for SPV does,
    /// until the test lets it go: the bound ends the call while it is still
    /// blocked (no clock to race), and the abort ends the body at its next
    /// await once it is let go.
    #[test]
    fn a_read_that_blocks_its_worker_ends_at_the_budget() {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, Ordering};
        let rt = runtime();
        let (abort, registration) = AbortHandle::new_pair();
        let (go, blocked) = std::sync::mpsc::channel::<()>();
        let (unblocked, after) = (
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        );
        let (seen_unblocked, seen_after) = (Arc::clone(&unblocked), Arc::clone(&after));
        let task = rt.spawn(abortable(registration, async move {
            blocked.recv().unwrap();
            seen_unblocked.store(true, Ordering::SeqCst);
            tokio::task::yield_now().await;
            seen_after.store(true, Ordering::SeqCst);
            Ok::<_, PlatformError>(())
        }));
        let read = async { task.await.unwrap() };
        let ended = rt.block_on(bounded(Duration::from_millis(200), &abort, read));
        assert_eq!(ended, Err(PlatformError::Timeout));
        assert!(
            !unblocked.load(Ordering::SeqCst),
            "ended while the worker was blocked"
        );
        go.send(()).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        while !unblocked.load(Ordering::SeqCst) {
            assert!(
                std::time::Instant::now() < deadline,
                "the body never ran again"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(200));
        assert!(!after.load(Ordering::SeqCst), "the body ran on");
    }

    #[test]
    fn a_read_within_the_budget_is_its_answer() {
        let rt = runtime();
        let (abort, registration) = AbortHandle::new_pair();
        let read = abortable(registration, async { Ok::<_, PlatformError>(7) });
        assert_eq!(rt.block_on(bounded(READ_BUDGET, &abort, read)), Ok(7));
        let (abort, registration) = AbortHandle::new_pair();
        abort.abort();
        let read = abortable(registration, async { Ok::<_, PlatformError>(7) });
        assert_eq!(
            rt.block_on(bounded(READ_BUDGET, &abort, read)),
            Err(PlatformError::Cancelled)
        );
    }
}
