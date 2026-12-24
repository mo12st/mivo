// The player's failure card: what it says, and why it says that.
//
// Two jobs, both here so the app and the proof page cannot drift apart:
//   - the sentence, chosen from what the app actually recorded about the
//     failure. The card may say less than the log, never more: a cause the app
//     cannot tell apart keeps the generic line.
//   - the markup, one template, so a frame of the card is a frame of the code
//     that ships.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MivoFailCard = api;
})(typeof self !== "undefined" ? self : this, function () {
  // The card owns the three glyphs it draws, so it renders anywhere without
  // needing the app's icon table.
  const ICONS = {
    alert: "M12 4l10 17H2zM12 10v5M12 18h.01",
    refresh: "M20 12a8 8 0 1 1-2.3-5.6M20 3v5h-5",
    layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  };
  const svg = (name) =>
    `<svg class="i" data-ic="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

  // Every key the card can show. A key outside this list would render the key
  // itself on screen, so the list is also the guard.
  const KEYS = [
    "failReasonNoSource",
    "failReasonStream",
    "failReasonProxy",
    "failReasonOffline",
    "failReasonLinkDead",
    "failReasonCodec",
    "failReasonStalled",
    "failReasonNetwork",
    "failReasonWrongWork",
    "failReasonBlocked",
    "failReasonNothingFound",
  ];

  // Which sentence, from the failure attribution the app already writes to
  // diag. Deliberately narrow: manifest, html-response, invalid-response,
  // http-5xx, range-unsupported and unknown all mean "this server did not give
  // us a playable stream", which is what the generic line already says, so
  // they stay generic rather than being dressed up as a diagnosis.
  function reasonKeyFor(diag) {
    const origin = String((diag && diag.origin) || "");
    const code = String((diag && diag.code) || "");
    // Ours, not the CDN's: the proxy failed, and a retry goes back through it.
    if (origin === "proxy") return "failReasonProxy";
    if (code === "offline") return "failReasonOffline";
    if (code === "wrong-work") return "failReasonWrongWork";
    if (code === "expired-url"
      || /^http-(401|403|404|410)$/.test(code)
      || /^cdn-4\d\d$/.test(code)) return "failReasonLinkDead";
    if (code === "unsupported-format" || code === "unsupported-codec"
      || code === "unsupported-container" || code === "decode") return "failReasonCodec";
    if (code === "stall-timeout" || code === "no-frames") return "failReasonStalled";
    if (code === "network") return "failReasonNetwork";
    return "failReasonStream";
  }

  // The end of the hunt, in the same three states the lane uses: every
  // source refusing with a wall is not the same failure as every source
  // answering with nothing, and neither is the same as a source that is
  // dead. A wall says the sites refused and that it will be tried again;
  // an empty result says nothing was found; anything else stays generic.
  function huntReasonKey(states) {
    const n = (k) => Number((states && states[k]) || 0);
    if (n("media") > 0) return null;
    if (n("wall") > 0 && n("wall") >= n("empty") + n("dead")) return "failReasonBlocked";
    if (n("empty") > 0 && n("wall") === 0) return "failReasonNothingFound";
    return null;
  }

  function boxHtml(opts) {
    const t = opts.t;
    const esc = opts.esc || ((s) => String(s == null ? "" : s));
    const key = KEYS.includes(opts.reasonKey) ? opts.reasonKey : "failReasonStream";
    // The settings test stream has nowhere to fail over to: it offers the
    // settings that produced it instead of a retry that cannot work.
    if (opts.testStream) {
      return `<span class="pl-fail-ic">${svg("alert")}</span>
    <p>${esc(t("streamFail"))}</p>
    <small class="pl-fail-reason">${esc(t("failReasonStream"))}</small>
    <div class="pl-fail-acts">
      <button class="btn p" data-a="psettings">${esc(t("settings"))}</button>
      <button class="btn s" data-a="pclose">${esc(t("back"))}</button>
    </div>`;
    }
    return `<span class="pl-fail-ic">${svg("alert")}</span>
    <p>${esc(t("allSourcesFailed"))}</p>
    <small class="pl-fail-reason">${esc(t(key))}</small>
    <div class="pl-fail-acts">
      <button class="btn p" data-a="pretry">${svg("refresh")}${esc(t("retry"))}</button>
      <button class="btn s" data-a="psources">${svg("layers")}${esc(t("sources"))}</button>
      <button class="btn s" data-a="pclose">${esc(t("back"))}</button>
    </div>`;
  }

  return { KEYS, reasonKeyFor, huntReasonKey, boxHtml, ICONS };
});
