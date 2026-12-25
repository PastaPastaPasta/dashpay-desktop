import type { Tree } from "../core";

/** What a phone says outside the app's own screens. scripts/i18n.mjs writes these into the native files: the iOS
 * project's InfoPlist.strings and public/webview-floor.js. */
export const native = {
  /** iOS shows each under its own question ("DashPay would like to access the camera"). */
  permissions: {
    camera: "DashPay scans QR codes to pay, add contacts and sign in to apps.",
    faceId: "DashPay uses Face ID to unlock your wallet.",
    location: "To show stores near you.",
  },
  /** The only line, and on Android the only button, on a phone whose web view cannot run the app. "Android System
   * WebView" is the name of a system app: keep it. */
  webViewTooOld: {
    android: "Update Android System WebView",
    ios: "Update iOS",
    update: "Update",
  },
} as const satisfies Tree;
