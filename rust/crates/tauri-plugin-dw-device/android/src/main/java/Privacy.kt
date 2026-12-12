package org.dash.wallet.device

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.WebView
import androidx.core.content.ContextCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

/**
 * What the phone shows of the wallet while the user is not in it.
 * - The app switcher: Android 13+ takes no screenshot of the app for it. Below 13 the window is
 *   FLAG_SECURE while paused, which the switcher's snapshot honours, and goes back to what the
 *   screen asked for ([secureScreen]) on resume.
 * - The return: once the app stopped (the user left, or a full-screen screen of ours went over
 *   it), a cover in the window's colour lies over the web view until the renderer says it drew
 *   the return ([uncover]): the lock screen when Auto-Lock locked, else the app. So the frame from
 *   before leaving never shows again. A page that is alive, not deciding a return (its root's
 *   `data-dw-return`), and still silent after [REVEAL_WAIT_MS] is uncovered with a log line; a page
 *   that does not answer, or is still deciding, stays covered.
 */
object Privacy {
  private const val TAG = "dw-privacy"
  private const val REVEAL_WAIT_MS = 8_000L

  private val main = Handler(Looper.getMainLooper())
  private var activity: Activity? = null
  private var webView: WebView? = null
  private var cover: View? = null
  private var drawn = 0

  /** A secret screen asked for FLAG_SECURE (the phrase, the keys). */
  @Volatile
  private var secureScreen = false

  private val revealLate = object : Runnable {
    override fun run() {
      val view = webView ?: return
      if (cover == null) return
      view.evaluateJavascript("document.documentElement.dataset.dwReturn || 'idle'") { answer ->
        if (cover == null) return@evaluateJavascript
        if (answer == null || answer == "null" || answer.contains("pending")) {
          main.postDelayed(this, REVEAL_WAIT_MS)
        } else {
          Log.w(TAG, "the page did not draw its return in $REVEAL_WAIT_MS ms; uncovered")
          remove()
        }
      }
    }
  }

  fun attach(activity: Activity, webView: WebView) {
    this.activity = activity
    this.webView = webView
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(false)
      return
    }
    (activity as? LifecycleOwner)?.lifecycle?.addObserver(object : DefaultLifecycleObserver {
      override fun onPause(owner: LifecycleOwner) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }

      override fun onResume(owner: LifecycleOwner) {
        if (!secureScreen) activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    })
  }

  /** The renderer's secret screen (`setSecure`): its FLAG_SECURE, and a keyboard that suggests nothing. */
  fun secureScreen(on: Boolean) {
    secureScreen = on
    Keyboard.secret = on
    val view = webView ?: return
    (view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.restartInput(view)
  }

  /** The app stopped: cover it until the renderer drew the return. */
  fun coverNow() {
    main.post {
      val host = activity ?: return@post
      if (cover != null) return@post
      val view = View(host).apply {
        background = windowBackground(host)
        isClickable = true
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      }
      (host.window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      cover = view
      Log.i(TAG, "covered")
    }
  }

  /** The app is in front again: the renderer uncovers it; a page that never does is waited for. */
  fun returned() {
    main.post {
      main.removeCallbacks(revealLate)
      if (cover != null) main.postDelayed(revealLate, REVEAL_WAIT_MS)
    }
  }

  /** The renderer drew the return: the cover goes once that frame is on screen. */
  fun uncover() {
    main.post {
      val view = webView
      if (cover == null || view == null) return@post remove()
      view.postVisualStateCallback(
        (++drawn).toLong(),
        object : WebView.VisualStateCallback() {
          override fun onComplete(requestId: Long) = remove()
        },
      )
    }
  }

  private fun remove() {
    main.removeCallbacks(revealLate)
    val view = cover ?: return
    cover = null
    (view.parent as? ViewGroup)?.removeView(view)
    Log.i(TAG, "uncovered")
  }

  private fun windowBackground(context: Context) = TypedValue().let { value ->
    context.theme.resolveAttribute(android.R.attr.windowBackground, value, true)
    if (value.type >= TypedValue.TYPE_FIRST_COLOR_INT && value.type <= TypedValue.TYPE_LAST_COLOR_INT) {
      android.graphics.drawable.ColorDrawable(value.data)
    } else {
      ContextCompat.getDrawable(context, value.resourceId)
    }
  }
}
