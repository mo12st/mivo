// One hunt's timeline as numbers, so the one-second target can be argued
// from measurement instead of from the largest gap in a fixture run.
//
// The question it exists to answer, in his words: a film must find a source
// and start playing inside one second. Once a source is found, playback is
// already under a second on fixtures. Discovery is the part that is not, and
// nobody has measured where a real hunt spends its time.
//
// Four numbers do that:
//   play -> huntStart      the gap after he presses Play before discovery
//                          even begins (prefetch can make this negative:
//                          the hunt was already warm)
//   huntStart -> first     until any candidate exists
//   first -> firstClean    until one that is not dirty exists
//   firstClean -> pick     how long a clean stream sat there while the hunt
//                          waited on families that had not answered yet
//
// The last one is the interesting one: it is the cost of waiting for the
// slowest family rather than taking the best one already in hand.
//
// Pure. The clock is injected, families are named by the caller, and nothing
// here reads the DOM, storage or the network.
(function (root) {
  const STAGES = ["play", "huntStart", "firstCandidate", "firstClean", "pick"];

  function createHuntTimeline(now = () => Date.now()) {
    const marks = {};
    const families = new Map();
    let seq = 0;

    const at = (v) => (v != null ? v : now());

    const tl = {
      // Idempotent per stage: the first mark wins, so a later call cannot
      // quietly move the click or the pick.
      mark(stage, when) {
        if (!STAGES.includes(stage) || marks[stage] != null) return false;
        marks[stage] = at(when);
        return true;
      },
      get(stage) { return marks[stage] ?? null; },

      // A family is one provider or extension: the unit the hunt waits on.
      // Re-starting a family that is already running is ignored, so a
      // status repaint cannot inflate its duration.
      familyStart(name, when) {
        if (!name) return false;
        const row = families.get(name);
        if (row && row.endMs == null) return false;
        families.set(name, { name, startMs: at(when), endMs: null,
          streams: 0, state: "running", order: ++seq });
        return true;
      },
      familyEnd(name, { streams = 0, state = "done", when } = {}) {
        if (!name) return false;
        const row = families.get(name);
        if (!row) { tl.familyStart(name, when); }
        const cur = families.get(name);
        if (cur.endMs != null) return false;
        cur.endMs = at(when);
        cur.streams = Number(streams) || 0;
        cur.state = state;
        return true;
      },

      report() {
        const play = marks.play ?? null;
        const huntStart = marks.huntStart ?? null;
        const first = marks.firstCandidate ?? null;
        const clean = marks.firstClean ?? null;
        const pick = marks.pick ?? null;
        const span = (a, b) => (a != null && b != null ? Math.max(0, b - a) : null);
        const rows = [...families.values()].map((f) => ({
          name: f.name,
          ms: f.endMs != null ? Math.max(0, f.endMs - f.startMs) : null,
          startMs: f.startMs,
          endMs: f.endMs,
          streams: f.streams,
          state: f.state,
          // Work that kept going after the decision: time spent on
          // candidates the pick could no longer use.
          afterPick: pick != null && f.endMs != null && f.endMs > pick,
        }));
        const finished = rows.filter((f) => f.endMs != null);
        const slowest = finished.slice()
          .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))[0] || null;
        // Families still in flight when the first clean stream arrived:
        // these are what a clean-in-hand pick is actually waiting on.
        const runningAtClean = clean == null ? [] : rows
          .filter((f) => f.startMs <= clean
            && (f.endMs == null || f.endMs > clean))
          .map((f) => f.name);
        const settledInWait = clean == null || pick == null ? [] : finished
          .filter((f) => f.endMs > clean && f.endMs <= pick)
          .map((f) => f.name);
        const afterPickMs = rows.reduce((n, f) =>
          n + (f.afterPick ? f.ms || 0 : 0), 0);
        const lastToFinish = finished.slice()
          .filter((f) => pick == null || f.endMs <= pick)
          .sort((a, b) => b.endMs - a.endMs)[0] || null;
        return {
          marks: { play, huntStart, firstCandidate: first,
            firstClean: clean, pick },
          // Signed, not clamped: positive when the hunt began after the
          // click, negative when a prefetch already had it running before
          // he pressed Play. That negative is the whole point of measuring
          // from the press.
          clickToHuntMs: play != null && huntStart != null
            ? huntStart - play : null,
          huntToFirstCandidateMs: span(huntStart, first),
          huntToFirstCleanMs: span(huntStart, clean),
          firstToCleanMs: span(first, clean),
          clickToFirstCandidateMs: span(play, first),
          clickToFirstCleanMs: span(play, clean),
          // The cost of waiting for the slowest family rather than taking
          // the best candidate already in hand.
          cleanToPickMs: span(clean, pick),
          clickToPickMs: span(play, pick),
          families: rows,
          familiesSeen: rows.length,
          familiesDone: finished.length,
          stillRunning: rows.length - finished.length,
          slowest: slowest ? { name: slowest.name, ms: slowest.ms } : null,
          lastToFinish: lastToFinish
            ? { name: lastToFinish.name, endMs: lastToFinish.endMs } : null,
          runningAtFirstClean: runningAtClean,
          settledWhileWaiting: settledInWait,
          afterPickFamilies: rows.filter((f) => f.afterPick)
            .map((f) => f.name),
          afterPickMs,
        };
      },

      // One compact line for the play-log ring he already reads. Numbers
      // only, no verdict: a verdict belongs in a report, not a log line.
      line() {
        const r = tl.report();
        const n = (v) => (v == null ? "?" : Math.round(v));
        return "hunt-timeline"
          + ` click->hunt=${n(r.clickToHuntMs)}ms`
          + ` hunt->first=${n(r.huntToFirstCandidateMs)}ms`
          + ` first->clean=${n(r.firstToCleanMs)}ms`
          + ` clean->pick=${n(r.cleanToPickMs)}ms`
          + ` click->pick=${n(r.clickToPickMs)}ms`
          + ` families=${r.familiesDone}/${r.familiesSeen}`
          + (r.slowest ? ` slowest=${r.slowest.name}:${n(r.slowest.ms)}ms` : "")
          + ` waitingOn=${r.runningAtFirstClean.length}`
          + (r.runningAtFirstClean.length
            ? `:${r.runningAtFirstClean.slice(0, 6).join(",")}` : "")
          + ` afterPick=${r.afterPickFamilies.length}/${n(r.afterPickMs)}ms`;
      },
    };
    return tl;
  }

  root.MivoHuntTimeline = { STAGES, createHuntTimeline };
})(typeof window !== "undefined" ? window : globalThis);
