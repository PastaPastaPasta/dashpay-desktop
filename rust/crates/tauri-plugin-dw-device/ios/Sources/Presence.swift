import CoreLocation
import Tauri
import UIKit
import WebKit

/// Whether the user is in the app (src/lib.rs `Presence`):
/// - "front": back from the background (`willEnterForeground`, before any prompt the return
///   brings up) or from under a system surface (`didBecomeActive`);
/// - "covered": still in the app with a system surface of ours on top (a Face ID prompt, a
///   permission alert, Control Center or Notification Center pulled down), `willResignActive`
///   with no background after it;
/// - "away": the user left (home, another app, the lock screen), `didEnterBackground`.
/// A share sheet, a photo picker or the camera are views of this app: they send nothing.
struct PresenceEvent: Encodable {
  let state: String
}

struct PastedEvent: Encodable {
  let text: String
}

struct BrightArgs: Decodable {
  var on: Bool
}

/// Where the renderer wants the system Paste button, in the web view's points (CSS pixels), or no
/// `x` to remove it.
struct PasteButtonArgs: Decodable {
  var x: Double?
  var y: Double?
  var width: Double?
  var height: Double?
  /// `#rrggbb` or `#rrggbbaa`.
  var background: String?
  var foreground: String?
  /// "label", "icon" or "iconAndLabel" (default).
  var mode: String?
  /// Clear the pasteboard after a paste, unless something else was copied since (a recovery phrase).
  var clear: Bool?
  /// The renderer button's corner radius in points; a capsule from half the height.
  var radius: Double?
}

extension DevicePlugin {
  /// Called from `load`: the presence events, and the screen brightness kept only while in front.
  func followPresence() {
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(presenceCovered), name: UIApplication.willResignActiveNotification,
      object: nil)
    center.addObserver(
      self, selector: #selector(presenceAway), name: UIApplication.didEnterBackgroundNotification,
      object: nil)
    center.addObserver(
      self, selector: #selector(presenceFront), name: UIApplication.willEnterForegroundNotification,
      object: nil)
    center.addObserver(
      self, selector: #selector(presenceFront), name: UIApplication.didBecomeActiveNotification,
      object: nil)
  }

  func sendPresence(_ next: String) { send(next) }

  private func send(_ next: String) {
    #if DEBUG
      // Test seam: `DW_DEBUG_FRONT_DELAY_MS` holds `front` back as a shell still locking would.
      if next == "front", heldFront != nil { return }
      if next != "front" {
        heldFront?.cancel()
        heldFront = nil
      } else if presence != next,
        let ms = ProcessInfo.processInfo.environment["DW_DEBUG_FRONT_DELAY_MS"].flatMap(Int.init), ms > 0
      {
        let held = DispatchWorkItem { [weak self] in
          self?.heldFront = nil
          self?.deliver("front")
        }
        heldFront = held
        NSLog("dw-presence: front held %d ms (DW_DEBUG_FRONT_DELAY_MS)", ms)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms), execute: held)
        return
      }
    #endif
    deliver(next)
  }

  private func deliver(_ next: String) {
    guard presence != next else { return }
    // The return's `front` goes to the shell now: from here this cover may lift.
    if next == "front" { frontGeneration = coverGeneration }
    presence = next
    NSLog("dw-presence: %@", next)
    try? trigger("presence", data: PresenceEvent(state: next))
  }

  @objc func presenceCovered() {
    guard presence == "front" else { return }
    send("covered")
  }

  @objc func presenceAway() {
    away = true
    restoreBrightness()
    // The renderer places it again for its button on return; nothing pastes while away.
    pasteControl?.removeFromSuperview()
    pasteControl = nil
    send("away")
  }

  /// The time away ends as the app comes back (`willEnterForeground`): a lock screen's biometric
  /// prompt may keep it from becoming active for a while after that, and the user's unlock there
  /// must not be followed by a lock for the time away.
  @objc func presenceFront() {
    // Still in the in-app browser (the second of willEnterForeground and didBecomeActive, or a
    // system surface over it): not back in the app.
    if browser != nil && presence == "browsing" {
      liftCoverUnderBrowser()
      return
    }
    away = false
    if brightWanted && savedBrightness == nil { applyBrightness() }
    send("front")
    // Back to the in-app browser: the shell decided the return on `front`, the browser goes on.
    browse()
    liftCoverUnderBrowser()
  }

  // MARK: Screen brightness

  /// Full brightness and no auto-lock of the phone while `on` (a gift card's code at a till). The
  /// user's brightness comes back with `off`, and whenever the app leaves the front; it is set again
  /// on return while still on.
  @objc public func setScreenBright(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(BrightArgs.self)
    DispatchQueue.main.async {
      self.brightWanted = args.on
      if args.on && !self.away {
        self.applyBrightness()
      } else if !args.on {
        self.restoreBrightness()
      }
      invoke.resolve()
    }
  }

  private var screen: UIScreen {
    hostWebView?.window?.screen ?? UIScreen.main
  }

  func applyBrightness() {
    if savedBrightness == nil { savedBrightness = screen.brightness }
    screen.brightness = 1
    UIApplication.shared.isIdleTimerDisabled = true
    NSLog("dw-bright: on (was %.2f)", Double(savedBrightness ?? -1))
  }

  func restoreBrightness() {
    if let saved = savedBrightness {
      screen.brightness = saved
      savedBrightness = nil
      NSLog("dw-bright: restored %.2f", Double(saved))
    }
    UIApplication.shared.isIdleTimerDisabled = false
  }

  // MARK: Settings

  /// The app's page in the Settings app (a camera or location permission to turn back on).
  @objc public func openAppSettings(_ invoke: Invoke) {
    DispatchQueue.main.async {
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        invoke.resolve(["opened": false])
        return
      }
      UIApplication.shared.open(url) { opened in invoke.resolve(["opened": opened]) }
    }
  }

  // MARK: Paste

  /// Whether the pasteboard holds text, without reading it: no prompt, no banner.
  @objc public func pasteHint(_ invoke: Invoke) {
    DispatchQueue.main.async {
      invoke.resolve(["hasText": UIPasteboard.general.hasStrings])
    }
  }

  /// The pasteboard's text. iOS 16 and later ask the user first ("Allow Paste") unless the app's
  /// "Paste from Other Apps" setting allows it, and answer nothing when refused; iOS 15 reads it
  /// and shows the "pasted from" banner.
  @objc public func pasteText(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let board = UIPasteboard.general
      guard board.hasStrings, let text = board.string else {
        invoke.resolve([:])
        return
      }
      invoke.resolve(["text": text])
    }
  }

  /// iOS 16 and later: the system's own Paste button (`UIPasteControl`) over the renderer's, at
  /// `x`/`y`/`width`/`height` in the web view. One tap pastes, with no prompt: the text arrives as
  /// a `pasted` event. No `x`: removes it. Answers whether it is shown.
  @objc public func pasteButton(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PasteButtonArgs.self)
    DispatchQueue.main.async {
      guard #available(iOS 16.0, *), let x = args.x, let y = args.y, let width = args.width,
        let height = args.height, width > 0, height > 0, let host = self.hostWebView
      else {
        self.pasteControl?.removeFromSuperview()
        self.pasteControl = nil
        self.pasteLook = nil
        invoke.resolve(["shown": false])
        return
      }
      let target = self.pasteTarget ?? PasteTarget()
      target.clearAfter = args.clear == true
      target.pasted = { [weak self] text in
        try? self?.trigger("pasted", data: PastedEvent(text: text))
      }
      if target.superview !== host {
        target.isHidden = true
        host.addSubview(target)
      }
      self.pasteTarget = target
      // One control, moved as the renderer's button moves: the system draws a new control a frame
      // or more after it appears, and one replaced before that is never drawn and never pastes.
      var mode = args.mode
      #if DEBUG
        // Experiment switch: the same place in another display mode.
        if let forced = ProcessInfo.processInfo.environment["DW_DEBUG_PASTE_MODE"] { mode = forced }
      #endif
      // The renderer button's shape: its radius, or a capsule from half the height.
      let fixedRadius = args.radius.flatMap { $0 < height / 2 ? $0 : nil }
      let look = [
        mode ?? "", args.background ?? "", args.foreground ?? "", fixedRadius.map { String($0) } ?? "capsule",
        String(host.traitCollection.userInterfaceStyle.rawValue),
      ].joined(separator: "|")
      #if DEBUG
        NSLog("dw-device: paste look %@", look)
      #endif
      let control: UIView
      if let kept = self.pasteControl, kept.superview === host, self.pasteLook == look {
        control = kept
      } else {
        self.pasteControl?.removeFromSuperview()
        var conf = UIPasteControl.Configuration()
        if let radius = fixedRadius {
          conf.cornerStyle = .fixed
          conf.cornerRadius = radius
        } else {
          conf.cornerStyle = .capsule
        }
        switch mode {
        case "label": conf.displayMode = .labelOnly
        case "icon": conf.displayMode = .iconOnly
        default: conf.displayMode = .iconAndLabel
        }
        // A see-through colour (a 10 % tint) is laid over the page's background first.
        let page = UIColor.systemBackground.resolvedColor(with: host.traitCollection)
        if let c = args.background.flatMap(Self.color) { conf.baseBackgroundColor = Self.opaque(c, over: page) }
        if let c = args.foreground.flatMap(Self.color) { conf.baseForegroundColor = Self.opaque(c, over: page) }
        let made = UIPasteControl(configuration: conf)
        made.target = target
        host.addSubview(made)
        self.pasteControl = made
        self.pasteLook = look
        control = made
      }
      let frame = CGRect(x: x, y: y, width: width, height: height)
      if control.frame != frame { control.frame = frame }
      invoke.resolve(["shown": true])
    }
  }

  /// `color` laid over `under` when it is not fully opaque.
  static func opaque(_ color: UIColor, over under: UIColor) -> UIColor {
    var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    var (r0, g0, b0, a0): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    guard color.getRed(&r, green: &g, blue: &b, alpha: &a), a < 1,
      under.getRed(&r0, green: &g0, blue: &b0, alpha: &a0)
    else { return color }
    return UIColor(
      red: r * a + r0 * (1 - a), green: g * a + g0 * (1 - a), blue: b * a + b0 * (1 - a), alpha: 1)
  }

  static func color(_ hex: String) -> UIColor? {
    var s = hex.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("#") { s.removeFirst() }
    guard s.count == 6 || s.count == 8, let v = UInt64(s, radix: 16) else { return nil }
    let rgba = s.count == 6 ? (v << 8) | 0xff : v
    return UIColor(
      red: CGFloat((rgba >> 24) & 0xff) / 255, green: CGFloat((rgba >> 16) & 0xff) / 255,
      blue: CGFloat((rgba >> 8) & 0xff) / 255, alpha: CGFloat(rgba & 0xff) / 255)
  }

  // MARK: Location

  /// Where the device is, once, at about a hundred metres: "found" with `lat`/`lon`, "denied" (the
  /// user or a restriction said no; asked once, then Settings), or "unavailable" (no fix within
  /// 20 s of permission, location services off).
  @objc public func locate(_ invoke: Invoke) {
    DispatchQueue.main.async {
      // One fix at a time: an earlier call still waiting answers "unavailable" now.
      self.locating?.cancel()
      var once: LocateOnce?
      once = LocateOnce { [weak self] reply in
        invoke.resolve(reply)
        if let self, self.locating === once { self.locating = nil }
      }
      self.locating = once
      once?.start()
    }
  }
}

/// What a `UIPasteControl` pastes into: hidden, it takes plain text and hands it on.
final class PasteTarget: UIView {
  var pasted: (String) -> Void = { _ in }
  /// After a paste, the pasteboard is emptied if nothing was copied since.
  var clearAfter = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    pasteConfiguration = UIPasteConfiguration(forAccepting: NSString.self)
  }

  required init?(coder: NSCoder) { nil }

  override func canPaste(_ itemProviders: [NSItemProvider]) -> Bool {
    itemProviders.contains { $0.canLoadObject(ofClass: NSString.self) }
  }

  override func paste(itemProviders: [NSItemProvider]) {
    guard let provider = itemProviders.first(where: { $0.canLoadObject(ofClass: NSString.self) })
    else { return }
    let clear = clearAfter
    let copied = UIPasteboard.general.changeCount
    _ = provider.loadObject(ofClass: NSString.self) { [weak self] value, _ in
      guard let text = value as? String else { return }
      DispatchQueue.main.async {
        self?.pasted(text)
        // Changing it needs no read: no prompt. The web view's own clear needs a tap in the page.
        if clear && UIPasteboard.general.changeCount == copied
          && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
          UIPasteboard.general.items = []
          NSLog("dw-device: pasteboard cleared after a paste")
        }
      }
    }
  }
}

/// One location fix behind the when-in-use permission (NSLocationWhenInUseUsageDescription).
final class LocateOnce: NSObject, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private var reply: (([String: Any]) -> Void)?
  private var asked = false
  private var requested = false
  private var prompting = false

  init(reply: @escaping ([String: Any]) -> Void) {
    self.reply = reply
    super.init()
  }

  func start() {
    manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    // Location services off for the whole phone: the app's own setting cannot help. Asked off the
    // main thread, which the check may hold up.
    DispatchQueue.global(qos: .userInitiated).async {
      let on = CLLocationManager.locationServicesEnabled()
      DispatchQueue.main.async {
        guard on else { return self.finish(["kind": "unavailable"]) }
        // The delegate hears the current authorization at once (iOS 14+), which starts the fix.
        self.manager.delegate = self
      }
    }
  }

  func cancel() {
    finish(["kind": "unavailable"])
  }

  private func endPrompt() {
    if prompting {
      prompting = false
      OwnPrompts.end()
    }
  }

  private func finish(_ value: [String: Any]) {
    endPrompt()
    guard let reply else { return }
    self.reply = nil
    manager.delegate = nil
    NSLog("dw-locate: %@", (value["kind"] as? String) ?? "?")
    reply(value)
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    if manager.authorizationStatus != .notDetermined { endPrompt() }
    switch manager.authorizationStatus {
    case .notDetermined:
      guard !asked else { return }
      asked = true
      // Its alert is the app's own: no switcher cover while it is up.
      OwnPrompts.begin()
      prompting = true
      manager.requestWhenInUseAuthorization()
    case .denied, .restricted:
      finish(["kind": "denied"])
    default:
      guard !requested else { return }
      requested = true
      manager.requestLocation()
      DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
        self?.finish(["kind": "unavailable"])
      }
    }
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let at = locations.last else { return }
    finish(["kind": "found", "lat": at.coordinate.latitude, "lon": at.coordinate.longitude])
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    // `locationUnknown` is a transient miss: a later update or the timeout answers.
    if let e = error as? CLError, e.code == .locationUnknown { return }
    if let e = error as? CLError, e.code == .denied {
      finish(["kind": "denied"])
    } else {
      finish(["kind": "unavailable"])
    }
  }
}
