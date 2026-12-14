package org.dash.wallet.device

/**
 * Whether a location permission request that came back refused was refused for good, so only the
 * app's page in Settings can change it. The OS shows its dialog again after a first "Don't allow"
 * (`askAgain`), and stops only through a refusal for good, so a refusal after the OS once said it
 * would ask again, with no grant since (`refusedBefore`), is for good. A first refusal is for good
 * only if no dialog showed (`dialogShown`): a dialog closed without a choice is no refusal.
 */
internal fun refusedForGood(askAgain: Boolean, refusedBefore: Boolean, dialogShown: Boolean): Boolean =
  !askAgain && (refusedBefore || !dialogShown)

/** A permission request answered sooner than this showed no dialog (refused for good). */
internal const val DIALOG_SHOWN_MS = 400L

/** Kept across launches (never backed up): the OS said it would ask again, with no grant since. */
internal interface RefusalMemory {
  var refusedOnce: Boolean
}

/**
 * The location permission requests: when the last went out, and what the OS said before it. A
 * refusal for good after an earlier "Don't allow" counts however long a busy phone takes to answer;
 * only a first refusal falls back to the answer time, where a dialog someone closed was up for a
 * moment.
 */
internal class LocationRequest(private val now: () -> Long, private val memory: RefusalMemory) {
  private var at = 0L

  /** The request goes out; `askAgain`: the OS would show a refused permission's dialog again. */
  fun start(askAgain: Boolean) {
    if (askAgain) memory.refusedOnce = true
    at = now()
  }

  /** The permission is granted: a later refusal starts over. */
  fun granted() {
    if (memory.refusedOnce) memory.refusedOnce = false
  }

  /** The request came back refused: whether for good (only the app's Settings page helps). */
  fun refusedForGood(askAgain: Boolean): Boolean {
    if (askAgain) memory.refusedOnce = true
    return refusedForGood(askAgain, memory.refusedOnce, now() - at >= DIALOG_SHOWN_MS)
  }
}
