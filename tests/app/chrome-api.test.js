const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/host/chrome-api.mjs');

// Stands in for main: evaluates code like executeJavaScript and keeps each storage area in memory.
function fakeBridge({ documentId = 'a1:1', url = 'https://h5.mongchiton.vn/choi/' } = {}) {
  const areas = { local: {}, session: {} };
  const calls = [];
  return {
    areas, calls, tabId: 7,
    url: async () => url,
    async run(request) {
      calls.push(request);
      if (request.documentId && request.documentId !== documentId) throw new Error('The game document changed.');
      return { documentId, result: await new Function(`return ${request.code}`)() };
    },
    async storageGet(area, keys) {
      const stored = areas[area];
      const wanted = keys ?? Object.keys(stored);
      return Object.fromEntries(wanted.filter(key => key in stored).map(key => [key, structuredClone(stored[key])]));
    },
    async storageSet(area, items) {
      Object.assign(areas[area], structuredClone(items));
    },
  };
}

test('the active tab is the account tab with the game URL', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge());
  assert.deepEqual(await api.tabs.query({ active: true, currentWindow: true }), [
    { id: 7, url: 'https://h5.mongchiton.vn/choi/', active: true },
  ]);
});

test('a self-contained page function and its arguments round-trip', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  function page(name, origin, settings) {
    return { name, origin, total: settings.values.reduce((sum, value) => sum + value, 0), quote: settings.quote };
  }
  const reply = await api.scripting.executeScript({
    target: { tabId: 7, documentIds: ['a1:1'] }, world: 'MAIN', func: page,
    args: ['start', 'https://h5.mongchiton.vn', { values: [1, 2, 3], quote: 'it\'s "quoted"\n' }],
  });
  assert.deepEqual(reply, [{
    documentId: 'a1:1',
    result: { name: 'start', origin: 'https://h5.mongchiton.vn', total: 6, quote: 'it\'s "quoted"\n' },
  }]);
  assert.equal(bridge.calls[0].documentId, 'a1:1');
});

test('an async page function resolves, and no target document means the current one', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const reply = await api.scripting.executeScript({ target: { tabId: 7 }, world: 'MAIN', func: async () => 'ready' });
  assert.deepEqual(reply, [{ documentId: 'a1:1', result: 'ready' }]);
  assert.equal(bridge.calls[0].documentId, undefined);
});

test('a document-ID mismatch rejects', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge({ documentId: 'a1:2' }));
  await assert.rejects(api.scripting.executeScript({
    target: { tabId: 7, documentIds: ['a1:1'] }, world: 'MAIN', func: () => true,
  }), /document changed/);
});

test('file injection rejects', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  await assert.rejects(
    api.scripting.executeScript({ target: { tabId: 7, documentIds: ['a1:1'] }, files: ['game/skill-notices.js'] }),
    { message: 'File injection is not available in the app yet.' },
  );
  assert.equal(bridge.calls.length, 0);
});

test('storage get accepts every Chrome key form', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  await api.storage.local.set({ settings: { mode: 'players' }, filter: false });

  assert.deepEqual(await api.storage.local.get('settings'), { settings: { mode: 'players' } });
  assert.deepEqual(await api.storage.local.get('missing'), {});
  assert.deepEqual(await api.storage.local.get(['settings', 'missing']), { settings: { mode: 'players' } });
  assert.deepEqual(await api.storage.local.get({ filter: true, missing: 3 }), { filter: false, missing: 3 });
  assert.deepEqual(await api.storage.local.get(null), { settings: { mode: 'players' }, filter: false });
  assert.deepEqual(await api.storage.local.get(), { settings: { mode: 'players' }, filter: false });
});

test('local and session storage are separate areas', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  await api.storage.session.set({ spot: { map: 3 } });
  assert.deepEqual(await api.storage.session.get('spot'), { spot: { map: 3 } });
  assert.deepEqual(await api.storage.local.get('spot'), {});
  assert.deepEqual(bridge.areas, { local: {}, session: { spot: { map: 3 } } });
});

test('site permissions are always granted', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge());
  assert.equal(await api.permissions.contains({ origins: ['https://h5.mongchiton.vn/*'] }), true);
  assert.equal(await api.permissions.request({ origins: ['https://h5.mongchiton.vn/*'] }), true);
});

test('hidden pages run at full speed, so page routines may start or go on there', async () => {
  const { createChromeApi } = await load;
  const { createPageAdapter } = await import('../../extension/game/page-adapter.mjs');
  const api = createChromeApi(fakeBridge());
  assert.equal(api.host.hiddenPagesRunFullSpeed, true);
  const target = { tabId: 7, documentId: 'a1:1', origin: 'https://h5.mongchiton.vn', characterId: 3 };
  const echo = (command, origin, characterId, runId, settings) => settings;
  assert.deepEqual(await createPageAdapter(api, echo, { leaseMs: 5 }).command(target, 'run', 'status', { a: 1 }),
    { a: 1, leaseMs: 5, runsHidden: true });
  // Chrome has no such flag.
  const chrome = { ...api, host: undefined };
  assert.deepEqual(await createPageAdapter(chrome, echo).command(target, 'run', 'status', { a: 1 }), { a: 1 });
});

test('a connected port disconnects on the next macrotask with lastError set', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge());
  const port = api.tabs.connect(7, { documentId: 'a1:1', name: 'mct-skill-notices' });
  port.onMessage.addListener(() => assert.fail('no message is expected'));
  const disconnected = new Promise(resolve => {
    port.onDisconnect.addListener(received => resolve({ received, lastError: api.runtime.lastError }));
  });
  let fired = false;
  disconnected.then(() => { fired = true; });
  await Promise.resolve();
  assert.equal(fired, false);

  const { received, lastError } = await disconnected;
  assert.equal(received, port);
  assert.deepEqual(lastError, { message: 'Not available in the app yet.' });
  assert.equal(api.runtime.lastError, undefined);
  assert.doesNotThrow(() => port.disconnect());
});
