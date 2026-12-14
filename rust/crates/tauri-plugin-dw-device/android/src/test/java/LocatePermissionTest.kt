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

  private var clock = 0L
  private val request = LocationRequest { clock }

  @Test
  fun aSlowRefusalForGoodIsForGood() {
    // No dialog: the window kept its focus, though a busy phone took a second to answer.
    request.start(askAgain = false, focused = true)
    clock += 1_000
    assertTrue(request.refusedForGood(askAgain = false))
  }

  @Test
  fun aDialogClosedAfterAMomentIsNoRefusal() {
    request.start(askAgain = false, focused = true)
    request.focusLost()
    clock += 1_000
    assertFalse(request.refusedForGood(askAgain = false))
  }

  @Test
  fun aQuickAnswerIsForGoodEvenIfTheWindowLostFocus() {
    request.start(askAgain = false, focused = true)
    request.focusLost()
    clock += 100
    assertTrue(request.refusedForGood(askAgain = false))
  }

  @Test
  fun withNoFocusToLoseTheAnswerTimeDecides() {
    request.start(askAgain = false, focused = false)
    clock += 1_000
    assertFalse(request.refusedForGood(askAgain = false))
    request.start(askAgain = false, focused = false)
    clock += 100
    assertTrue(request.refusedForGood(askAgain = false))
  }

  @Test
  fun aSecondDontAllowThroughTheDialogIsForGood() {
    request.start(askAgain = true, focused = true)
    request.focusLost()
    clock += 1_000
    assertTrue(request.refusedForGood(askAgain = false))
  }

  @Test
  fun eachRequestStartsWithTheFocusItHas() {
    request.start(askAgain = false, focused = true)
    request.focusLost()
    clock += 1_000
    assertFalse(request.refusedForGood(askAgain = false))
    request.start(askAgain = false, focused = true)
    clock += 1_000
    assertTrue(request.refusedForGood(askAgain = false))
  }
}
