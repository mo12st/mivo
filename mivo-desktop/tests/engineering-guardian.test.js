// Regression guard for the MIVO Engineering Guardian integration:
// the mandatory skill, root AGENTS.md wiring, feature registry, and
// regression-testing doc must exist and reference each other, so the
// zero-regression standard cannot silently disappear from the repo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (rel) =>
  fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

test('guardian skill exists with zero-regression protocol', () => {
  const skill = read('.agents/skills/mivo-engineering-guardian/SKILL.md');
  assert.match(skill, /name: mivo-engineering-guardian/);
  for (const phrase of [
    'Understand before modifying',
    'Establish a baseline',
    'Minimal change',
    'Dependency impact analysis',
    'Regression testing',
    'No silent failure',
    'Git safety',
    'Final diff audit',
    'Completion report',
    'NO UNVERIFIED FIXES',
  ]) assert.ok(skill.includes(phrase), `skill missing: ${phrase}`);
});

test('root AGENTS.md makes the guardian mandatory and preserves prior instructions', () => {
  const agents = read('AGENTS.md');
  assert.match(agents, /mivo-engineering-guardian/);
  assert.match(agents, /mandatory/i);
  assert.match(agents, /[Bb]ypassing regression checks is prohibited/);
  assert.match(agents, /AGENTS-COORDINATION\.txt/);
  assert.match(agents, /mivo-engineering\/SKILL\.md/);
});

test('feature health registry covers critical workflows honestly', () => {
  const reg = read('docs/engineering/FEATURE_HEALTH_REGISTRY.md');
  for (const feature of [
    'startup', 'Home', 'Search', 'Anime', 'details', 'Seasons',
    'Repository', 'Source discovery', 'extraction', 'playback',
    'Audio and subtitles', 'history', 'Favorites', 'Caching',
    'Settings', 'Updates',
  ]) assert.ok(reg.toLowerCase().includes(feature.toLowerCase()),
    `registry missing feature: ${feature}`);
  assert.match(reg, /UNKNOWN/);
  assert.match(reg, /Status:/);
});

test('regression testing doc names real commands and honest enforcement', () => {
  const doc = read('docs/engineering/REGRESSION_TESTING.md');
  assert.match(doc, /npm test/);
  assert.match(doc, /cargo test/);
  assert.match(doc, /prebuild/);
  assert.match(doc, /Automated vs manual/);
});

test('local regression check script exists', () => {
  const script = read('scripts/regression-check.sh');
  assert.match(script, /npm test/);
  assert.match(script, /mivo-engineering-guardian/);
});
