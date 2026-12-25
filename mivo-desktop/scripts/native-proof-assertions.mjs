// Pure verdict logic for the native live proof harness.
//
// The PowerShell harness owns the OS (window rects, real clicks, process
// tree); this module owns the arithmetic it judges by, so the same code
// the runner executes is the code the JS suite tests behaviourally.
// Nothing here talks to the app: inputs are the rects the harness
// measured, outputs are named failures with the numbers in them.
//
// CLI (used by native-live-proof.ps1):
//   node native-proof-assertions.mjs geometry <payload.json>
//   node native-proof-assertions.mjs pid <payload.json>
//   node native-proof-assertions.mjs emit <crash.log>
// geometry/pid print one verdict line plus one line per failure and
// exit 0 only when the verdict passes. emit prints one JSON line.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const finite = (v) => typeof v === "number" && Number.isFinite(v);

// A CSS rect from the page, as the screen-pixel point of its centre.
// origin is the app window's client origin in screen pixels (the same
// ClientToScreen point the harness clicks from), dpr the page's ratio.
export function centrePx(rect, origin, dpr) {
  if (!rect || !origin || !finite(dpr) || dpr <= 0) return null;
  const { x, y, w, h } = rect;
  if (![x, y, w, h, origin.x, origin.y].every(finite)) return null;
  return {
    x: origin.x + (x + w / 2) * dpr,
    y: origin.y + (y + h / 2) * dpr,
  };
}

// Half-open, like the hook's own rect filter: a point on the right or
// bottom edge is outside the picture, a point on the left/top is in.
export function pointInContainer(point, container) {
  if (!point || !container) return false;
  return point.x >= container.left && point.x < container.right
    && point.y >= container.top && point.y < container.bottom;
}

// The permanent geometry invariants of the HTML-row player, in screen
// pixels, measured at one instant:
//   - the native container window IS the picture rect the page asked
//     for (every edge within tolerance; rounding through DPR is the
//     only legitimate slack),
//   - the container bottom does not cross the timeline's top (the
//     1.8.189 defect: the picture sat over the controls and every
//     click in that band died on the video window),
//   - the play and audio/subs button centres are OUTSIDE the
//     container, so a real click on them reaches the page, and the
//     picture centre is INSIDE it, so a click on the film is the
//     picture's to forward.
export function geometryVerdict(input) {
  const failures = [];
  const detail = {};
  const tolerance = finite(input?.tolerance) ? input.tolerance : 2;
  const { container, picture, timeline, play, audiosubs, origin, dpr } =
    input || {};
  if (!container || ![container.left, container.top, container.right,
    container.bottom].every(finite)) {
    return { ok: false, failures: ["container rect missing or unreadable"], detail };
  }
  if (!picture || ![picture.x, picture.y, picture.w, picture.h].every(finite)
      || !origin || !finite(origin.x) || !finite(origin.y)
      || !finite(dpr) || dpr <= 0) {
    return { ok: false, failures: ["picture rect, origin or dpr missing"], detail };
  }
  const expected = {
    left: origin.x + picture.x * dpr,
    top: origin.y + picture.y * dpr,
    right: origin.x + (picture.x + picture.w) * dpr,
    bottom: origin.y + (picture.y + picture.h) * dpr,
  };
  detail.expected = expected;
  detail.deltas = {};
  for (const edge of ["left", "top", "right", "bottom"]) {
    const delta = Math.abs(container[edge] - expected[edge]);
    detail.deltas[edge] = Math.round(delta * 10) / 10;
    if (delta > tolerance) {
      failures.push(
        `container ${edge}=${container[edge]}px vs picture ${edge}=`
        + `${Math.round(expected[edge])}px (delta ${detail.deltas[edge]}px `
        + `> ${tolerance}px): the native window is not where the page `
        + "asked for the picture");
    }
  }
  if (!timeline || !finite(timeline.y)) {
    failures.push("timeline rect missing, so container bottom cannot be judged");
  } else {
    const timelineTopPx = origin.y + timeline.y * dpr;
    detail.timelineTopPx = Math.round(timelineTopPx);
    detail.bottomOverTimelinePx =
      Math.round((container.bottom - timelineTopPx) * 10) / 10;
    if (container.bottom > timelineTopPx + tolerance) {
      failures.push(
        `container bottom=${container.bottom}px crosses timeline top=`
        + `${Math.round(timelineTopPx)}px by `
        + `${detail.bottomOverTimelinePx}px: the picture covers the `
        + "control strip");
    }
  }
  for (const [name, rect] of [["play", play], ["audiosubs", audiosubs]]) {
    const centre = centrePx(rect, origin, dpr);
    if (!centre) {
      failures.push(`${name} button rect missing, so its centre cannot be judged`);
      continue;
    }
    detail[`${name}CentrePx`] = {
      x: Math.round(centre.x), y: Math.round(centre.y) };
    if (pointInContainer(centre, container)) {
      failures.push(
        `${name} button centre ${Math.round(centre.x)},${Math.round(centre.y)}px `
        + `is inside the container ${container.left},${container.top}-`
        + `${container.right},${container.bottom}px: a real click on it `
        + "dies on the native window");
    }
  }
  const pictureCentre = centrePx(picture, origin, dpr);
  detail.pictureCentrePx = pictureCentre
    ? { x: Math.round(pictureCentre.x), y: Math.round(pictureCentre.y) }
    : null;
  if (!pictureCentre || !pointInContainer(pictureCentre, container)) {
    failures.push("picture centre is outside the container rect: "
      + "a click on the film would not be the picture's to forward");
  }
  return { ok: failures.length === 0, failures, detail };
}

// WindowFromPoint over the HTML row lands on a WebView2 window, whose
// process is a descendant of the app (browser child, renderer below
// it), never the app pid itself. Accept the app or any descendant;
// anything else means the click point belongs to another program.
export function pidVerdict(input) {
  const pid = Number(input?.pid) || 0;
  const appPid = Number(input?.appPid) || 0;
  const chain = Array.isArray(input?.chain)
    ? input.chain.map((v) => Number(v) || 0).filter((v) => v > 0)
    : [];
  if (!pid || !appPid) {
    return { ok: false, failures: [`pid unreadable (pid=${pid} appPid=${appPid})`],
      detail: { pid, appPid, chain } };
  }
  const relation = pid === appPid ? "app"
    : chain.includes(appPid) ? "descendant" : "foreign";
  return {
    ok: relation !== "foreign",
    failures: relation === "foreign"
      ? [`window-from-point pid=${pid} is neither the app pid=${appPid} `
        + `nor its descendant (parent chain ${chain.join(">") || "none"})`]
      : [],
    detail: { pid, appPid, chain, relation },
  };
}

// The hook's throttled emit log, read back: down/up are logged per
// event, moves are counted and logged on a throttle, so the running
// total comes from the last count= the log carries, not from counting
// lines. Diagnostic only; nothing in the app reads this.
export function parseEmitLog(text) {
  const counts = { total: 0, move: 0, down: 0, up: 0, rightdown: 0, wheel: 0 };
  const re = /mpv-pointer\] emit kind=(\w+) count=(\d+) kindCount=(\d+)/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    const [, kind, total, kindCount] = m;
    counts.total = Math.max(counts.total, Number(total) || 0);
    if (kind in counts) {
      counts[kind] = Math.max(counts[kind], Number(kindCount) || 0);
    }
  }
  return counts;
}

function main(argv) {
  const [mode, file] = argv;
  if (mode === "emit") {
    let text = "";
    try { text = readFileSync(file, "utf8"); } catch { /* no log yet: zeros */ }
    console.log(JSON.stringify(parseEmitLog(text)));
    return 0;
  }
  if (mode === "geometry" || mode === "pid") {
    let payload;
    try {
      payload = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      console.log(`${mode}-assert ok=false unreadable payload: ${e.message}`);
      return 1;
    }
    const verdict = mode === "geometry"
      ? geometryVerdict(payload) : pidVerdict(payload);
    console.log(`${mode}-assert ok=${verdict.ok} `
      + `detail=${JSON.stringify(verdict.detail)}`);
    for (const failure of verdict.failures) {
      console.log(`${mode}-assert fail: ${failure}`);
    }
    return verdict.ok ? 0 : 1;
  }
  console.error("usage: native-proof-assertions.mjs geometry|pid <json> | emit <log>");
  return 2;
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
