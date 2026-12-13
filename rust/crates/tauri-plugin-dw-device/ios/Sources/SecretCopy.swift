import Tauri
import UIKit

struct CopySecretArgs: Decodable {
  let text: String
  /// Seconds until iOS takes it off the clipboard by itself; 60 when absent.
  var expiresInSecs: Double?
}

extension DevicePlugin {
  /// A secret copy (a key, an extended key, anything behind a reveal): on this device only (never
  /// to Universal Clipboard on the user's other Apple devices) and gone after `expiresInSecs`,
  /// whatever the app is doing then. The web clipboard API can do neither.
  @objc public func copySecret(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(CopySecretArgs.self)
    let secs = max(5, min(args.expiresInSecs ?? 60, 600))
    DispatchQueue.main.async {
      UIPasteboard.general.setItems(
        [["public.utf8-plain-text": args.text]],
        options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(secs)])
      invoke.resolve(["expiresInSecs": secs])
    }
  }
}
