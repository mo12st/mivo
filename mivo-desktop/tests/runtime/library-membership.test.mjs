// Runtime behavioral tests for library membership (LIB-A01/A02/A03).
// Loads the real renderer (dom-stub) and drives the real list
// functions against the stub localStorage, so data-loss across
// lists is a failure here, not a source-text pattern.
// Run: node --test tests/runtime/library-membership.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadApp } from './dom-stub.mjs';
// const-declared helpers are not context properties; evaluate in-context.
const call = (context, expr) => vm.runInContext(expr, context);

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.MIVO_SRC || path.join(here, '..', '..', 'src');
const ITEM = { id: 'tt0000002', media_type: 'tv', title: 'Membership Title', year: 2021 };

function seed(context, key, value) {
  context.localStorage.setItem(key, JSON.stringify(value));
}
function read(context, key) {
  return JSON.parse(context.localStorage.getItem(key) || '[]');
}

test('removing from My List keeps Want-to-Watch and Watching (LIB-A01)', () => {
  const { context } = loadApp({ srcDir: SRC });
  seed(context, 'mivo-list', [{ ...ITEM }]);
  seed(context, 'mivo-mylist', [{ ...ITEM }]);
  seed(context, 'mivo-watching', [{ ...ITEM }]);
  assert.equal(context.toggleSavedList(ITEM), false);
  assert.equal(read(context, 'mivo-list').length, 0, 'My List entry removed');
  assert.equal(read(context, 'mivo-mylist').length, 1, 'Want-to-Watch survives');
  assert.equal(read(context, 'mivo-watching').length, 1, 'Watching survives');
});

test('membership seen entry uses the watched {item,at} shape (LIB-A02)', () => {
  const { context } = loadApp({ srcDir: SRC });
  call(context, `currentItem = ${JSON.stringify(ITEM)}; setMembership('${ITEM.id}', 'seen')`);
  const stored = read(context, 'mivo-watched');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].item?.id, ITEM.id, 'watchedList() can read it back');
  assert.equal(call(context, `listMembership('${ITEM.id}')`), 'seen');
  assert.equal(call(context, `inWatched('${ITEM.id}')`), true);
});

test('finishing one episode does not mark the whole series watched (LIB-A03)', () => {
  const { context } = loadApp({ srcDir: SRC });
  seed(context, 'mivo-list', [{ ...ITEM }]);
  const item = { ...ITEM, episodes: [
    { season: 1, episode: 1 }, { season: 1, episode: 2 }] };
  context.touchWatch(item, { season: 1, episode: 1 }, 1400, 1440, true);
  assert.equal(read(context, 'mivo-watched').length, 0,
    'series not auto-watched after E1 of 2');
  assert.equal(read(context, 'mivo-list').length, 1,
    'series stays in My List');
  context.touchWatch(item, { season: 1, episode: 2 }, 1400, 1440, true);
  assert.equal(read(context, 'mivo-watched').length, 1,
    'last known episode finished -> series watched');
});
