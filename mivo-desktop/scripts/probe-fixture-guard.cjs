// Which stream did the audio gate actually measure?
//
// The gate launches the app with settings.streamUrl pointing at a local
// fixture, clicks a real title, and then reads the audio panel. Clicking a
// title starts a real hunt, so the player can be showing a provider stream
// from the internet instead of the fixture - and on 23 Dec that is exactly
// what happened: the run reported "no [data-a=stream-custom] row; using the
// stream the player already opened", measured a live provider stream, and
// then reported the app as broken because that stream had no renditions.
//
// A case that measured something other than the fixture proves nothing
// about the app. This module is the single place that decides which of the
// two happened, so the probe can label it honestly and a test can pin it.

function sameUrl(a, b) {
  const clean = (u) => String(u || "").trim().replace(/\/+$/, "");
  return clean(a) !== "" && clean(a) === clean(b);
}

function fixtureVerdict(opts = {}) {
  const expected = String(opts.expectedUrl || "").trim();
  const hlsUrl = String(opts.hlsUrl || "").trim();
  const videoSrc = String(opts.videoSrc || "").trim();
  const levels = Number(opts.hlsLevels);
  if (!expected) return { ok: false, measured: "", reason: "no fixture url was set for this case" };
  // The HLS instance names its own manifest: that is the strongest evidence.
  if (hlsUrl) {
    if (sameUrl(hlsUrl, expected)) return { ok: true, measured: hlsUrl, reason: "" };
    return { ok: false, measured: hlsUrl,
      reason: `the player is playing ${hlsUrl}, not the fixture` };
  }
  // A direct-file fixture never goes through hls.js, so the video element
  // itself carries the URL.
  if (sameUrl(videoSrc, expected)) return { ok: true, measured: videoSrc, reason: "" };
  // No HLS and no fixture in the element: hls.js had attached (blob:) and
  // then lost its levels, so nothing about this stream was ever read.
  if (/^blob:/i.test(videoSrc) && levels === 0) {
    return { ok: false, measured: "",
      reason: "the player had attached a media source but had no levels, so it never loaded the fixture" };
  }
  return { ok: false, measured: videoSrc || hlsUrl || "",
    reason: `nothing in the player points at the fixture (video src ${videoSrc || "-"})` };
}

module.exports = { fixtureVerdict };
