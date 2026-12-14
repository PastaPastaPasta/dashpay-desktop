package org.dash.wallet.device

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocatePermissionTest {
  @Test
  fun aFirstDontAllowIsAskedAgain() {
    assertFalse(refusedForGood(askAgain = true, askedAfterRefusal = false, dialogShown = true))
  }

  @Test
  fun aDialogClosedWithoutAChoiceIsNoRefusal() {
    assertFalse(refusedForGood(askAgain = false, askedAfterRefusal = false, dialogShown = true))
  }

  @Test
  fun aSecondDontAllowIsForGood() {
    assertTrue(refusedForGood(askAgain = false, askedAfterRefusal = true, dialogShown = true))
  }

  @Test
  fun anAnswerWithNoDialogIsForGood() {
    assertTrue(refusedForGood(askAgain = false, askedAfterRefusal = false, dialogShown = false))
  }

  private val request = LocationRequest()

  @Test
  fun aRefusalForGoodCountsHoweverLongTheAnswerTakes() {
    // No dialog: the activity never paused, however long a loaded phone took to answer.
    request.start(askAgain = false)
    assertTrue(request.refusedForGood(askAgain = false))
  }

  @Test
  fun aDialogClosedQuicklyWithoutAChoiceIsNoRefusal() {
    request.start(askAgain = false)
    request.paused()
    assertFalse(request.refusedForGood(askAgain = false))
  }

  @Test
  fun aSecondDontAllowThroughTheDialogIsForGood() {
    request.start(askAgain = true)
    request.paused()
    assertTrue(request.refusedForGood(askAgain = false))
  }
}
