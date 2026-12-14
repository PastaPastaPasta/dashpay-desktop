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
}
