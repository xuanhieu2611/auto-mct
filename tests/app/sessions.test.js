// The desktop session host and main's side of it, end to end without Electron: app/sessions.mjs joined to
// app/session-link.mjs, each account's document IDs and port relay, and fake game views, with every message
// structured-cloned and delivered later, as between processes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');

const loadSessions = import('../../app/sessions.mjs');
const loadLink = import('../../app/session-link.mjs');
const loadDocuments = import('../../app/documents.mjs');
const loadPorts = import('../../app/ports.mjs');
const loadProxy = import('../../app/host/session-proxy.mjs');

const later = fn => setImmediate(fn);
async function until(condition, rounds = 500) {
  for (let i = 0; i < rounds && !condition(); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(condition(), 'condition not met');
}
// Every test's accounts, so each test ends by stopping their routines.
const opened = [];
test.afterEach(() => {
  for (const { host, accountId } of opened.splice(0)) host.receive({ type: 'panel-gone', accountId });
});
const settle = async (rounds = 20) => { for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve)); };

function fakeSession(initial, methods = {}) {
  const listeners = new Set();
  let snap = initial;
  const session = {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify(patch) {
      snap = { ...snap, ...patch };
      for (const listener of listeners) listener(snap);
    },
    busy: () => false,
  };
  return Object.assign(session, methods(session) ?? {});
}

// Sessions that only use `api`: Tự Đánh counts ticks, each one a page call bound to the document it started on,
// and Võ công's auto-upgrade opens a port to the page and keeps what it hears.
function fakeModules() {
  return {
    dungeonById: id => (id === 'lien-tram' ? { id } : null),
    createAccountSessions(api) {
      const training = fakeSession({ phase: 'off', ticks: 0, message: '' }, (session) => {
        let run = null;
        return {
          trainingBusy: () => session.snapshot().phase !== 'off',
          tripBusy: () => false,
          busy: () => session.snapshot().phase !== 'off',
          saveSettings: async () => {},
          async start() {
            if (run) return;
            const own = run = {};
            session.notify({ phase: 'on' });
            let documentId;
            while (run === own) {
              try {
                const [reply] = await api.scripting.executeScript({
                  target: { tabId: 0, documentIds: documentId ? [documentId] : undefined }, world: 'MAIN',
                  func: ticks => ticks + 1, args: [session.snapshot().ticks],
                });
                documentId ??= reply.documentId;
                if (run === own) session.notify({ ticks: reply.result });
              } catch (error) {
                if (run === own) run = null;
                session.notify({ phase: 'off', message: error.message });
              }
            }
          },
          stop() {
            run = null;
            session.notify({ phase: 'off', message: 'stopped' });
          },
          approveTrip() {},
          stopTrip() {},
        };
      });
      const dungeon = fakeSession({ phase: 'off', started: null }, session => ({
        start: (chosen, loot) => session.notify({ started: { id: chosen.id, loot } }),
        stop() {},
        check() {},
      }));
      const skill = fakeSession({ notices: [], plan: null, upgrading: false, ended: null }, (session) => {
        let port = null;
        return {
          async setAuto(on) {
            if (!on) return;
            const [tab] = await api.tabs.query({});
            port = api.tabs.connect(tab.id, { name: 'mct-skill-notices' });
            port.onMessage.addListener(message => session.notify({ notices: [...session.snapshot().notices, message.name] }));
            port.onDisconnect.addListener(() => session.notify({ ended: 'disconnected' }));
          },
          stopAuto() {
            port?.disconnect();
            port = null;
          },
          check() {}, select() {}, prepare() {}, approve() {}, cancel() {},
        };
      });
      return { training, dungeon, skill };
    },
  };
}

async function setup(modules = fakeModules()) {
  const { createSessionHost } = await loadSessions;
  const { createSessionLink } = await loadLink;
  const { createDocumentIds } = await loadDocuments;
  const { createPortRelay } = await loadPorts;
  const accounts = new Map();
  const panels = new Map();
  let link;
  const host = createSessionHost({
    modules,
    post: (message) => {
      const copy = structuredClone(message);
      later(() => link.receive(copy));
    },
  });
  link = createSessionLink({
    viewsOf: id => accounts.get(id),
    post: (message) => {
      const copy = structuredClone(message);
      later(() => host.receive(copy));
    },
    url: () => 'https://h5.mongchiton.vn/choi/',
    run: (views, code) => views.game.run(code),
    inject: async () => undefined,
    storage: { get: async () => ({}), set: async () => {} },
    toPanel: (views, message) => panels.get(views.accountId).push(message),
  });
  let nextId = 1;
  let nextTabId = 1;
  function addAccount(accountId) {
    const documents = createDocumentIds(accountId);
    documents.navigated();
    // `hold` delays the page's replies until it settles.
    const game = {
      sent: [],
      hold: null,
      async run(code) {
        if (game.hold) await game.hold;
        return new Function(`return ${code}`)();
      },
    };
    const views = { accountId, documents, game };
    views.ports = createPortRelay({
      documents,
      toHost: (...event) => link.portToHost(accountId, ...event),
      toGame: (...message) => game.sent.push(message),
    });
    accounts.set(accountId, views);
    panels.set(accountId, []);
    host.receive({ type: 'open', accountId, tabId: nextTabId++ });
    opened.push({ host, accountId });
    return views;
  }
  // What main does when an account is removed.
  function removeAccount(accountId) {
    const views = accounts.get(accountId);
    accounts.delete(accountId);
    views.documents.navigated();
    views.ports.pageGone();
    host.receive({ type: 'close', accountId });
  }
  const command = (accountId, session, action, args = []) => {
    const id = nextId++;
    host.receive({ type: 'command', accountId, id, session, action, args });
    return id;
  };
  // The latest snapshot the account's panel was sent for a session.
  const latest = (accountId, session) => panels.get(accountId).filter(message => message.type === 'update' && message.session === session).at(-1);
  const replyTo = (accountId, id) => panels.get(accountId).find(message => message.type === 'reply' && message.id === id);
  return { host, link, addAccount, removeAccount, command, latest, replyTo, panels };
}

const ticks = (app, accountId) => app.latest(accountId, 'training')?.snapshot.ticks ?? 0;

test('opening an account sends its panel every session, and only that panel', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  await settle();
  for (const id of ['a', 'b']) {
    assert.deepEqual(app.panels.get(id).map(({ session }) => session), ['training', 'dungeon', 'skill']);
  }
  assert.deepEqual(app.latest('a', 'training').busy, { busy: false, trainingBusy: false, tripBusy: false });
  app.host.receive({ type: 'attach', accountId: 'a' });
  await settle();
  assert.equal(app.panels.get('a').length, 6);
  assert.equal(app.panels.get('b').length, 3);
});

test('two accounts train independently, and a delayed reply reaches only the account that asked', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  app.addAccount('b');
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 3 && ticks(app, 'b') >= 3);
  assert.equal(app.latest('a', 'training').busy.trainingBusy, true);

  let release;
  a.game.hold = new Promise((resolve) => { release = resolve; });
  await settle();
  const heldAt = ticks(app, 'a');
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(ticks(app, 'a'), heldAt);
  a.game.hold = null;
  release();
  await until(() => ticks(app, 'a') > heldAt);
  assert.equal(app.latest('a', 'training').snapshot.phase, 'on');
});

test('a reloaded page refuses work aimed at the old one, even a reply on its way, and the other account goes on', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  app.addAccount('b');
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  a.game.hold = new Promise(() => {});
  await settle();
  // What main does on did-navigate.
  a.documents.navigated();
  a.ports.pageGone();
  await until(() => app.latest('a', 'training').snapshot.phase === 'off');
  assert.equal(app.latest('a', 'training').snapshot.message, 'The game document changed.');
  a.game.hold = null;
  const stoppedAt = ticks(app, 'a');
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(ticks(app, 'a'), stoppedAt);
  assert.equal(app.latest('b', 'training').snapshot.phase, 'on');
});

test('removing an account stops only its work', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  const sentToA = app.panels.get('a').length;
  app.removeAccount('a');
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(app.latest('b', 'training').snapshot.phase, 'on');
  assert.equal(app.panels.get('a').length, sentToA);
});

test('losing a panel stops its account\'s routines, not the other account\'s, and nothing starts again', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  app.host.receive({ type: 'panel-gone', accountId: 'a' });
  await until(() => app.latest('a', 'training').snapshot.phase === 'off');
  app.host.receive({ type: 'attach', accountId: 'a' });
  await settle();
  assert.equal(app.latest('a', 'training').snapshot.phase, 'off');
  assert.equal(app.latest('b', 'training').snapshot.phase, 'on');
});

test('the same port number on two accounts reaches only its own page and session', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  const b = app.addAccount('b');
  app.command('a', 'skill', 'setAuto', [true]);
  app.command('b', 'skill', 'setAuto', [true]);
  await until(() => a.game.sent.length && b.game.sent.length);
  assert.deepEqual(a.game.sent, [['port:connect', { portId: 1, name: 'mct-skill-notices' }]]);
  assert.deepEqual(b.game.sent, [['port:connect', { portId: 1, name: 'mct-skill-notices' }]]);
  a.ports.gameMessage(1, { type: 'notice', name: 'for a' });
  b.ports.gameMessage(1, { type: 'notice', name: 'for b' });
  await until(() => app.latest('a', 'skill').snapshot.notices.length && app.latest('b', 'skill').snapshot.notices.length);
  assert.deepEqual(app.latest('a', 'skill').snapshot.notices, ['for a']);
  assert.deepEqual(app.latest('b', 'skill').snapshot.notices, ['for b']);

  // A's page reloads: only A's port ends.
  a.ports.pageGone();
  await until(() => app.latest('a', 'skill').snapshot.ended);
  assert.equal(app.latest('b', 'skill').snapshot.ended, null);
  app.command('b', 'skill', 'stopAuto');
  await until(() => b.game.sent.length === 2);
  assert.deepEqual(b.game.sent[1], ['port:disconnect', 1]);
  assert.equal(a.game.sent.length, 1);
});

test('commands are a fixed list of actions with plain arguments, never script text', async () => {
  const app = await setup();
  app.addAccount('a');
  const refused = [
    app.command('a', 'training', 'run', ['window.vlcm']),
    app.command('a', 'training', 'constructor'),
    app.command('a', '__proto__', 'toString'),
    app.command('a', 'training', 'start', ['() => 1']),
    app.command('a', 'dungeon', 'start', ['nowhere', null]),
  ];
  const accepted = app.command('a', 'dungeon', 'start', ['lien-tram', null]);
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.deepEqual(app.replyTo('a', accepted), { type: 'reply', id: accepted });
  assert.deepEqual(app.latest('a', 'dungeon').snapshot.started, { id: 'lien-tram', loot: null });
  // An unknown account or a removed one gets nothing.
  app.command('zzz', 'training', 'stop');
});

test('calls for an account that is gone are refused rather than redirected', async () => {
  const { createSessionLink } = await loadLink;
  const posted = [];
  const link = createSessionLink({ viewsOf: () => undefined, post: message => posted.push(message) });
  link.receive({ type: 'call', callId: 4, accountId: 'a', method: 'run', args: [{ code: '1' }] });
  link.receive({ type: 'port-connect', accountId: 'a', portId: 1, name: 'x' });
  await settle();
  assert.deepEqual(posted, [
    { type: 'reply', callId: 4, error: 'No account a.' },
    { type: 'port', accountId: 'a', event: { type: 'disconnect', portId: 1, error: 'Could not establish connection. Receiving end does not exist.' } },
  ]);
});

test('the real sessions build for an account and their snapshots cross a process boundary', async () => {
  const { loadSessionModules } = await loadSessions;
  const modules = await loadSessionModules(join(__dirname, '..', '..', 'extension'));
  const app = await setup(modules);
  app.addAccount('a');
  await settle();
  for (const session of ['training', 'dungeon', 'skill']) assert.ok(app.latest('a', session).snapshot, session);
  assert.equal(app.latest('a', 'dungeon').busy.busy, false);
  const unknown = app.command('a', 'dungeon', 'start', ['nowhere', null]);
  const script = app.command('a', 'skill', 'eval', ['1']);
  await settle();
  assert.match(app.replyTo('a', unknown).error, /Unknown dungeon/);
  assert.match(app.replyTo('a', script).error, /Unknown command/);
});

test('a panel\'s stand-ins show what the host sent and resolve a command after the updates it caused', async () => {
  const { connectSessions } = await loadProxy;
  let listener;
  const sent = [];
  const bridge = {
    attachSessions: () => sent.push('attach'),
    sessionCommand: command => sent.push(command),
    onSession: (fn) => { listener = fn; },
  };
  let resolved = null;
  const connecting = connectSessions(bridge).then((sessions) => { resolved = sessions; });
  assert.deepEqual(sent, ['attach']);
  listener({ type: 'update', session: 'training', snapshot: { phase: 'off' }, busy: { busy: false, trainingBusy: false, tripBusy: false } });
  listener({ type: 'update', session: 'dungeon', snapshot: { phase: 'off' }, busy: { busy: false } });
  await settle(2);
  assert.equal(resolved, null);
  listener({ type: 'update', session: 'skill', snapshot: { plan: null }, busy: { busy: false } });
  await connecting;
  const { training, dungeon, skill } = resolved;

  const seen = [];
  training.subscribe(snapshot => seen.push(snapshot.phase));
  const starting = training.start({ range: 20 });
  assert.deepEqual(sent[1], { id: 1, session: 'training', action: 'start', args: [{ range: 20 }] });
  listener({ type: 'update', session: 'training', snapshot: { phase: 'on' }, busy: { busy: true, trainingBusy: true, tripBusy: false } });
  listener({ type: 'reply', id: 1 });
  await starting;
  assert.deepEqual(seen, ['on']);
  assert.equal(training.busy(), true);
  assert.equal(training.tripBusy(), false);
  assert.deepEqual(training.snapshot(), { phase: 'on' });

  const entering = dungeon.start({ id: 'lien-tram', name: 'Liên Trảm' }, null);
  assert.deepEqual(sent[2], { id: 2, session: 'dungeon', action: 'start', args: ['lien-tram', null] });
  const failing = skill.prepare(false);
  const waiting = skill.approve();
  listener({ type: 'reply', id: 3, error: 'nope' });
  await assert.rejects(failing, /nope/);
  listener({ type: 'host-gone' });
  await assert.rejects(waiting, /session host stopped/);
  await assert.rejects(entering, /session host stopped/);
});
