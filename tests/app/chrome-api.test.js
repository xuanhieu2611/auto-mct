const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/host/chrome-api.mjs');

// Stands in for main: evaluates code like executeJavaScript, records file injections and port traffic,
// and keeps each storage area in memory. portEvent(event) delivers an event from main to the panel.
// Each document has its own global object, as each page load does. navigate() starts a new document.
function fakeBridge({ documentId = 'a1:1', url = 'https://h5.mongchiton.vn/choi/' } = {}) {
  const areas = { local: {}, session: {} };
  const calls = [];
  const sent = [];
  const globals = new Map();
  let onPort;
  return {
    areas, calls, sent, tabId: 7,
    get documentId() { return documentId; },
    navigate(next) { documentId = next; },
    portEvent: event => onPort(event),
    url: async () => url,
    async run(request) {
      calls.push(request);
      if (request.documentId && request.documentId !== documentId) throw new Error('The game document changed.');
      if (!globals.has(documentId)) globals.set(documentId, {});
      return { documentId, result: await new Function('globalThis', `return ${request.code}`)(globals.get(documentId)) };
    },
    async inject(request) {
      calls.push(request);
      if (request.documentId && request.documentId !== documentId) throw new Error('The game document changed.');
      return { documentId, result: undefined };
    },
    connect: request => sent.push(['connect', request]),
    postMessage: (portId, message) => sent.push(['message', portId, message]),
    disconnect: portId => sent.push(['disconnect', portId]),
    onPort: (listener) => { onPort = listener; },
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

test('a page function is installed once per document, and later calls only name it', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  // A large self-contained function, like the game pages.
  const page = new Function('command', 'runId', `/* ${'x'.repeat(20000)} */ return command + ' ' + runId;`);
  const call = (args, documentIds = ['a1:1']) => api.scripting.executeScript({ target: { tabId: 7, documentIds }, world: 'MAIN', func: page, args });
  assert.deepEqual(await call(['start', 'r1']), [{ documentId: 'a1:1', result: 'start r1' }]);
  assert.deepEqual(await call(['status', 'r1']), [{ documentId: 'a1:1', result: 'status r1' }]);
  assert.deepEqual(await call(['status', 'r1']), [{ documentId: 'a1:1', result: 'status r1' }]);
  const codes = bridge.calls.map(({ code }) => code);
  // Missing, install, then the start; the two status checks are one short source.
  assert.equal(codes.length, 5);
  assert.ok(codes[1].includes(page.toString()));
  for (const index of [0, 2, 3, 4]) assert.ok(codes[index].length < 300, codes[index]);
  assert.equal(codes[3], codes[4]);
  assert.ok(bridge.calls.every(({ documentId }) => documentId === 'a1:1'));
});

test('a new document gets the function again', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const page = value => value * 2;
  const call = () => api.scripting.executeScript({ target: { tabId: 7 }, world: 'MAIN', func: page, args: [21] });
  assert.deepEqual(await call(), [{ documentId: 'a1:1', result: 42 }]);
  bridge.navigate('a1:2');
  assert.deepEqual(await call(), [{ documentId: 'a1:2', result: 42 }]);
  assert.equal(bridge.calls.length, 6);
  assert.deepEqual(bridge.calls.slice(3).map(({ documentId }) => documentId), [undefined, 'a1:2', 'a1:2']);
});

test('functions with the same name but different code are kept apart', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge());
  const first = [function page() { return 'first'; }][0];
  const second = [function page() { return 'second!'; }][0];
  const run = func => api.scripting.executeScript({ target: { tabId: 7 }, world: 'MAIN', func });
  assert.equal((await run(first))[0].result, 'first');
  assert.equal((await run(second))[0].result, 'second!');
  assert.equal((await run(first))[0].result, 'first');
});

test('installing stays in the document the call found, and a change in between rejects', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const run = bridge.run.bind(bridge);
  bridge.run = async (request) => {
    const reply = await run(request);
    if (bridge.calls.length === 1) bridge.navigate('a1:2');
    return reply;
  };
  await assert.rejects(api.scripting.executeScript({ target: { tabId: 7 }, world: 'MAIN', func: () => true }), /document changed/);
  assert.deepEqual(bridge.calls.map(({ documentId }) => documentId), [undefined, 'a1:1']);
});

test('a document-ID mismatch rejects', async () => {
  const { createChromeApi } = await load;
  const api = createChromeApi(fakeBridge({ documentId: 'a1:2' }));
  await assert.rejects(api.scripting.executeScript({
    target: { tabId: 7, documentIds: ['a1:1'] }, world: 'MAIN', func: () => true,
  }), /document changed/);
});

test('extension files go to main with the target document, which must be current', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const reply = await api.scripting.executeScript({ target: { tabId: 7, documentIds: ['a1:1'] }, files: ['game/skill-notices.js'] });
  assert.deepEqual(reply, [{ documentId: 'a1:1', result: undefined }]);
  assert.deepEqual(bridge.calls, [{ files: ['game/skill-notices.js'], documentId: 'a1:1' }]);
  await assert.rejects(api.scripting.executeScript({ target: { tabId: 7, documentIds: ['a1:0'] }, files: ['x.js'] }), /document changed/);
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

test('a port goes to main, and messages flow both ways until either side disconnects', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const first = api.tabs.connect(7, { documentId: 'a1:1', name: 'mct-skill-notices' });
  const second = api.tabs.connect(7, { name: 'other' });
  assert.equal(first.name, 'mct-skill-notices');
  const received = [];
  first.onMessage.addListener(message => received.push(['first', message]));
  second.onMessage.addListener(message => received.push(['second', message]));
  first.postMessage({ type: 'hello' });
  bridge.portEvent({ type: 'message', portId: 1, message: { type: 'ready' } });
  bridge.portEvent({ type: 'message', portId: 2, message: { type: 'notice', name: 'A' } });
  assert.deepEqual(received, [['first', { type: 'ready' }], ['second', { type: 'notice', name: 'A' }]]);

  // Disconnecting tells only the other side, once, and the port is then unusable.
  first.onDisconnect.addListener(() => assert.fail('the side that disconnects is not told'));
  first.disconnect();
  first.disconnect();
  assert.throws(() => first.postMessage({}), /disconnected port/);
  bridge.portEvent({ type: 'message', portId: 1, message: { type: 'late' } });
  assert.equal(received.length, 2);
  assert.deepEqual(bridge.sent, [
    ['connect', { portId: 1, documentId: 'a1:1', name: 'mct-skill-notices' }],
    ['connect', { portId: 2, documentId: undefined, name: 'other' }],
    ['message', 1, { type: 'hello' }],
    ['disconnect', 1],
  ]);
});

test('the page ending a port fires onDisconnect with lastError only while it runs', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const refused = api.tabs.connect(7, { name: 'x' });
  const ended = api.tabs.connect(7, { name: 'x' });
  const seen = [];
  refused.onDisconnect.addListener(port => seen.push([port === refused, api.runtime.lastError]));
  ended.onDisconnect.addListener(port => seen.push([port === ended, api.runtime.lastError]));
  bridge.portEvent({ type: 'disconnect', portId: 1, error: 'Could not establish connection. Receiving end does not exist.' });
  bridge.portEvent({ type: 'disconnect', portId: 2 });
  bridge.portEvent({ type: 'disconnect', portId: 2 });
  assert.deepEqual(seen, [
    [true, { message: 'Could not establish connection. Receiving end does not exist.' }],
    [true, undefined],
  ]);
  assert.equal(api.runtime.lastError, undefined);
  assert.throws(() => ended.postMessage({}), /disconnected port/);
  assert.doesNotThrow(() => ended.disconnect());
  assert.equal(bridge.sent.filter(([kind]) => kind === 'disconnect').length, 0);
});

test('a port to another tab ends on the next macrotask with lastError set', async () => {
  const { createChromeApi } = await load;
  const bridge = fakeBridge();
  const api = createChromeApi(bridge);
  const port = api.tabs.connect(8, { name: 'x' });
  const disconnected = new Promise(resolve => {
    port.onDisconnect.addListener(received => resolve({ received, lastError: api.runtime.lastError }));
  });
  let fired = false;
  disconnected.then(() => { fired = true; });
  await Promise.resolve();
  assert.equal(fired, false);
  const { received, lastError } = await disconnected;
  assert.equal(received, port);
  assert.deepEqual(lastError, { message: 'Could not establish connection. Receiving end does not exist.' });
  assert.equal(api.runtime.lastError, undefined);
  assert.deepEqual(bridge.sent, []);
});
