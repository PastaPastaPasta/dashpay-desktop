//! Quitting (issue 399). `RunEvent::Exit` waits for the engine's shutdown on
//! the event loop's thread, which can take a while (a Shielded pass being
//! drained). Nothing is drawn meanwhile, so a window still shown there stays
//! on screen, frozen, until the process ends. [`hide_for_exit`] takes every
//! window and the tray icon off the screen first.
//!
//! What is gone from the screen may not live on: the open wallet locks
//! next, the wait has a limit (`AppState::shutdown_engine`), and
//! [`end_if_stuck`] ends the process when even that does not come to its end
//! (issue 426). A process left behind would hold the data folder, and every
//! launch would say that the app is still closing.

use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};

/// How much longer than the engine's close the rest of the exit may take.
#[cfg(desktop)]
const EXIT_GRACE: Duration = Duration::from_secs(5);

/// From the exit's start: the process ends by itself, or it is ended.
/// Not for the Windows updater's shutdown (`updates::before_exit`): the app goes on when the installer
/// does not start.
#[cfg(desktop)]
pub fn end_if_stuck() {
    dw_desktop::process::end_within(crate::state::QUIT_LIMIT + EXIT_GRACE);
}

/// Hides every window and the tray icon now, on the event loop's thread,
/// before the exit blocks it. On Linux the GTK window is hidden directly and
/// the display flushed: Tauri's own `hide` there is queued for an event loop
/// turn that never comes. The window-state plugin saved the geometry before.
pub fn hide_for_exit<R: Runtime>(app: &AppHandle<R>) {
    for window in app.webview_windows().values() {
        #[cfg(target_os = "linux")]
        if let Ok(gtk_window) = window.gtk_window() {
            use gtk::prelude::WidgetExt;
            gtk_window.hide();
            continue;
        }
        let _ = window.hide();
    }
    #[cfg(desktop)]
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_visible(false);
    }
    #[cfg(target_os = "linux")]
    if let Some(display) = gtk::gdk::Display::default() {
        display.flush();
    }
}
