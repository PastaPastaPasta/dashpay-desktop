package org.dash.wallet.device

/**
 * Whether a location permission request that came back refused was refused for good, so only the
 * app's page in Settings can change it. The OS shows its dialog again after a first "Don't allow"
 * (`askAgain`). A dialog closed without a choice is no refusal: the dialog showed (`dialogShown`),
 * where a refusal for good answers with no dialog, and the request did not follow a refusal
 * (`askedAfterRefusal`, which a second "Don't allow" does).
 */
internal fun refusedForGood(askAgain: Boolean, askedAfterRefusal: Boolean, dialogShown: Boolean): Boolean =
  !askAgain && (askedAfterRefusal || !dialogShown)

/**
 * One location permission request at a time: whether it followed a refusal, and whether the OS
 * showed its dialog for it. The dialog is a system activity over the app's, so the app's activity
 * pauses while it is up; a refusal for good answers with no dialog and no pause, however long that
 * answer takes on a busy phone. (A pause for another reason, the app leaving mid-request, reads as a
 * dialog: the next press asks again, which is the safe side.)
 */
internal class LocationRequest {
  private var out = false
  private var askedAfterRefusal = false
  private var dialogShown = false

  /** The request goes out; `askAgain`: the OS would show a refused permission's dialog again. */
  fun start(askAgain: Boolean) {
    out = true
    askedAfterRefusal = askAgain
    dialogShown = false
  }

  /** The app's activity paused. */
  fun paused() {
    if (out) dialogShown = true
  }

  /** The request came back refused: whether for good (only the app's Settings page helps). */
  fun refusedForGood(askAgain: Boolean): Boolean {
    out = false
    return refusedForGood(askAgain, askedAfterRefusal, dialogShown)
  }
}
