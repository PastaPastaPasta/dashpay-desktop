package org.dash.wallet.device

/**
 * Whether a location permission request that came back refused was refused for good, so only the
 * app's page in Settings can change it. The OS shows its dialog again after a first "Don't allow"
 * (`askAgain`). A dialog closed without a choice is no refusal: the dialog showed (`dialogShown`,
 * [LocationRequest]), where a refusal for good answers with no dialog, and the request did not
 * follow a refusal (`askedAfterRefusal`, which a second "Don't allow" does).
 */
internal fun refusedForGood(askAgain: Boolean, askedAfterRefusal: Boolean, dialogShown: Boolean): Boolean =
  !askAgain && (askedAfterRefusal || !dialogShown)

/** A permission request answered sooner than this showed no dialog (refused for good). */
internal const val DIALOG_SHOWN_MS = 400L

/**
 * One location permission request at a time: whether it followed a refusal, and whether the OS
 * showed its dialog for it: the answer took a moment, and the dialog took the app's window's focus.
 * A refusal for good draws no dialog. The OS's permission activity still starts, and pauses the
 * app, but finishes without a window, so the app's window keeps its focus however long that takes
 * on a busy phone. Where the window had no focus to lose when the request went out (split screen),
 * or loses it anyway, the answer time alone decides, as before.
 */
internal class LocationRequest(private val now: () -> Long) {
  private var askedAfterRefusal = false
  private var at = 0L
  private var focusWatched = false
  private var lostFocus = false

  /** The request goes out; `askAgain`: the OS would show a refused permission's dialog again;
   * `focused`: the app's window has the focus a dialog would take. */
  fun start(askAgain: Boolean, focused: Boolean) {
    askedAfterRefusal = askAgain
    at = now()
    focusWatched = focused
    lostFocus = false
  }

  /** The app's window lost its focus. */
  fun focusLost() {
    lostFocus = true
  }

  /** The request came back refused: whether for good (only the app's Settings page helps). */
  fun refusedForGood(askAgain: Boolean): Boolean {
    val dialogShown = now() - at >= DIALOG_SHOWN_MS && (lostFocus || !focusWatched)
    return refusedForGood(askAgain, askedAfterRefusal, dialogShown)
  }
}
