//! The old apps' wrong-PIN rules (Android `PinRetryController`, iOS `LockoutPolicy`): three free
//! tries, then a wait of 6^(n-3) minutes after the nth, and from the 8th no PIN at all.
//!
//! The counters are the old apps' own, so that tries made there count here, and tries made here
//! count there after a rollback. Pure: the clock is passed in, and storing the new counter
//! *before* the answer is shown is the caller's.

use std::collections::BTreeSet;

const FREE: u32 = 3;
const LIMIT: u32 = 8;
const MINUTE_MS: i128 = 60_000;

/// Whether a PIN may be tried now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    /// `left` wrong ones until only the phrase opens the wallet.
    Open {
        left: u32,
    },
    Wait {
        seconds: u64,
        left: u32,
    },
    /// Eight wrong PINs: only the phrase opens the wallet.
    PhraseOnly,
}

/// `failed_at` and `now` on one clock, in milliseconds.
fn gate(failures: u32, failed_at: i128, now: i128) -> Gate {
    if failures >= LIMIT {
        return Gate::PhraseOnly;
    }
    let left = LIMIT - failures;
    if failures < FREE {
        return Gate::Open { left };
    }
    let wait = 6i128.pow(failures - FREE) * MINUTE_MS;
    let remaining = failed_at + wait - now;
    if remaining <= 0 {
        return Gate::Open { left };
    }
    // Over a whole wait only when the clock went back. It still waits until the clock has passed
    // the wait's end, as in the old apps; the number shown is never more than the wait itself.
    let seconds = (remaining.min(wait) + 999) / 1000;
    Gate::Wait {
        seconds: seconds as u64,
        left,
    }
}

/// Android's counter: SharedPreferences `pin_retry_controller_prefs`.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct AndroidCounter {
    /// `failed_pins`: each different wrong PIN, once. The old app keeps them as typed.
    pub failed_pins: BTreeSet<String>,
    /// `fail_height`: [`Self::now`] at the last new wrong PIN.
    pub fail_height: i64,
    /// `secure_time`: a server's time in milliseconds, or 0.
    pub secure_time: i64,
}

impl std::fmt::Debug for AndroidCounter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AndroidCounter")
            .field("failed_pins", &self.failed_pins.len())
            .field("fail_height", &self.fail_height)
            .field("secure_time", &self.secure_time)
            .finish()
    }
}

impl AndroidCounter {
    /// The old app's clock is the *sum* of the last server time and the phone's.
    fn now(&self, clock_ms: i64) -> i128 {
        i128::from(self.secure_time) + i128::from(clock_ms)
    }

    fn failures(&self) -> u32 {
        u32::try_from(self.failed_pins.len()).unwrap_or(u32::MAX)
    }

    pub fn gate(&self, clock_ms: i64) -> Gate {
        gate(self.failures(), self.fail_height.into(), self.now(clock_ms))
    }

    /// The counter to store after `pin` was wrong; `None` when the same PIN was wrong before,
    /// which the old app does not count again.
    pub fn failed(&self, pin: &str, clock_ms: i64) -> Option<Self> {
        let mut next = self.clone();
        if !next.failed_pins.insert(pin.to_owned()) {
            return None;
        }
        // At the limit the old app leaves the time alone.
        if next.failures() < LIMIT {
            next.fail_height = i64::try_from(self.now(clock_ms)).unwrap_or(i64::MAX);
        }
        Some(next)
    }

    /// The counter to store after the right PIN.
    pub fn passed(&self) -> Self {
        Self {
            secure_time: self.secure_time,
            ..Self::default()
        }
    }
}

/// iOS's counter: keychain `pinfailcount` and `pinfailheight`, defaults `SECURE_TIME`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct IosCounter {
    /// Counted unsigned, as the old app reads it: a negative number is over any limit.
    pub fail_count: i64,
    /// Seconds since 1970 of the last wrong PIN.
    pub fail_height: i64,
    /// Seconds since 1970: the latest time ever seen, which never goes back.
    pub secure_time: i64,
}

impl IosCounter {
    fn now(&self, clock_secs: i64) -> i64 {
        self.secure_time.max(clock_secs)
    }

    pub fn gate(&self, clock_secs: i64) -> Gate {
        let failures = u32::try_from(self.fail_count as u64).unwrap_or(u32::MAX);
        let ms = |secs: i64| i128::from(secs) * 1000;
        gate(failures, ms(self.fail_height), ms(self.now(clock_secs)))
    }

    /// The counter to store after a wrong PIN: every one counts.
    pub fn failed(&self, clock_secs: i64) -> Self {
        let now = self.now(clock_secs);
        Self {
            fail_count: (self.fail_count as u64).saturating_add(1) as i64,
            fail_height: now,
            secure_time: now,
        }
    }

    /// The counter to store after the right PIN.
    pub fn passed(&self, clock_secs: i64) -> Self {
        Self {
            fail_count: 0,
            fail_height: 0,
            secure_time: self.now(clock_secs),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_797_000_000;

    /// Wrong PINs so far, and the minutes waited after them.
    const WAITS: [(u32, u64); 5] = [(3, 1), (4, 6), (5, 36), (6, 216), (7, 1296)];

    #[test]
    fn both_apps_wait_six_times_longer_after_each_wrong_pin_from_the_third() {
        let mut ios = IosCounter::default();
        let mut android = AndroidCounter {
            secure_time: 1_796_999_000_000,
            ..AndroidCounter::default()
        };
        for n in 1..=8u32 {
            ios = ios.failed(NOW);
            android = android.failed(&format!("{n:04}"), NOW * 1000).unwrap();
            let gates = [ios.gate(NOW), android.gate(NOW * 1000)];
            assert_eq!(gates[0], gates[1], "after {n}");
            let left = 8 - n;
            match WAITS.iter().find(|w| w.0 == n) {
                Some(&(_, minutes)) => {
                    let seconds = minutes * 60;
                    assert_eq!(gates[0], Gate::Wait { seconds, left });
                    let end = NOW + seconds as i64;
                    assert_eq!(ios.gate(end - 1), Gate::Wait { seconds: 1, left });
                    assert_eq!(ios.gate(end), Gate::Open { left });
                    assert_eq!(
                        android.gate(end * 1000 - 1),
                        Gate::Wait { seconds: 1, left }
                    );
                    assert_eq!(android.gate(end * 1000), Gate::Open { left });
                }
                None if n < 3 => assert_eq!(gates[0], Gate::Open { left }),
                None => assert_eq!(gates[0], Gate::PhraseOnly),
            }
        }
        // No clock opens it again.
        assert_eq!(ios.gate(i64::MAX), Gate::PhraseOnly);
        assert_eq!(android.gate(i64::MAX), Gate::PhraseOnly);
    }

    #[test]
    fn android_counts_a_repeated_wrong_pin_once_and_ios_each_time() {
        let once = AndroidCounter::default().failed("1111", NOW).unwrap();
        assert_eq!(once.failed("1111", NOW + 5), None);
        assert_eq!(once.failed("2222", NOW).unwrap().failures(), 2);
        assert_eq!(IosCounter::default().failed(NOW).failed(NOW).fail_count, 2);
    }

    #[test]
    fn the_eighth_android_failure_leaves_the_time() {
        let seven = (1..=7).fold(AndroidCounter::default(), |c, n| {
            c.failed(&n.to_string(), NOW).unwrap()
        });
        assert_eq!(seven.failed("8", NOW + 99).unwrap().fail_height, NOW);
    }

    #[test]
    fn a_clock_set_back_does_not_open_the_gate_and_shows_no_more_than_the_wait() {
        let ios = IosCounter::default().failed(NOW).failed(NOW).failed(NOW);
        let wait = Gate::Wait {
            seconds: 60,
            left: 5,
        };
        // iOS remembers the latest time it saw.
        assert_eq!(ios.gate(0), wait);
        let android = ["1", "2", "3"]
            .iter()
            .fold(AndroidCounter::default(), |c, p| {
                c.failed(p, NOW * 1000).unwrap()
            });
        assert_eq!(android.gate(0), wait);
    }

    #[test]
    fn a_right_pin_clears_the_failures_and_keeps_the_time() {
        let ios = IosCounter::default().failed(NOW).passed(NOW + 1);
        assert_eq!((ios.fail_count, ios.fail_height), (0, 0));
        assert_eq!(ios.secure_time, NOW + 1);
        let android = AndroidCounter {
            secure_time: 7,
            ..AndroidCounter::default()
        };
        assert_eq!(android.failed("1", 1).unwrap().passed(), android);
    }

    #[test]
    fn stored_nonsense_neither_panics_nor_opens() {
        for (count, height, time) in [
            (-1, i64::MAX, i64::MIN),
            (i64::MIN, i64::MIN, i64::MAX),
            (i64::MAX, 0, 0),
        ] {
            let c = IosCounter {
                fail_count: count,
                fail_height: height,
                secure_time: time,
            };
            assert_eq!(c.gate(NOW), Gate::PhraseOnly);
            assert_eq!(c.failed(NOW).gate(NOW), Gate::PhraseOnly);
        }
        let android = AndroidCounter {
            failed_pins: ["1", "2", "3"].map(String::from).into(),
            fail_height: i64::MAX,
            secure_time: i64::MIN,
        };
        assert!(matches!(android.gate(i64::MIN), Gate::Wait { .. }));
        assert!(android.failed("4", i64::MAX).is_some());
    }

    #[test]
    fn debug_shows_no_pin() {
        let c = AndroidCounter::default().failed("4711", NOW).unwrap();
        assert!(!format!("{c:?}").contains("4711"));
    }
}
