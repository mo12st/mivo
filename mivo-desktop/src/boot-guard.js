// Mivo startup guard, extracted from index.html (v1.4.5) so CSP
// script-src needs no 'unsafe-inline'. Loaded before main.js.
"use strict";
// Startup guard: a JS error must show a visible overlay, never a
// dead/blank window. Registered before main.js so even a main.js
// parse/load failure is reported. Also forwards to crash.log.
// Strip URL query strings: a signed stream URL in an error
// message/stack must never land in crash.log.
var stripQueries = function (s) {
  return String(s || "").replace(/(https?:\/\/[^\s"'()]+?)\?[^\s"'()]*/gi, "$1");
};
window.__mivoBootError = function (msg) {
  msg = stripQueries(msg);
  try {
    var box = document.getElementById("boot-error");
    var pre = document.getElementById("boot-error-msg");
    if (box && pre && !window.__mivoBooted) {
      pre.textContent += String(msg) + "\n";
      box.hidden = false;
    }
  } catch (e) { /* overlay is best-effort */ }
  try {
    var text = String(msg || "empty-event");
    var host = (text.match(/https?:\/\/[^\s"')]+/i) || ["-"])[0].replace(/[?#].*$/, "");
    var status = (text.match(/\b(?:HTTP|status)[= :"]+([1-5][0-9]{2})\b/i) || [])[1] || "-";
    window.__TAURI__?.core?.invoke?.("app_log", { level: "error",
      message: "boot-error message=" + JSON.stringify(text.slice(0,240))
        + " provider=- host=" + host + " status=" + status
        + " code=" + (status === "-" ? "-" : "http-" + status)
        + " reason=boot-error work=- ep=- ms=-" });
  } catch (e) { /* logging is best-effort */ }
};
window.addEventListener("error", function (e) {
  // Resource errors (img/script/link) have a target but no message;
  // a failed main.js/styles.css must still surface, other assets not.
  var t = e.target;
  if (t && t !== window && t.tagName) {
    var src = t.src || t.href || "";
    if (/main\.js|styles\.css/.test(src))
      window.__mivoBootError("failed to load " + src);
    return;
  }
  window.__mivoBootError(e.error?.stack
    || ((e.message || "script error") + (e.filename ? " @ " + e.filename + ":" + e.lineno : "")));
}, true);
window.addEventListener("unhandledrejection", function (e) {
  window.__mivoBootError("unhandled rejection: " + (e.reason?.stack || e.reason || "unknown"));
});
// Watchdog: if the UI has not painted real chrome shortly after
// launch, say so on screen (and in crash.log) instead of sitting
// on a blank window forever.
setTimeout(function () {
  if (!window.__mivoMainParsed)
    window.__mivoBootError("main.js did not run within 4s (script load blocked or failed)");
}, 4000);
setTimeout(function () {
  if (!window.__mivoBooted && document.getElementById("boot"))
    window.__mivoBootError("startup did not finish within 20s (content/settings load stuck)");
}, 20000);
// Font stylesheet loads async (media=print); promote it when it
// arrives. Delegated here so index.html needs no inline onload and
// CSP script-src can drop 'unsafe-inline' (v1.4.5).
document.addEventListener("load", function (e) {
  var t = e.target;
  if (t && t.tagName === "LINK" && t.dataset && t.dataset.asyncFont)
    t.media = "all";
}, true);
document.addEventListener("click", function (e) {
  if (e.target && e.target.id === "boot-reload") location.reload();
  // v1.6.1: never trap the user behind the overlay — if the app
  // behind it actually painted, let him in without a reload loop.
  if (e.target && e.target.id === "boot-dismiss") {
    var box = document.getElementById("boot-error");
    if (box) box.hidden = true;
  }
});
