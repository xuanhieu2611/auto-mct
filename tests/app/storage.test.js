const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const load = import('../../app/storage.mjs');

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'auto-mct-storage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('get returns only stored keys, or everything for null', async () => {
  const { createStorageArea } = await load;
  const area = createStorageArea();
  await area.set({ a: 1, b: { c: [2] } });
  assert.deepEqual(await area.get(['a', 'missing']), { a: 1 });
  assert.deepEqual(await area.get(null), { a: 1, b: { c: [2] } });
  assert.deepEqual(await area.get([]), {});
});

test('set merges, and values are copies kept as JSON', async () => {
  const { createStorageArea } = await load;
  const area = createStorageArea();
  const items = { a: { n: 1 }, gone: undefined };
  await area.set(items);
  await area.set({ b: 2 });
  items.a.n = 99;
  const got = await area.get(null);
  assert.deepEqual(got, { a: { n: 1 }, b: 2 });
  got.a.n = 5;
  assert.deepEqual(await area.get(['a']), { a: { n: 1 } });
  await assert.rejects(area.set(null), TypeError);
  await assert.rejects(area.set(['a']), TypeError);
});

test('set resolves the changed keys as chrome.storage.onChanged reports them', async () => {
  const { createStorageArea } = await load;
  const area = createStorageArea();
  assert.deepEqual(await area.set({ a: 1, b: { c: [2] } }), { a: { newValue: 1 }, b: { newValue: { c: [2] } } });
  assert.deepEqual(await area.set({ a: 1, b: { c: [3] }, gone: undefined }), { b: { oldValue: { c: [2] }, newValue: { c: [3] } } });
  assert.deepEqual(await area.set({ a: 1 }), {});
});

test('a file area persists across loads, and a missing file is empty', async (t) => {
  const { createStorageArea } = await load;
  const path = join(await tempDir(t), 'storage', 'a1.json');
  const first = createStorageArea(path);
  assert.deepEqual(await first.get(null), {});
  await first.set({ trainingSettings: { range: 6 } });
  await first.set({ broadcastFilter: true });
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { trainingSettings: { range: 6 }, broadcastFilter: true });
  assert.deepEqual(await createStorageArea(path).get(null), { trainingSettings: { range: 6 }, broadcastFilter: true });
});

test('concurrent sets all land, in call order', async (t) => {
  const { createStorageArea } = await load;
  const path = join(await tempDir(t), 'a1.json');
  const area = createStorageArea(path);
  await Promise.all([area.set({ a: 1 }), area.set({ b: 2 }), area.set({ a: 3 })]);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { a: 3, b: 2 });
});

test('each account has its own file', async (t) => {
  const { createStorageArea } = await load;
  const dir = await tempDir(t);
  await createStorageArea(join(dir, 'a1.json')).set({ trainingSettings: 'one' });
  await createStorageArea(join(dir, 'a2.json')).set({ trainingSettings: 'two' });
  assert.deepEqual(await createStorageArea(join(dir, 'a1.json')).get(['trainingSettings']), { trainingSettings: 'one' });
});

test('an unreadable file throws instead of being replaced', async (t) => {
  const { createStorageArea } = await load;
  const path = join(await tempDir(t), 'a1.json');
  await writeFile(path, '{ not json');
  const area = createStorageArea(path);
  await assert.rejects(area.get(null), SyntaxError);
  await assert.rejects(area.set({ a: 1 }), SyntaxError);
  assert.equal(await readFile(path, 'utf8'), '{ not json');
});

test('remove outlasts a write in flight, deletes the file, and refuses later writes', async (t) => {
  const { createStorageArea } = await load;
  const path = join(await tempDir(t), 'account.json');
  const area = createStorageArea(path);
  await area.set({ a: 1 });
  // One write is already queued and one is still loading when remove starts. Neither brings the file back.
  const writing = area.set({ a: 2 });
  await new Promise(resolve => setImmediate(resolve));
  const loading = area.set({ a: 3 }).catch(error => error);
  await area.remove();
  await writing;
  assert.match((await loading).message, /removed/);
  await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' });
  await assert.rejects(area.set({ b: 2 }), /removed/);
  await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' });
  await createStorageArea().remove();
});
