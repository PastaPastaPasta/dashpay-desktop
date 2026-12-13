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
    if let Some(budget) = *(session.platform.read_budget.lock()).unwrap_or_else(|p| p.into_inner())
    {
        return budget;
    }
    let _ = session;
    READ_BUDGET
}

/// `read`, or `platform.timeout` once `budget` passes, `abort` then aborting
/// the read's body ([`abortable`]).
pub(crate) async fn bounded<T, E, Fut>(
    budget: Duration,
    abort: &AbortHandle,
    read: Fut,
) -> Result<T, E>
where
    Fut: Future<Output = Result<T, E>>,
    E: From<PlatformError>,
{
    tokio::time::timeout(budget, read)
        .await
        .unwrap_or_else(|_| {
            abort.abort();
            Err(PlatformError::Timeout.into())
        })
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
    Abortable::new(body, registration)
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

    /// A read whose task blocks its worker, as a proof waiting for SPV does:
    /// the bound still ends the call on time, and the abort ends the body at
    /// its next await.
    #[test]
    fn a_read_that_blocks_its_worker_ends_at_the_budget() {
        let rt = runtime();
        let (abort, registration) = AbortHandle::new_pair();
        let after = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let seen = std::sync::Arc::clone(&after);
        let task = rt.spawn(abortable(registration, async move {
            std::thread::sleep(Duration::from_millis(1500));
            tokio::task::yield_now().await;
            seen.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok::<_, PlatformError>(())
        }));
        let started = std::time::Instant::now();
        let read = async { task.await.unwrap() };
        let ended = rt.block_on(bounded(Duration::from_millis(200), &abort, read));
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
