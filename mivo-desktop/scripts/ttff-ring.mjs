// Which ttff record belongs to the session the gate just drove.
//
// main.js keeps the ring newest-first: `ring.unshift(lastTtff)` then
// `ring.slice(0, 40)` (src/main.js:160-162). Index 0 is this session;
// the last element is the oldest record still kept.
//
// cdp-probe.mjs read `r[r.length-1]` - the oldest record - and passed
// the gate on `total > 0`. Any successful play in the previous 39
// sessions could satisfy that, so the gate could report a first frame
// this session never reached. That is a test-integrity defect, not a
// player defect: it makes a red play look green.
//
// This module is the single place that decides which record counts. It
// is pure so the rule can be tested without a browser, and so the probe
// and the test cannot drift apart.

export const RING_KEY = "mivo-ttff";

const fail = (reason) =>
  ({ record: null, ok: false, identity: "absent", reason });

// Host identity is about the machine serving the media, not its port.
// The probe URL can include a port while the app's record may store only
// the hostname. Parse either form as a URL host and compare hostnames.
function normalizeHostname(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text.includes("://") ? text : `http://${text}`);
    return url.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

// expect: { work, ep, providerHost } - any subset. Fields the record does
// not carry are reported as "absent" rather than treated as a match,
// because an unverified identity must never read as a verified one.
function compareIdentity(record, expect) {
  if (!expect) return { state: "absent", reason: "no expected identity supplied" };
  let compared = 0;
  for (const field of ["work", "ep", "providerHost"]) {
    const want = expect[field];
    if (want == null || want === "") continue;
    const got = record[field];
    if (got == null || got === "")
      return { state: "absent", reason: `record carries no ${field}` };
    const normalizedGot = field === "providerHost" ? normalizeHostname(got) : String(got);
    const normalizedWant = field === "providerHost" ? normalizeHostname(want) : String(want);
    if (normalizedGot == null || normalizedWant == null)
      return { state: "mismatch", reason: `${field} is not a valid identity value` };
    if (normalizedGot !== normalizedWant)
      return {
        state: "mismatch",
        reason: `${field}: record has ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`,
      };
    compared++;
  }
  return compared
    ? { state: "verified", reason: "identity matched" }
    : { state: "absent", reason: "no expected field to compare" };
}

export function pickSessionTtff(ring, opts = {}) {
  const sinceMs = Number(opts.sinceMs) || 0;
  const expect = opts.expect || null;

  if (!Array.isArray(ring)) return fail("ring is not an array");
  if (ring.length === 0) return fail("ring is empty");

  const newest = ring[0];
  if (!newest || typeof newest !== "object") return fail("newest record is not an object");

  const total = Number(newest.total);
  if (!Number.isFinite(total) || total <= 0)
    return fail(`newest record has no positive total: ${JSON.stringify(newest.total)}`);

  const at = Number(newest.at);
  if (!Number.isFinite(at))
    return fail("newest record has no timestamp, so it cannot be tied to this session");
  if (sinceMs > 0 && at < sinceMs)
    return fail(
      `newest record is stale: at=${at} is ${Math.round((sinceMs - at) / 1000)}s`
      + ` before this session started at ${sinceMs}`
    );

  const identity = compareIdentity(newest, expect);
  // Missing or uncheckable identity is not evidence that this record
  // belongs to the playback the gate just drove.
  if (identity.state !== "verified")
    return { record: newest, ok: false, identity: identity.state, reason: identity.reason };

  return {
    record: newest,
    ok: true,
    identity: identity.state,
    reason: identity.state === "absent" ? identity.reason : "ok",
  };
}
