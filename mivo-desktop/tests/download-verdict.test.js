const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const BYTES = 300 * 1024 * 1024;
const KEY = 'mivo-dl-expected';
const COMPLETE = { id: 'download-1', status: 'completed', downloaded_bytes: BYTES };

async function renderer(snapshot = []) {
  const { loadApp } = await import('./runtime/dom-stub.mjs');
  const { context } = loadApp({
    srcDir: path.join(__dirname, '../src'),
    only: ['orchestrator.js', 'ranking.js', 'i18n.js', 'artwork.js', 'similar.js', 'storage.js', 'releases.js', 'main.js'],
    invoke: async (command) => command === 'download_list' ? snapshot : null,
  });
  context.dlrRememberExpected(COMPLETE.id, BYTES, 'example.bin');
  return { context, read: () => JSON.parse(context.localStorage.getItem(KEY))[COMPLETE.id] };
}

test('the first observed completed event records the verified size', async () => {
  const { context, read } = await renderer();
  context.upsertDownload(COMPLETE);
  assert.equal(read().ok, true);
  assert.equal(read().actual, BYTES);
});

test('download_list records the verdict before handing completion to its caller', async () => {
  const { context, read } = await renderer([COMPLETE]);
  assert.equal(read().ok, undefined);
  const snapshot = await vm.runInContext('invoke("download_list")', context);
  assert.equal(snapshot[0].status, 'completed');
  assert.equal(read().ok, true);
  assert.equal(read().actual, BYTES);
});

test('a later completion event does not rewrite an unchanged verdict', async () => {
  const { context, read } = await renderer([COMPLETE]);
  await vm.runInContext('invoke("download_list")', context);
  assert.equal(read().ok, true);
  const write = context.localStorage.setItem;
  let verdictWrites = 0;
  context.localStorage.setItem = (key, value) => {
    if (key === KEY) verdictWrites++;
    return write(key, value);
  };
  context.upsertDownload(COMPLETE);
  assert.equal(verdictWrites, 0);
  assert.equal(read().ok, true);
});

test('a completed download with too few measured bytes records ok:false', async () => {
  const short = { ...COMPLETE, downloaded_bytes: BYTES / 2, total_bytes: BYTES };
  const { context, read } = await renderer([short]);
  await vm.runInContext('invoke("download_list")', context);
  assert.equal(read().ok, false);
  assert.equal(read().actual, BYTES / 2);
  const unknown = { ...COMPLETE, downloaded_bytes: 0, total_bytes: BYTES };
  const noMeasurement = await renderer([unknown]);
  await vm.runInContext('invoke("download_list")', noMeasurement.context);
  assert.equal(noMeasurement.read().ok, undefined);
});
