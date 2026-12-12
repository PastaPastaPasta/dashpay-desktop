import Tauri
import UIKit
import WebKit

/// One reading of the two clocks dw-app's `shell::away` uses: the boot clock (Darwin
/// `CLOCK_MONOTONIC`, which counts sleep and cannot be set) and the wall clock.
struct AwayClock {
  static let wallBackToleranceMs: Double = 5_000
  let bootMs: UInt64?
  let wallMs: Double

  static func now() -> AwayClock {
    let ns = clock_gettime_nsec_np(CLOCK_MONOTONIC)
    return AwayClock(
      bootMs: ns == 0 ? nil : ns / 1_000_000, wallMs: Date().timeIntervalSince1970 * 1000)
  }
}

/// The app's own system prompts in flight (a biometric prompt, the location permission alert):
/// iOS resigns the app for them, but the user has not left it, so no switcher cover goes up.
/// Any thread: the counts are behind a lock, so a prompt never waits on the main thread.
enum OwnPrompts {
  private static let lock = NSLock()
  private static var open = 0
  private static var begun = 0

  static func begin() {
    lock.lock()
    open += 1
    begun += 1
    lock.unlock()
  }

  static func end() {
    lock.lock()
    open = max(0, open - 1)
    lock.unlock()
  }

  /// Prompts open now.
  static var count: Int {
    lock.lock()
    defer { lock.unlock() }
    return open
  }

  /// Prompts begun since the app started: a change tells that one opened in between.
  static var started: Int {
    lock.lock()
    defer { lock.unlock() }
    return begun
  }
}

extension DevicePlugin {
  /// The app switcher keeps a snapshot of the window as the app leaves, and shows the live window
  /// while it is open: both must show the launch screen (the Dash mark on the app's background,
  /// light and dark), never a balance, an address, a code or a PIN. The cover goes up as the app
  /// resigns, unless one of its own prompts is the cause, and always as it enters the background.
  /// It comes off when the app is active again; after a time away past Auto-Lock it waits for the
  /// lock screen to be drawn first, so no frame of the wallet shows. The user's own screenshots in
  /// the app are untouched: the cover is up only while the app is not active.
  func followSnapshots() {
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(snapshotResigning),
      name: UIApplication.willResignActiveNotification, object: nil)
    center.addObserver(
      self, selector: #selector(snapshotBackground),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(
      self, selector: #selector(snapshotReturning),
      name: UIApplication.willEnterForegroundNotification, object: nil)
    center.addObserver(
      self, selector: #selector(snapshotActive),
      name: UIApplication.didBecomeActiveNotification, object: nil)
  }

  /// On an iPad beside another app, resigning only means the other app has focus: the app stays
  /// on screen and is not covered (the switcher's snapshot still comes at the background).
  @objc func snapshotResigning() {
    guard OwnPrompts.count == 0 else { return }
    if let window = hostWebView?.window, window.bounds.size != window.screen.bounds.size {
      return
    }
    showSnapshotCover()
  }

  @objc func snapshotBackground() {
    backgroundSince = AwayClock.now()
    // Nothing typed stays on show in the keyboard's own window, which the cover does not reach.
    hostWebView?.window?.endEditing(true)
    showSnapshotCover()
  }

  /// The time away ends here, as the shell's does (`presence` front): the lock it does now is drawn
  /// before the app becomes active, or the lock screen's biometric prompt comes first and unlocks.
  @objc func snapshotReturning() {
    let left = backgroundSince
    backgroundSince = nil
    returning = left.map { Self.lockDue(left: $0, now: AwayClock.now()) } ?? false
    lockSeen = false
    promptsAtReturn = OwnPrompts.started
    guard returning else { return }
    watchForLockScreen(generation: coverGeneration)
  }

  @objc func snapshotActive() {
    let lockExpected = returning
    returning = false
    guard snapshotCover != nil else { return }
    let generation = coverGeneration
    // The lock screen was drawn, or its biometric prompt opened (it opens only there): lift now.
    if !lockExpected || lockSeen || OwnPrompts.started != promptsAtReturn {
      hideSnapshotCover(generation: generation)
    } else {
      waitForLockScreen(generation: generation, deadline: DispatchTime.now() + 2.5)
    }
  }

  /// Between the return and becoming active: notes when the lock screen is in the page.
  private func watchForLockScreen(generation: Int) {
    guard returning, generation == coverGeneration, let webview = hostWebView else { return }
    webview.evaluateJavaScript(Self.lockScreenShown) { [weak self] value, _ in
      guard let self else { return }
      if (value as? Bool) == true {
        self.lockSeen = true
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
          self.watchForLockScreen(generation: generation)
        }
      }
    }
  }

  private static let lockScreenShown = "!!document.querySelector('[data-testid=\"lock-screen\"]')"


  private func showSnapshotCover() {
    coverGeneration += 1
    guard snapshotCover == nil, let window = hostWebView?.window else { return }
    let cover =
      UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view
      ?? UIView()
    if cover.backgroundColor == nil {
      cover.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
    }
    cover.frame = window.bounds
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(cover)
    snapshotCover = cover
  }

  private func hideSnapshotCover(generation: Int) {
    guard generation == coverGeneration, let cover = snapshotCover else { return }
    snapshotCover = nil
    UIView.animate(
      withDuration: 0.12, delay: 0, options: .curveEaseOut, animations: { cover.alpha = 0 },
      completion: { _ in cover.removeFromSuperview() })
  }

  /// Polls the page until the lock screen is in the DOM (the shell locks the vault as the app comes
  /// back; the renderer draws the lock screen a moment later), then lifts the cover one frame on.
  private func waitForLockScreen(generation: Int, deadline: DispatchTime) {
    guard generation == coverGeneration, let webview = hostWebView else { return }
    webview.evaluateJavaScript(Self.lockScreenShown) { [weak self] value, _ in
      guard let self else { return }
      if (value as? Bool) == true || DispatchTime.now() >= deadline {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
          self.hideSnapshotCover(generation: generation)
        }
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
          self.waitForLockScreen(generation: generation, deadline: deadline)
        }
      }
    }
  }

  /// Whether the shell locks on this return, by its own rules (dw-app `shell::away::locks`):
  /// time away on the boot clock reaches the Auto-Lock the user set (`<data root>/settings.json`
  /// `autoLockSecs`, read as dw-app's `settings::read` reads it: a value outside 1...86400, or not
  /// a number, is the phone's default 60; `null` is never), the boot clock ran back or could not
  /// be read, or the wall clock went back more than 5 s. The wall clock alone never decides.
  static func lockDue(left: AwayClock, now: AwayClock) -> Bool {
    guard let limit = autoLockSecs() else { return false }
    if now.wallMs + AwayClock.wallBackToleranceMs < left.wallMs { return true }
    guard let then = left.bootMs, let at = now.bootMs, at >= then else { return true }
    return Double(at - then) >= limit * 1000
  }

  private static func autoLockSecs() -> Double? {
    guard
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
        .first,
      let bundle = Bundle.main.bundleIdentifier
    else { return 60 }
    let file = support.appendingPathComponent(bundle).appendingPathComponent("settings.json")
    guard let data = try? Data(contentsOf: file),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return 60 }
    guard let value = json["autoLockSecs"] else { return 60 }
    if value is NSNull { return nil }
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
      (1...86400).contains(number.doubleValue)
    else { return 60 }
    return number.doubleValue
  }

  /// Third-party keyboards never see what is typed in the app (a recovery phrase, a passphrase,
  /// an address): `application(_:shouldAllowExtensionPointIdentifier:)` refuses the keyboard
  /// extension point on tao's app delegate. Added here, as the plugin is made, before
  /// UIApplicationMain makes the delegate; nothing in the generated Xcode project changes, so
  /// `tauri ios init` cannot drop it.
  func refuseKeyboardExtensions() {
    guard let appDelegate: AnyClass = NSClassFromString("AppDelegate") else {
      Self.keyboardRefusalBroken("tao's AppDelegate class is gone")
      return
    }
    let refuse: @convention(block) (AnyObject, UIApplication, UIApplication.ExtensionPointIdentifier)
      -> Bool = { _, _, point in point != .keyboard }
    let added = class_addMethod(
      appDelegate,
      #selector(UIApplicationDelegate.application(_:shouldAllowExtensionPointIdentifier:)),
      imp_implementationWithBlock(refuse), "B@:@@")
    if added {
      NSLog("dw-device: keyboard extensions refused: yes")
    } else {
      Self.keyboardRefusalBroken("tao's AppDelegate already answers shouldAllowExtensionPointIdentifier")
    }
  }

  /// Once the app is running: the delegate UIKit asks is the class the refusal was added to.
  func checkKeyboardRefusal() {
    let ask = #selector(UIApplicationDelegate.application(_:shouldAllowExtensionPointIdentifier:))
    guard let delegate = UIApplication.shared.delegate else {
      return Self.keyboardRefusalBroken("no app delegate")
    }
    guard delegate.responds(to: ask),
      delegate.application?(UIApplication.shared, shouldAllowExtensionPointIdentifier: .keyboard)
        == false
    else {
      return Self.keyboardRefusalBroken("the app delegate \(type(of: delegate)) allows keyboards")
    }
    NSLog("dw-device: keyboard extensions refused by %@", "\(type(of: delegate))")
  }

  /// Third-party keyboards would be allowed: a debug build stops here; a release build says so
  /// in the log on every start (docs/design/MOBILE-UNLOCK.md, "After a tao or Tauri upgrade").
  static func keyboardRefusalBroken(_ why: String) {
    NSLog("dw-device: KEYBOARD EXTENSIONS NOT REFUSED: %@", why)
    assertionFailure("keyboard extensions not refused: \(why)")
  }
}
