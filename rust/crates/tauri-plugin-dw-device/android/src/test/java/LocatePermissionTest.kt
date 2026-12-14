package org.dash.wallet.device

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocatePermissionTest {
  @Test
  fun aFirstDontAllowIsAskedAgain() {
    assertFalse(refusedForGood(askAgain = true, refusedBefore = false, dialogShown = true))
  }

  @Test
  fun aDialogClosedWithoutAChoiceIsNoRefusal() {
    assertFalse(refusedForGood(askAgain = false, refusedBefore = false, dialogShown = true))
  }

  @Test
  fun aSecondDontAllowIsForGood() {
    assertTrue(refusedForGood(askAgain = false, refusedBefore = true, dialogShown = true))
  }

  @Test
  fun anAnswerWithNoDialogIsForGood() {
    assertTrue(refusedForGood(askAgain = false, refusedBefore = false, dialogShown = false))
  }

  private var clock = 0L
  private val memory = object : RefusalMemory {
    override var refusedOnce = false
  }
  private val request = LocationRequest({ clock }, memory)

  /** One request, answered `ms` later: refused, the OS then asking again or not. */
  private fun refused(askedAgainBefore: Boolean, askAgainAfter: Boolean, ms: Long): Boolean {
    request.start(askAgain = askedAgainBefore)
    clock += ms
    return request.refusedForGood(askAgain = askAgainAfter)
  }

  @Test
  fun aRefusalForGoodAfterADontAllowCountsHoweverSlowTheAnswer() {
    // Press 1: the dialog, "Don't allow"; the OS will ask again.
    assertFalse(refused(askedAgainBefore = false, askAgainAfter = true, ms = 2_000))
    // Press 2: the dialog, "Don't allow" again: for good.
    assertTrue(refused(askedAgainBefore = true, askAgainAfter = false, ms = 2_000))
    // Press 3, later, on a busy phone: no dialog, a slow answer, still for good.
    assertTrue(refused(askedAgainBefore = false, askAgainAfter = false, ms = 1_000))
  }

  @Test
  fun aSlowRefusalForGoodIsRememberedAcrossLaunches() {
    memory.refusedOnce = true
    val relaunched = LocationRequest({ clock }, memory)
    relaunched.start(askAgain = false)
    clock += 1_000
    assertTrue(relaunched.refusedForGood(askAgain = false))
  }

  @Test
  fun aFirstDialogClosedWithoutAChoiceIsNoRefusal() {
    assertFalse(refused(askedAgainBefore = false, askAgainAfter = false, ms = 1_000))
    assertFalse(memory.refusedOnce)
  }

  @Test
  fun aFirstQuickRefusalIsForGood() {
    assertTrue(refused(askedAgainBefore = false, askAgainAfter = false, ms = 100))
  }

  @Test
  fun aDialogClosedAfterADontAllowIsAskedAgain() {
    assertFalse(refused(askedAgainBefore = false, askAgainAfter = true, ms = 2_000))
    // The OS still says it would ask again: closing the dialog changed nothing.
    assertFalse(refused(askedAgainBefore = true, askAgainAfter = true, ms = 2_000))
  }

  @Test
  fun aGrantStartsOver() {
    assertFalse(refused(askedAgainBefore = false, askAgainAfter = true, ms = 2_000))
    request.granted()
    assertFalse(memory.refusedOnce)
    // Granted, then reset to ask: a dialog closed without a choice is no refusal again.
    assertFalse(refused(askedAgainBefore = false, askAgainAfter = false, ms = 1_000))
  }
}
