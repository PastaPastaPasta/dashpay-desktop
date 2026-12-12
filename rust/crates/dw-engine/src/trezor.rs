use std::sync::{Mutex, mpsc};
use std::time::{Duration, Instant};

use dw_hw::{Error, Prompt, Reply};
use zeroize::Zeroizing;

use crate::NetworkSession;

struct Pending {
    operation: String,
    id: String,
    kind: Prompt,
    sender: mpsc::SyncSender<Reply>,
}

#[derive(Default)]
pub(crate) struct Prompts(Mutex<Option<Pending>>);

impl Prompts {
    pub(crate) fn ask(
        &self,
        operation: &str,
        kind: Prompt,
        deadline: Instant,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reply, Error> {
        let (sender, receiver) = mpsc::sync_channel(1);
        let id = hex::encode(rand::random::<[u8; 16]>());
        {
            let mut slot = self.0.lock().unwrap();
            if slot.is_some() {
                return Err(Error::Busy);
            }
            *slot = Some(Pending {
                operation: operation.to_owned(),
                id: id.clone(),
                kind,
                sender,
            });
        }
        let result = loop {
            if cancelled() {
                break Err(Error::Cancelled);
            }
            let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                break Err(Error::Transport);
            };
            match receiver.recv_timeout(remaining.min(Duration::from_millis(100))) {
                Ok(reply) if !cancelled() => break Ok(reply),
                Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => break Err(Error::Cancelled),
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
            }
        };
        self.0.lock().unwrap().take_if(|pending| pending.id == id);
        result
    }

    fn current(&self, operation: &str) -> Option<(String, Prompt)> {
        self.0
            .lock()
            .unwrap()
            .as_ref()
            .filter(|pending| pending.operation == operation)
            .map(|pending| (pending.id.clone(), pending.kind))
    }

    fn respond(&self, operation: &str, id: &str, reply: Option<Reply>) -> bool {
        let Some(pending) = self
            .0
            .lock()
            .unwrap()
            .take_if(|pending| pending.operation == operation && pending.id == id)
        else {
            return false;
        };
        reply.is_none_or(|value| pending.sender.send(value).is_ok())
    }
}

impl NetworkSession {
    pub fn trezor_prompt(&self, operation: &str) -> Option<(String, Prompt)> {
        self.trezor_prompts.current(operation)
    }

    pub fn trezor_reply(
        &self,
        operation: &str,
        id: &str,
        answer: Option<Zeroizing<String>>,
        confirmation: Option<Zeroizing<String>>,
    ) -> bool {
        self.trezor_prompts.respond(
            operation,
            id,
            answer.map(|answer| Reply {
                answer,
                confirmation,
            }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread;

    #[test]
    fn trezor_pending_reply_is_scoped_single_use_and_cleared_on_lock() {
        let prompts = Prompts::default();
        let locked = AtomicBool::new(false);
        let deadline = Instant::now() + Duration::from_secs(10);
        let wait = || loop {
            if let Some((id, kind)) = prompts.current("active") {
                assert_eq!(kind, Prompt::Pin);
                break id;
            }
            assert!(Instant::now() < deadline);
            thread::yield_now();
        };
        let ask = || {
            prompts.ask("active", Prompt::Pin, deadline, &|| {
                locked.load(Ordering::SeqCst)
            })
        };
        thread::scope(|scope| {
            let first = scope.spawn(ask);
            let id = wait();
            assert!(prompts.current("stale").is_none());
            assert!(!prompts.respond("stale", &id, None));
            assert!(!prompts.respond("active", "old", None));
            assert!(prompts.respond(
                "active",
                &id,
                Some(Reply {
                    answer: Zeroizing::new("789".into()),
                    confirmation: None,
                })
            ));
            assert_eq!(first.join().unwrap().unwrap().answer.as_str(), "789");
            assert!(!prompts.respond("active", &id, None));
            let second = scope.spawn(ask);
            let fresh = wait();
            assert_ne!(id, fresh);
            assert!(prompts.respond("active", &fresh, None));
            assert!(matches!(second.join().unwrap(), Err(Error::Cancelled)));
            let third = scope.spawn(ask);
            let last = wait();
            locked.store(true, Ordering::SeqCst);
            assert!(matches!(third.join().unwrap(), Err(Error::Cancelled)));
            assert!(!prompts.respond("active", &last, None));
        });
        assert!(matches!(
            prompts.ask("active", Prompt::Pin, Instant::now(), &|| false),
            Err(Error::Transport)
        ));
        assert!(prompts.current("active").is_none());
    }
}
