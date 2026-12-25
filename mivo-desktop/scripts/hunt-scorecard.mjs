// Hunt scorecard: joins the fragmented source-loading log lines
// (hunt-plan/provider, extract-ok/fail, probe-verdict, proxy,
// fail-attrib, hunt-timeline/giveup) into per-provider stage
// counts with denominators and a canonical failure layer.
// Pure: text in, rows out. not-attempted is distinct from 0.
const LAYERS = [
  [/extract-fail|no-direct-stream|embed-only|no-links|no-player/, 'extract'],
  [/probe-verdict.*(segment-failed|invalid)/, 'probe'],
  [/proxy-fail|proxy-up.*status=[45]/, 'proxy'],
  [/hunt-giveup/, 'hunt'],
  [/fail-attrib/, 'player'],
];
export function failureLayer(line) {
  for (const [re, layer] of LAYERS) if (re.test(line)) return layer;
  return 'unknown';
}
// crash.log wraps phase lines as message="hunt-provider ... streams=2"
// so values must not swallow the closing quote.
const kv = (line) => Object.fromEntries(
  [...line.matchAll(/(\w[\w-]*)=([^\s"]+)/g)].map(m => [m[1], m[2]]));
export function scorecard(text) {
  const rows = new Map();
  const row = (name) => {
    if (!rows.has(name)) rows.set(name, { provider: name, attempted: false,
      candidates: 0, extractOk: 0, extractFail: 0, extractStreams: 0,
      probePrepared: 0, probeFailed: 0, probeInconclusive: 0,
      proxyFail: 0, failureLayers: {} });
    return rows.get(name);
  };
  let plan = null, timeline = null, giveup = null;
  for (const line of String(text).split(/\r?\n/)) {
    const f = kv(line);
    if (line.includes('hunt-plan')) plan = f;
    else if (line.includes('hunt-timeline')) timeline = f;
    else if (line.includes('hunt-giveup')) giveup = f;
    else if (line.includes('hunt-provider') && f.provider) {
      const r = row(f.provider);
      if (f.state === 'queued') r.attempted = true;
      // The real hunt-provider settle line carries streams=<found>
      // (main.js), never found=; counting only found= made every
      // real scorecard read candidates=0. found= stays accepted
      // for older logs. One settle line per provider per hunt, so
      // summing is the hunt total, not a double count.
      const n = f.streams ?? f.found;
      if (n != null) r.candidates += Number(n) || 0;
    } else if (line.includes('extract-ok') && f.provider) {
      const r = row(f.provider); r.extractOk++;
      r.extractStreams += Number(f.streams) || 0;
    }
    else if (line.includes('extract-fail') && f.provider) {
      const r = row(f.provider); r.extractFail++;
      const l = failureLayer(line); r.failureLayers[l] = (r.failureLayers[l] || 0) + 1;
    } else if (line.includes('probe-verdict') && f.provider) {
      const r = row(f.provider);
      if (/category=ok|state=validated/.test(line)) r.probePrepared++;
      else if (/category=inconclusive/.test(line)) r.probeInconclusive++;
      else r.probeFailed++;
    } else if (line.includes('proxy-fail')) {
      const r = row(f.provider || 'unknown'); r.proxyFail++;
      r.failureLayers.proxy = (r.failureLayers.proxy || 0) + 1;
    }
  }
  const list = [...rows.values()];
  return { plan, timeline, giveup, providers: list,
    summary: { providers: list.length,
      attempted: list.filter(r => r.attempted).length,
      candidates: list.reduce((a, r) => a + r.candidates, 0),
      extractOk: list.reduce((a, r) => a + r.extractOk, 0),
      extractStreams: list.reduce((a, r) => a + r.extractStreams, 0),
      extractFail: list.reduce((a, r) => a + r.extractFail, 0),
      validated: list.reduce((a, r) => a + r.probePrepared, 0),
      probeFailed: list.reduce((a, r) => a + r.probeFailed, 0),
      probeInconclusive: list.reduce((a, r) => a + r.probeInconclusive, 0) } };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs');
  const text = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8')
    : fs.readFileSync(0, 'utf8');
  console.log(JSON.stringify(scorecard(text), null, 2));
}
