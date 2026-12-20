// v1.8.90: first paint in the saved theme, not a black flash.
// Only the shell colours are read here (cheap, synchronous, in
// <head> before the critical CSS paints); main.js applies the
// full theme at boot. A light theme must not open on the dark
// boot screen. External file because CSP is script-src 'self'.
"use strict";
try {
  var __mivoSettings = JSON.parse(
    localStorage.getItem("mivo-settings") || "{}");
  var __mivoLight = { paper: ["#F4EFE6", "#211D18"] };
  var __mivoBoot = __mivoLight[__mivoSettings.theme];
  if (__mivoBoot) {
    document.documentElement.style.setProperty("--boot-bg", __mivoBoot[0]);
    document.documentElement.style.setProperty("--boot-fg", __mivoBoot[1]);
  }
  // v1.8.135: lite class from first paint, not after main.js
  // boots — full-size hero then shrink read as "nothing changed".
  var __cores = navigator.hardwareConcurrency || 4;
  if (__cores <= 2 || (__cores <= 4 && !__mivoSettings.gpuAccel))
    document.documentElement.classList.add("lite");
} catch (e) { /* dark shell is the safe default */ }
