package org.dash.wallet.device

import android.text.InputType
import android.view.inputmethod.EditorInfo

/**
 * What the web view tells the keyboard about a field. The generated `RustWebView` calls [harden]
 * from its `onCreateInputConnection` (rust/.cargo/config.toml, `WRY_RUSTWEBVIEW_CLASS_EXTENSION`).
 * - No field of the app teaches the keyboard: no personalized learning, so a recovery phrase or a
 *   name typed here never reaches the keyboard's dictionary or its cloud.
 * - While a secret screen is up (the phrase, its passphrase, the keys: [secret], set with the
 *   window's FLAG_SECURE), a text field also asks for no suggestions and no correction.
 */
object Keyboard {
  @Volatile
  var secret = false

  @JvmStatic
  fun harden(attrs: EditorInfo) {
    attrs.imeOptions = attrs.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    if (secret && attrs.inputType and InputType.TYPE_MASK_CLASS == InputType.TYPE_CLASS_TEXT) {
      attrs.inputType = (attrs.inputType or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS) and
        (InputType.TYPE_TEXT_FLAG_AUTO_CORRECT or InputType.TYPE_TEXT_FLAG_AUTO_COMPLETE).inv()
    }
  }
}
