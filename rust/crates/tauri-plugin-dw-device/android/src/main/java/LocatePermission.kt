package org.dash.wallet.device

/**
 * Whether a location permission request that came back refused was refused for good, so only the
 * app's page in Settings can change it. The OS shows its dialog again after a first "Don't allow"
 * (`askAgain`). A dialog closed without a choice is no refusal: it was up for a moment
 * (`dialogShown`), where a refusal for good answers at once with no dialog, and the request did not
 * follow a refusal (`askedAfterRefusal`, which a second "Don't allow" does).
 */
internal fun refusedForGood(askAgain: Boolean, askedAfterRefusal: Boolean, dialogShown: Boolean): Boolean =
  !askAgain && (askedAfterRefusal || !dialogShown)
