//! The device's boot clock.

use std::io;

/// Milliseconds since the device started, sleep included, on a clock nobody
/// can set: Linux and Android `CLOCK_BOOTTIME`, Apple `CLOCK_MONOTONIC`,
/// Windows `GetTickCount64`.
#[cfg(any(target_os = "linux", target_os = "android", target_vendor = "apple"))]
pub fn since_boot_ms() -> io::Result<u64> {
    use rustix::time::{ClockId, clock_gettime};
    #[cfg(any(target_os = "linux", target_os = "android"))]
    const CLOCK: ClockId = ClockId::Boottime;
    #[cfg(target_vendor = "apple")]
    const CLOCK: ClockId = ClockId::Monotonic;
    let now = clock_gettime(CLOCK);
    Ok(u64::try_from(now.tv_sec).unwrap_or(0) * 1000
        + u64::try_from(now.tv_nsec).unwrap_or(0) / 1_000_000)
}

#[cfg(windows)]
pub fn since_boot_ms() -> io::Result<u64> {
    // SAFETY: takes nothing and cannot fail.
    Ok(unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() })
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "android",
    target_vendor = "apple",
    windows
)))]
pub fn since_boot_ms() -> io::Result<u64> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "no boot clock on this platform",
    ))
}
