const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const load = import('../../app/extension-scripts.mjs');
const root = join(__dirname, '..', '..', 'extension');

test('the game preload exposes the API in the world and under the name injected files use', async () => {
  const { EXTENSION_WORLD, EXTENSION_API_KEY } = await load;
  const exposed = [];
  const ipcRenderer = { on() {}, send() {}, invoke: async () => ({}) };
  const contextBridge = { exposeInIsolatedWorld: (...args) => exposed.push(args) };
  vm.runInNewContext(readFileSync(join(__dirname, '..', '..', 'app', 'game', 'preload.cjs'), 'utf8'), {
    require: name => (name === 'electron' ? { contextBridge, ipcRenderer } : assert.fail(`required ${name}`)),
  });
  assert.equal(exposed.length, 1);
  const [world, key, api] = exposed[0];
  assert.equal(world, EXTENSION_WORLD);
  assert.equal(key, EXTENSION_API_KEY);
  assert.deepEqual(Object.keys(api), ['runtime', 'storage']);
});

test('an injected file sees the exposed API as chrome, and not the world\'s own', async () => {
  const { EXTENSION_API_KEY, loadExtensionScripts } = await load;
  const [script] = await loadExtensionScripts(root, ['game/skill-notices.js']);
  assert.equal(script.url, 'mct://panel/game/skill-notices.js');
  let listener;
  const context = { chrome: { builtIn: true }, [EXTENSION_API_KEY]: { runtime: { onConnect: { addListener: fn => { listener = fn; } } } } };
  vm.runInNewContext(script.code, context);
  assert.equal(typeof listener, 'function');
  assert.equal(context.__mctSkillNoticeObserver, true);
});

test('several files load in order', async () => {
  const { loadExtensionScripts } = await load;
  const scripts = await loadExtensionScripts(root, ['game/broadcast-filter.js', 'game/skill-notices.js']);
  assert.deepEqual(scripts.map(({ url }) => url), ['mct://panel/game/broadcast-filter.js', 'mct://panel/game/skill-notices.js']);
});

test('only readable .js files under the extension load', async () => {
  const { loadExtensionScripts } = await load;
  for (const files of [[], 'game/skill-notices.js', null]) await assert.rejects(loadExtensionScripts(root, files), /No files/);
  for (const file of ['game/missing.js', 'manifest.json', '../app/main.mjs', '../app/game/preload.cjs', '/etc/hosts.js', 'game/../game/skill-notices.js', 7]) {
    await assert.rejects(loadExtensionScripts(root, ['game/skill-notices.js', file]), { message: `Could not load file: '${file}'.` });
  }
});
