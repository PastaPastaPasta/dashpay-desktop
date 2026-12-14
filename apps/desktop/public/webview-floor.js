/*
 * The web view floor (#2309). Runs before the app's bundle, in ES5 only, so it runs where the
 * bundle cannot: a phone's web view too old for the bundle gets one line (and on Android one
 * button) instead of a blank or half-working app. On a desktop, or on a web view that has what the
 * bundle needs, it does nothing.
 *
 * What the bundle needs (it is built for ES2022 and Safari 16, apps/desktop/vite.config.ts):
 * - its syntax: class fields, private fields and methods, logical assignment (`??=`, Chromium 85,
 *   the "Unexpected token '='" on WebView 83), optional chaining, optional catch binding. The CSP
 *   allows no eval, so webview-floor-syntax.js, loaded just before this, is written in that syntax
 *   and sets `__dwSyntax` only where it parses;
 * - `Array.prototype.toSorted` (Chromium 110, Safari 16): Home calls it, and WebView 109 shows
 *   "Something went wrong on this screen" there;
 * - CSS `color-mix()` (Chromium 111, Safari 16.2) in its colours.
 * Together: Chromium (Android System WebView) 111.
 *
 * A separate file, not an inline script: the CSP allows scripts and styles from 'self' only, so
 * the styles are set through the DOM, never as markup. The button opens the Play Store page through
 * dw-app's `open_project_link`, as the app refuses every navigation away from itself; the Play Store
 * app takes the link where it is installed. Light or dark follows prefers-color-scheme, which an
 * old Android web view answers light; the system bars' icons are set to match the page.
 * The text is English only: the app's catalogs are in the bundle.
 */
(function () {
  "use strict";
  var ua = navigator.userAgent || "";
  var android = /Android/.test(ua);
  var ios = /iPhone|iPad|iPod/.test(ua);
  if (!android && !ios) return;
  if (runs()) return;
  window.__dwOldWebView = true;
  if (document.body) show();
  else document.addEventListener("DOMContentLoaded", show);

  function runs() {
    if (window.__dwSyntax !== true) return false;
    if (typeof Array.prototype.toSorted !== "function") return false;
    var css = window.CSS;
    return !!(css && css.supports && css.supports("color", "color-mix(in srgb, red, blue)"));
  }

  function show() {
    var dark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var page = document.createElement("div");
    page.setAttribute("data-testid", "webview-floor");
    page.setAttribute("role", "alert");
    set(page, {
      position: "fixed",
      top: "0",
      right: "0",
      bottom: "0",
      left: "0",
      zIndex: "2147483647",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      padding: "24px",
      boxSizing: "border-box",
      background: dark ? "#0D0D0F" : "#F7F7F7",
      color: dark ? "#F2F2F7" : "#191C1F",
      fontFamily: "Roboto, -apple-system, 'Segoe UI', sans-serif",
      textAlign: "center"
    });
    var line = document.createElement("p");
    line.appendChild(document.createTextNode(android ? "Update Android System WebView" : "Update iOS"));
    set(line, { margin: "0", fontSize: "22px", lineHeight: "1.3", fontWeight: "500", maxWidth: "100%", wordWrap: "break-word" });
    page.appendChild(line);
    if (android) {
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-testid", "webview-floor-update");
      button.appendChild(document.createTextNode("Update"));
      set(button, {
        marginTop: "24px",
        minHeight: "48px",
        padding: "12px 32px",
        border: "0",
        borderRadius: "24px",
        background: dark ? "#136AD3" : "#0665CD",
        color: "#FFFFFF",
        fontFamily: "inherit",
        fontSize: "17px",
        fontWeight: "600"
      });
      button.onclick = update;
      page.appendChild(button);
    }
    document.body.appendChild(page);
    // The system bars' icons to match the page: a web view this old may answer light to
    // prefers-color-scheme while the phone, and so its bars, are dark.
    call("device_set_status_bar", { style: dark ? "light" : "dark" });
    // The first frame worth showing, once it is on screen (two frames, as the app's own marks,
    // src/app/startup.ts): iOS lifts its launch cover then, not after its 8 s limit.
    afterTwoFrames(function () {
      call("startup_mark", { mark: "ready" });
    });
  }

  function afterTwoFrames(then) {
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(then);
      });
    } else {
      window.setTimeout(then, 32);
    }
  }

  function update() {
    call("open_project_link", { link: "webViewUpdate" });
  }

  function call(command, args) {
    var tauri = window.__TAURI_INTERNALS__;
    if (!tauri || !tauri.invoke) return;
    var done = tauri.invoke(command, args);
    if (done && done.then) done.then(null, function () {});
  }

  function set(element, styles) {
    for (var name in styles) element.style[name] = styles[name];
  }
})();
