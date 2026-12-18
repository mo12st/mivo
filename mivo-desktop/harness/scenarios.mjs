/* Mivo play-path harness — scenarios.
 *
 * Every scenario is a play, described only by what the sources answer and when.
 * The app under test is untouched: it runs its real orchestrator, its real
 * hunt, its real player and its real hls.js against these answers.
 *
 * `aim` names the defects from /downloads/mivo-play-path-defects-2dd96c91.md
 * the scenario is built to be able to catch.
 */

const ITEM = {
  id: "tt99000001",
  name: "Harness Fixture Film",
  year: "2026",
  type: "movie",
  imdbRating: "7.4",
  genres: ["Drama"],
  description: "A local fixture. Nothing here is a real title.",
};

// His four drifted providers, reproduced: the UI table and the engine table
// disagree on `verified` for exactly these four.
const PROVIDERS = [
  { internal: "Wecima", verified: true },
  { internal: "Faselhd", verified: true },
  { internal: "Aflaam", verified: true },
  { internal: "TopCinema", verified: false },
  { internal: "MyCimaProvider", verified: true },
  { internal: "Shahid4u", verified: false },
  { internal: "CimaNow", verified: false },
  { internal: "Egybest", verified: true },
];
const ENGINE_FLAGS = { TopCinema: true, Aflaam: false, Faselhd: false, Wecima: false };

const engineProviders = PROVIDERS.map((p) => ({
  ...p,
  verified: p.internal in ENGINE_FLAGS ? ENGINE_FLAGS[p.internal] : p.verified,
}));

const goodStream = {
  delay: 400,
  links: [{ kind: "direct", url: "{BASE}/media/master.m3u8", quality: "1080p", type: "hls", name: "Fixture 1080" }],
};
const deadStream = {
  delay: 200,
  links: [{ kind: "direct", url: "{BASE}/media/dead.m3u8", quality: "1080p", type: "hls", name: "Fixture dead" }],
};

const homeItem = {
  id: ITEM.id, title: ITEM.name, name: ITEM.name, media_type: "movie", type: "movie",
  year: ITEM.year, imdbRating: ITEM.imdbRating, genres: ITEM.genres,
  description: ITEM.description, poster: "", background: "",
};


const secondSource = {
  search: { title: ITEM.name, url: "https://fixture.test/faselhd/film" },
  page: { delay: 220, links: [{ url: "https://fixture.test/embed/faselhd-1", name: "Server 2", quality: "720p", kind: "embed" }] },
  extract: { delay: 350, links: [{ kind: "direct", url: "{BASE}/media/720/index.m3u8", quality: "720p", type: "hls", name: "Fixture 720" }] },
};

const base = {
  item: ITEM,
  home: { rails: [{ title: "Harness", items: [homeItem] }] },
  providers: engineProviders,
  probe: {
    default: { delay: 80, value: { bytes: 4300000, duration: 12, variants: [{ height: 1080, bandwidth: 1500000 }] } },
  },
  details: null,
  timeoutMs: 24000,
  pressSelector: '[data-a="watch"]',
};

export const scenarios = [
  {
    ...base,
    id: "happy-local",
    title: "A source answers with a local HLS stream",
    aim: "baseline: is a cold play under the ceiling at all",
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 150, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      Faselhd: { delay: 180, results: [secondSource.search] },
    },
    links: {
      "https://fixture.test/wecima/film": {
        delay: 200,
        links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }],
      },
      "https://fixture.test/faselhd/film": secondSource.page,
    },
    extract: { "https://fixture.test/embed/wecima-1": goodStream, "https://fixture.test/embed/faselhd-1": secondSource.extract },
    expect: { frame: true, maxMs: 10000, minHeight: 360 },
  },

  {
    ...base,
    id: "slow-and-fast",
    title: "One source is slow, one answers fast",
    aim: "D3/D5: the play must start on the fast stream, not wait for the slow one",
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 200, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      Faselhd: { delay: 250, results: [{ title: ITEM.name, url: "https://fixture.test/faselhd/film" }] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 300, links: [{ url: "https://fixture.test/embed/slow", name: "Slow", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/faselhd/film": { delay: 200, links: [{ url: "https://fixture.test/embed/fast", name: "Fast", quality: "720p", kind: "embed" }] },
    },
    extract: {
      "https://fixture.test/embed/slow": { delay: 6000, links: [{ kind: "direct", url: "{BASE}/media/master.m3u8", quality: "1080p", type: "hls" }] },
      "https://fixture.test/embed/fast": { delay: 300, links: [{ kind: "direct", url: "{BASE}/media/master.m3u8", quality: "720p", type: "hls" }] },
    },
    expect: { frame: true, maxMs: 10000, minHeight: 360 },
  },

  {
    ...base,
    id: "dead-url",
    title: "The first source returns a dead stream, the second is alive",
    aim: "the retry path: fail over once, never re-try a source already proved dead (D6)",
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 120, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      Faselhd: { delay: 140, results: [secondSource.search] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 150, links: [{ url: "https://fixture.test/embed/dead", name: "Dead", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/faselhd/film": { delay: 900, links: [{ url: "https://fixture.test/embed/alive", name: "Alive", quality: "720p", kind: "embed" }] },
    },
    extract: {
      "https://fixture.test/embed/dead": deadStream,
      "https://fixture.test/embed/alive": goodStream,
    },
    expect: { frame: true, maxMs: 10000, minHeight: 360 },
  },

  {
    ...base,
    id: "hanging-sources",
    title: "Every source answers with a page, then its extraction hangs",
    aim: "D2: the 10s ceiling must end the wait. This is the give-up that was computed and never acted on.",
    search: {
      default: { delay: 60, results: [] },
      Wecima: { delay: 900, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      Faselhd: { delay: 950, results: [{ title: ITEM.name, url: "https://fixture.test/faselhd/film" }] },
      TopCinema: { delay: 1000, results: [{ title: ITEM.name, url: "https://fixture.test/topcinema/film" }] },
      MyCimaProvider: { delay: 1050, results: [{ title: ITEM.name, url: "https://fixture.test/mycima/film" }] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 1200, links: [{ url: "https://fixture.test/embed/hang1", name: "Hang 1", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/faselhd/film": { delay: 1200, links: [{ url: "https://fixture.test/embed/hang2", name: "Hang 2", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/topcinema/film": { delay: 1200, links: [{ url: "https://fixture.test/embed/hang3", name: "Hang 3", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/mycima/film": { delay: 1200, links: [{ url: "https://fixture.test/embed/hang4", name: "Hang 4", quality: "1080p", kind: "embed" }] },
    },
    extract: {
      "https://fixture.test/embed/hang1": { delay: 30000, links: [] },
      "https://fixture.test/embed/hang2": { delay: 30000, links: [] },
      "https://fixture.test/embed/hang3": { delay: 30000, links: [] },
      "https://fixture.test/embed/hang4": { delay: 30000, links: [] },
    },
    expect: { frame: false, maxMs: 10000 },
  },

  {
    ...base,
    id: "instant-empty",
    title: "Every source answers instantly with nothing",
    aim: "the honest empty: the fail state must appear at once, not on a timer",
    search: { default: { delay: 40, results: [] } },
    links: {},
    extract: {},
    expect: { frame: false, maxMs: 10000 },
  },

  {
    ...base,
    id: "retry-after-failure",
    title: "A failed play, then a second press that should work",
    aim: "D1: one failed play must not kill the next one",
    plays: 2,
    phase2: {
      search: {
        default: { delay: 40, results: [] },
        Wecima: { delay: 150, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      },
      links: {
        "https://fixture.test/wecima/film": { delay: 200, links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }] },
      },
      extract: { "https://fixture.test/embed/wecima-1": goodStream },
    },
    search: { default: { delay: 40, results: [] } },
    links: {},
    extract: {},
    expect: { frame: true, maxMs: 10000, secondPlay: true },
  },

  {
    ...base,
    id: "pinned-1080",
    title: "Quality pinned to 1080 on a three-rendition stream",
    aim: "D8/D9/D10: the first frame must be the rendition he asked for, not 176p",
    settings: { quality: "1080" },
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 150, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 200, links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }] },
    },
    extract: { "https://fixture.test/embed/wecima-1": goodStream },
    expect: { frame: true, maxMs: 10000, minHeight: 720 },
  },

  {
    ...base,
    id: "provider-drift",
    title: "Startup: the app's own provider-table drift line",
    aim: "D12: the UI table and the engine table must agree, or the line is printed",
    search: {
      default: { delay: 20, results: [] },
      Wecima: { delay: 60, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
    },
    links: { "https://fixture.test/wecima/film": { delay: 80, links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }] } },
    extract: { "https://fixture.test/embed/wecima-1": goodStream },
    expect: { driftOnly: true },
  },

  {
    ...base,
    id: "single-source",
    title: "One source, one stream, and it works",
    aim: "the thinnest possible success: a single provider whose only stream is good",
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 150, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 200, links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }] },
    },
    extract: { "https://fixture.test/embed/wecima-1": goodStream },
    expect: { frame: true, maxMs: 10000, minHeight: 360 },
  },

  {
    ...base,
    id: "late-stream-after-frame",
    title: "A good stream early, another source answers with one much later",
    aim: "the tail must not be able to change a play that already has a picture",
    search: {
      default: { delay: 30, results: [] },
      Wecima: { delay: 150, results: [{ title: ITEM.name, url: "https://fixture.test/wecima/film" }] },
      Shahid4u: { delay: 11000, results: [{ title: ITEM.name, url: "https://fixture.test/shahid/film" }] },
    },
    links: {
      "https://fixture.test/wecima/film": { delay: 200, links: [{ url: "https://fixture.test/embed/wecima-1", name: "Server 1", quality: "1080p", kind: "embed" }] },
      "https://fixture.test/shahid/film": { delay: 300, links: [{ url: "https://fixture.test/embed/late", name: "Late", quality: "1080p", kind: "embed" }] },
    },
    extract: {
      "https://fixture.test/embed/wecima-1": goodStream,
      "https://fixture.test/embed/late": { delay: 300, links: [{ kind: "direct", url: "{BASE}/media/720/index.m3u8", quality: "720p", type: "hls" }] },
    },
    expect: { frame: true, maxMs: 10000, settleMs: 4000 },
  },
];

export function scenarioById(id) {
  return scenarios.find((s) => s.id === id) || null;
}
