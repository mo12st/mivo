import test from 'node:test';
import assert from 'node:assert/strict';
import { scorecard, failureLayer } from '../scripts/hunt-scorecard.mjs';
const LOG = [
 'hunt-plan providers=3',
 'hunt-provider provider=Miruro state=queued idx=0',
 'hunt-provider provider=Miruro state=done found=2 ms=800',
 'hunt-provider provider=AniWatch state=queued idx=1',
 'extract-ok provider=Miruro host=cdn.example count=2 ms=300',
 'extract-fail provider=AniWatch host=x.example code=no-direct-stream ms=900',
 'probe-verdict provider=Miruro category=ok segment=ok',
 'proxy-fail provider=AniWatch host=x.example status=403',
 'hunt-timeline firstCandidateMs=900 pickMs=1200',
].join('\n');
test('scorecard joins stages with denominators', () => {
  const s = scorecard(LOG);
  assert.equal(s.summary.providers, 2);
  assert.equal(s.summary.attempted, 2);
  assert.equal(s.summary.candidates, 2);
  const miruro = s.providers.find(r => r.provider === 'Miruro');
  assert.equal(miruro.extractOk, 1); assert.equal(miruro.probePrepared, 1);
  const ani = s.providers.find(r => r.provider === 'AniWatch');
  assert.equal(ani.extractFail, 1); assert.equal(ani.proxyFail, 1);
  assert.equal(ani.failureLayers.extract, 1);
  assert.equal(s.timeline.pickMs, '1200');
});
test('real hunt-provider settle line streams= counts as candidates', () => {
  // Verbatim shape from main.js settle line; the aggregator used
  // to count found= only, so every real log read candidates=0.
  const s = scorecard([
    'hunt-provider provider=Miruro state=queued idx=0',
    'hunt-provider provider=Miruro searchMs=900 linksMs=1400 pages=2 streams=3 dub=0 state=found',
    'candidate name=Miruro streams=3 decision=planned reason=-',
    'hunt-provider provider=AniWatch state=queued idx=1',
    'hunt-provider provider=AniWatch searchMs=2000 linksMs=-1 pages=0 streams=0 dub=0 state=failed reason=timeout',
  ].join('\n'));
  assert.equal(s.summary.candidates, 3);
  assert.equal(s.summary.attempted, 2);
});
test('not-attempted is distinct from zero candidates', () => {
  const s = scorecard('extract-fail provider=Ghost code=timeout');
  assert.equal(s.providers[0].attempted, false);
  assert.equal(s.summary.attempted, 0);
});
test('failure layer taxonomy', () => {
  assert.equal(failureLayer('extract-fail code=embed-only'), 'extract');
  assert.equal(failureLayer('proxy-fail status=403'), 'proxy');
  assert.equal(failureLayer('something else'), 'unknown');
});

test('crash.log wrapped lines and validated summary', () => {
  const s = scorecard([
    'hunt-provider message="hunt-provider provider=Miruro searchMs=1 linksMs=2 pages=1 streams=2 dub=0 state=found" provider=Miruro host=- ms=3',
    'extract-ok provider=Miruro host=cdn.example streams=2 ms=10',
    'probe-verdict provider=Miruro state=validated category=ok segment=ok',
    'probe-verdict provider=AniWatch state=probed category=inconclusive',
    'probe-verdict provider=AniWatch state=probed category=invalid-response',
  ].join('\n'));
  assert.equal(s.summary.candidates, 2);
  assert.equal(s.summary.extractStreams, 2);
  assert.equal(s.summary.validated, 1);
  assert.equal(s.summary.probeInconclusive, 1);
  assert.equal(s.summary.probeFailed, 1);
});
