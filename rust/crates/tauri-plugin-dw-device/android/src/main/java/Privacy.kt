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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner

/**
 * What the phone shows of the wallet while the user is not in it.
 * - The app switcher: Android 13+ takes no screenshot of the app for it. Below 13 the window is
 *   FLAG_SECURE while paused, which the switcher's snapshot honours, and goes back to what the
 *   screen asked for ([secureScreen]) on resume.
 * - The return: once the app stopped (the user left, or a full-screen screen of ours went over
 *   it), a cover in the window's colour lies over the web view until the renderer says it drew
 *   the return ([uncover]): the lock screen when Auto-Lock locked, else the app. So the frame from
 *   before leaving never shows again. A live page that has heard the shell's `front`, is not
 *   deciding the return (its root's `data-dw-return`) and still has not said so after
 *   [REVEAL_WAIT_MS] is uncovered with a log line; one that has not heard `front` after
 *   [AWAY_WAIT_MS] too. A page that does not answer, or is still deciding, stays covered, but
 *   never past [STUCK_MS].
 */
object Privacy {
  private const val TAG = "dw-privacy"
  private const val REVEAL_WAIT_MS = 8_000L

  /** A page that never hears the shell's `front` is uncovered after this. */
  private const val AWAY_WAIT_MS = 32_000L

  /** The longest a cover outlasts a return, whatever the page says. */
  private const val STUCK_MS = 64_000L

  private val main = Handler(Looper.getMainLooper())
  private var activity: Activity? = null
  private var webView: WebView? = null
  private var cover: View? = null

  /** Bumped by every stop: a frame callback for an earlier return does not uncover a later one. */
  private var epoch = 0L

  /** Checks of a page that has not yet heard the shell's `front` since the cover went up, and of any page. */
  private var awayChecks = 0
  private var checks = 0

  /** A secret screen asked for FLAG_SECURE (the phrase, the keys). */
  @Volatile
  private var secureScreen = false

  private val revealLate = object : Runnable {
    override fun run() {
      val view = webView ?: return
      if (cover == null) return
      view.evaluateJavascript("document.documentElement.dataset.dwReturn || 'idle'") { answer ->
        if (cover == null) return@evaluateJavascript
        val waiting = when {
          // Nothing decides a return for this long: a stuck page or session gives the app back.
          ++checks * REVEAL_WAIT_MS >= STUCK_MS -> false
          // No answer: the page is not running. Pending: it is deciding the return.
          answer == null || answer == "null" || answer.contains("pending") -> true
          // It has not heard `front` yet: the shell may still be locking.
          answer.contains("away") -> ++awayChecks * REVEAL_WAIT_MS < AWAY_WAIT_MS
          else -> false
        }
        if (waiting) {
          main.postDelayed(this, REVEAL_WAIT_MS)
        } else {
          Log.w(TAG, "the page did not draw its return (it reads $answer); uncovered")
          remove()
        }
      }
    }
  }

  fun attach(activity: Activity, webView: WebView) {
    this.activity = activity
    this.webView = webView
    cover = null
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

  /**
   * The app stopped: cover it until the renderer drew the return. The page is marked as not yet
   * back (its root's `data-dw-return`); the shell's events reach it after this, in order.
   */
  fun coverNow() {
    main.post {
      val host = activity ?: return@post
      epoch++
      awayChecks = 0
      checks = 0
      matchTaskColour(host)
      webView?.evaluateJavascript("document.documentElement.dataset.dwReturn = 'away'", null)
      if (cover != null) return@post
      val view = View(host).apply {
        background = windowBackground(host)
        isClickable = true
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      }
      (host.window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      webView?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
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

  /** The renderer drew the return: the cover goes once that frame is on screen. Not while the app is stopped. */
  fun uncover() {
    main.post {
      val started = (activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) != false
      if (!started) return@post
      val view = webView
      if (cover == null || view == null) return@post remove()
      val mine = epoch
      view.postVisualStateCallback(
        mine,
        object : WebView.VisualStateCallback() {
          override fun onComplete(requestId: Long) {
            if (requestId == epoch) remove()
          }
        },
      )
    }
  }

  /** Below Android 13 the window keeps FLAG_SECURE while paused, whatever a screen asks. */
  fun holdsSecure(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU &&
      (activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == false

  private fun remove() {
    main.removeCallbacks(revealLate)
    val view = cover ?: return
    cover = null
    (view.parent as? ViewGroup)?.removeView(view)
    webView?.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    Log.i(TAG, "uncovered")
  }

  /**
   * Android 13+: the task's colour, which the system draws in place of the app's screenshot as it
   * comes back, follows the theme now; it was read when the activity started, so a dark mode
   * turned on since would flash the light one.
   */
  private fun matchTaskColour(host: Activity) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val colour = (windowBackground(host) as? android.graphics.drawable.ColorDrawable)?.color ?: return
    runCatching {
      host.setTaskDescription(android.app.ActivityManager.TaskDescription.Builder().setBackgroundColor(colour or 0xFF000000.toInt()).build())
    }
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
