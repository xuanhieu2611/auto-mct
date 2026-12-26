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

const later = fn => setImmediate(fn);
async function until(condition, rounds = 500) {
  for (let i = 0; i < rounds && !condition(); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(condition(), 'condition not met');
}
// Every test's accounts, so each test ends by stopping their routines.
const opened = [];
test.afterEach(() => {
  for (const host of new Set(opened.splice(0).map(entry => entry.host))) host.receive({ type: 'panel-gone' });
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
// and Võ công's auto-upgrade opens a port to the page and keeps what it hears. `created` lists each account's
// sessions in the order they were opened, so tests can read an account's progress whether or not it is shown.
function fakeModules() {
  const created = [];
  const apis = [];
  return {
    created,
    apis,
    dungeonById: id => (['lien-tram', 'thien-quan'].includes(id) ? { id } : null),
    missionById: id => (id === 'daily' ? { id } : null),
    RAISES: ['off', 'prize', 'top'],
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
        start: (chosen, loot, oneShot, bossSpacing, revive) => session.notify({ started: { id: chosen.id, loot, oneShot, bossSpacing, revive } }),
        startQueue: (loot, bossSpacing, revive) => session.notify({ started: { queue: session.snapshot().list ?? [], loot, bossSpacing, revive } }),
        saveList: list => session.notify({ list }),
        saveSettings: settings => session.notify({ settings }),
        stop() {},
        check() {},
      }));
      const mission = fakeSession({ phase: 'off', started: null }, session => ({
        start: (chosen, loot, raise) => session.notify({ started: { id: chosen.id, loot, raise } }),
        saveSettings: settings => session.notify({ settings }),
        stop() {},
      }));
      const skill = fakeSession({ notices: [], ended: null }, (session) => {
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
          check() {},
        };
      });
      const daily = fakeSession({ phase: 'off', started: null, settings: null, stops: 0 }, session => ({
        saveSettings: settings => session.notify({ settings }),
        start: (loot, bossSpacing, revive) => session.notify({ started: { loot, bossSpacing, revive } }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const gift = fakeSession({ phase: 'off', starts: 0, stops: 0 }, session => ({
        start: () => session.notify({ starts: session.snapshot().starts + 1 }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const pk = fakeSession({ phase: 'off', starts: 0, stops: 0, settings: null }, session => ({
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ starts: session.snapshot().starts + 1 }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const escort = fakeSession({ phase: 'off', starts: 0, stops: 0, settings: null }, session => ({
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ starts: session.snapshot().starts + 1 }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const assassin = fakeSession({ phase: 'off', starts: 0, stops: 0, settings: null }, session => ({
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ starts: session.snapshot().starts + 1 }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const arena = fakeSession({ phase: 'off', starts: 0, stops: 0, settings: null }, session => ({
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ starts: session.snapshot().starts + 1 }),
        stop: () => session.notify({ stops: session.snapshot().stops + 1 }),
      }));
      const graphics = fakeSession({ on: false, message: '', ends: 0 }, session => ({
        setOn: on => session.notify({ on }),
        end: () => session.notify({ ends: session.snapshot().ends + 1 }),
      }));
      const market = fakeSession({
        phase: 'off', message: '', settings: { items: [], buy: false, cap: { dong: null, tpoint: null }, floor: { dong: null, tpoint: null }, everyMinutes: 5 },
        rows: [], spent: { dong: 0, tpoint: 0 }, log: [], alert: null,
      }, session => ({
        busy: () => session.snapshot().phase !== 'off',
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ phase: 'on' }),
        stop: () => session.notify({ phase: 'off' }),
      }));
      const recovery = fakeSession({ phase: 'off', routine: null, message: '', link: 'online', alert: null }, session => ({
        busy: () => session.snapshot().phase !== 'off',
        stop: () => session.notify({ phase: 'off', message: 'stopped', link: 'online' }),
        close() {},
      }));
      const sessions = { training, pk, dungeon, mission, skill, escort, assassin, arena, gift, daily, graphics, market, recovery, pkKey: { close() { sessions.pkKey.closed = true; } } };
      created.push(sessions);
      apis.push(api);
      return sessions;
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
  // Per account, each running state main was told, in order.
  const running = new Map();
  // What main was told to mark on tabs and to notify of, in order.
  const news = [];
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
    running: (views, on) => running.set(views.accountId, [...(running.get(views.accountId) ?? []), on]),
    link: (views, state) => news.push([views.accountId, 'link', state]),
    alert: (views, message) => news.push([views.accountId, 'alert', message]),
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
    views.sessions = modules.created?.at(-1);
    views.api = modules.apis?.at(-1);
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
  // The latest snapshot the panel was sent for an account's session.
  const latest = (accountId, session) => panels.get(accountId).filter(message => message.type === 'update' && message.session === session).at(-1);
  const replyTo = (accountId, id) => panels.get(accountId).find(message => message.type === 'reply' && message.id === id);
  // An account's own session state, shown or not.
  const state = (accountId, session) => accounts.get(accountId)?.sessions[session].snapshot();
  return { host, link, addAccount, removeAccount, command, latest, replyTo, panels, state, running, news };
}

const ticks = (app, accountId) => app.state(accountId, 'training').ticks;

test('only the account the panel shows has its updates sent, and replies go out for any account', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  await settle();
  assert.deepEqual([...app.panels.values()].flat(), []);
  app.host.receive({ type: 'attach', accountId: 'a' });
  await settle();
  assert.deepEqual(app.panels.get('a').map(({ session }) => session), ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']);
  assert.deepEqual(app.latest('a', 'training').busy, { busy: false, trainingBusy: false, tripBusy: false });
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 3 && ticks(app, 'b') >= 3);
  assert.ok(app.latest('a', 'training').snapshot.ticks >= 1);
  assert.deepEqual(app.panels.get('b'), []);

  // The panel moves to B: B's latest snapshots, then only B's updates, while A goes on.
  app.host.receive({ type: 'attach', accountId: 'b' });
  await settle();
  const updatesFor = id => app.panels.get(id).filter(({ type }) => type === 'update').length;
  const sentForA = updatesFor('a');
  const aBefore = ticks(app, 'a');
  await until(() => ticks(app, 'a') >= aBefore + 5);
  assert.equal(updatesFor('a'), sentForA);
  assert.equal(app.latest('b', 'training').snapshot.phase, 'on');
  const stop = app.command('a', 'training', 'stop');
  await until(() => app.replyTo('a', stop));
  assert.equal(app.state('a', 'training').phase, 'off');
});

test('a hidden account tells main once that it changed, and again only after the panel showed it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  const changed = id => app.panels.get(id).filter(({ type }) => type === 'changed').length;
  app.command('a', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 3);
  assert.equal(changed('a'), 0, 'the panel never had it');
  for (const round of [1, 2]) {
    app.host.receive({ type: 'attach', accountId: 'a' });
    await settle();
    app.host.receive({ type: 'attach', accountId: 'b' });
    const before = ticks(app, 'a');
    await until(() => ticks(app, 'a') >= before + 5);
    assert.equal(changed('a'), round);
  }
  assert.equal(changed('b'), 0);
});

test('two accounts train independently, and a delayed reply reaches only the account that asked', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  app.addAccount('b');
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 3 && ticks(app, 'b') >= 3);
  assert.equal(app.state('a', 'training').phase, 'on');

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
  assert.equal(app.state('a', 'training').phase, 'on');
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
  await until(() => app.state('a', 'training').phase === 'off');
  assert.equal(app.state('a', 'training').message, 'The game document changed.');
  a.game.hold = null;
  const stoppedAt = ticks(app, 'a');
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(ticks(app, 'a'), stoppedAt);
  assert.equal(app.state('b', 'training').phase, 'on');
});

test('removing an account stops only its work', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  app.addAccount('b');
  app.host.receive({ type: 'attach', accountId: 'a' });
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  app.removeAccount('a');
  await until(() => a.sessions.training.snapshot().phase === 'off');
  const sentToA = app.panels.get('a').length;
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(app.state('b', 'training').phase, 'on');
  assert.equal(app.panels.get('a').length, sentToA);
});

test('accounts read each other\'s published state, and removing one leaves it unavailable without stopping the other', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  const b = app.addAccount('b');
  const { teamOf } = await import('../../extension/runner/team.mjs');
  const teamA = teamOf(a.api);
  const teamB = teamOf(b.api);
  assert.equal(teamA.available, true);
  teamA.publish({ name: 'Lan', server: 'S1', map: 'Tương Dương', party: 7, phase: 'leading' });
  teamB.publish({ name: 'Minh', server: 'S1', map: 'Tương Dương', party: 7, phase: 'joined' });
  assert.equal(teamA.read('Minh').phase, 'joined');
  assert.equal(teamB.read('Lan').phase, 'leading');
  // The panel shows b, and its commands still go to the account they name.
  app.host.receive({ type: 'attach', accountId: 'b' });
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  const gone = teamB.wait('Lan', state => state === null, { timeoutMs: 5000 });
  app.removeAccount('a');
  assert.deepEqual(await gone, { state: null });
  assert.equal(teamB.read('Lan'), null);
  const bBefore = ticks(app, 'b');
  await until(() => ticks(app, 'b') >= bBefore + 10);
  assert.equal(app.state('b', 'training').phase, 'on');
});

test('losing the panel stops every account\'s routines, and nothing starts again', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.host.receive({ type: 'attach', accountId: 'a' });
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  app.host.receive({ type: 'panel-gone' });
  await until(() => app.state('a', 'training').phase === 'off' && app.state('b', 'training').phase === 'off');
  const updates = () => app.panels.get('a').filter(({ type }) => type === 'update').length;
  const sent = updates();
  await settle();
  assert.equal(updates(), sent);
  app.host.receive({ type: 'attach', accountId: 'b' });
  await settle();
  assert.equal(app.latest('b', 'training').snapshot.phase, 'off');
  assert.equal(app.state('a', 'training').phase, 'off');
});

test('main hears whether each account runs, shown or not, and a Stop for one account stops only its routines', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.host.receive({ type: 'attach', accountId: 'a' });
  await settle();
  // An account starts stopped, which main already assumes, so nothing is said.
  assert.equal(app.running.size, 0);
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => ticks(app, 'a') >= 2 && ticks(app, 'b') >= 2);
  // Ticks change the snapshot many times, but main hears only the change in running.
  assert.deepEqual(app.running.get('a'), [true]);
  assert.deepEqual(app.running.get('b'), [true]);

  app.host.receive({ type: 'stop', accountId: 'b' });
  await until(() => app.state('b', 'training').phase === 'off');
  await until(() => app.running.get('b').length === 2);
  assert.deepEqual(app.running.get('b'), [true, false]);
  const aBefore = ticks(app, 'a');
  await until(() => ticks(app, 'a') >= aBefore + 10);
  assert.equal(app.state('a', 'training').phase, 'on');
  assert.deepEqual(app.running.get('a'), [true]);
  // A Stop for an account that isn't open does nothing.
  app.host.receive({ type: 'stop', accountId: 'zzz' });
  await settle();
  assert.equal(app.state('a', 'training').phase, 'on');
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
  await until(() => app.state('a', 'skill').notices.length && app.state('b', 'skill').notices.length);
  assert.deepEqual(app.state('a', 'skill').notices, ['for a']);
  assert.deepEqual(app.state('b', 'skill').notices, ['for b']);

  // A's page reloads: only A's port ends.
  a.ports.pageGone();
  await until(() => app.state('a', 'skill').ended);
  assert.equal(app.state('b', 'skill').ended, null);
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
    app.command('a', 'dungeon', 'start', ['lien-tram', null, 'false']),
    app.command('a', 'dungeon', 'start', ['lien-tram', null, true, 'true']),
    app.command('a', 'dungeon', 'start', ['lien-tram', null, true, false, 'true']),
    app.command('a', 'mission', 'start', ['monthly', null, false]),
    app.command('a', 'mission', 'start', ['daily', 'loot', false]),
    app.command('a', 'mission', 'start', ['daily', null, 'true']),
    app.command('a', 'mission', 'start', ['daily', null, true]),
  ];
  const accepted = app.command('a', 'dungeon', 'start', ['lien-tram', null, false, true, true]);
  const mission = app.command('a', 'mission', 'start', ['daily', null, 'prize']);
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.deepEqual(app.replyTo('a', accepted), { type: 'reply', id: accepted });
  assert.deepEqual(app.state('a', 'dungeon').started, { id: 'lien-tram', loot: null, oneShot: false, bossSpacing: true, revive: true });
  assert.deepEqual(app.replyTo('a', mission), { type: 'reply', id: mission });
  assert.deepEqual(app.state('a', 'mission').started, { id: 'daily', loot: null, raise: 'prize' });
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
  app.host.receive({ type: 'attach', accountId: 'a' });
  await settle();
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) assert.ok(app.latest('a', session).snapshot, session);
  assert.equal(app.latest('a', 'dungeon').busy.busy, false);
  const unknown = app.command('a', 'dungeon', 'start', ['nowhere', null]);
  const script = app.command('a', 'skill', 'eval', ['1']);
  await settle();
  assert.match(app.replyTo('a', unknown).error, /Unknown dungeon/);
  assert.match(app.replyTo('a', script).error, /Unknown command/);
});

test('the phó bản queue is saved and started through the relay, and malformed choices are refused', async () => {
  const app = await setup();
  app.addAccount('a');
  const refused = [
    app.command('a', 'dungeon', 'saveList', ['lien-tram']),
    app.command('a', 'dungeon', 'saveList', [['lien-tram']]),
    app.command('a', 'dungeon', 'saveList', [[{ id: 'lien-tram', oneShot: 'yes' }]]),
    app.command('a', 'dungeon', 'saveList', [[{ id: 'lien-tram', untilUsedUp: 1 }]]),
    app.command('a', 'dungeon', 'startQueue', ['loot']),
    app.command('a', 'dungeon', 'startQueue', [null, 'true']),
    app.command('a', 'dungeon', 'startQueue', [null, false, 'true']),
    app.command('a', 'dungeon', 'startList', [[{ id: 'lien-tram' }], null]),
  ];
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.match(app.replyTo('a', refused.at(-1)).error, /Unknown command/, 'the panel starts only the saved queue');
  assert.equal(app.state('a', 'dungeon').started, null, 'nothing is started');
  assert.equal(app.state('a', 'dungeon').list, undefined, 'nothing is saved');

  // Duplicates and Hết lượt go through; the session itself keeps only known phó bản.
  const queue = [
    { id: 'lien-tram', oneShot: true, untilUsedUp: true },
    { id: 'thien-quan', oneShot: false, untilUsedUp: false },
    { id: 'lien-tram', oneShot: false },
  ];
  const saved = app.command('a', 'dungeon', 'saveList', [queue]);
  const loot = { categories: ['money'] };
  const accepted = app.command('a', 'dungeon', 'startQueue', [loot, true, false]);
  await settle();
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', accepted), { type: 'reply', id: accepted });
  assert.deepEqual(app.state('a', 'dungeon').started, { queue, loot, bossSpacing: true, revive: false });
});

test('the Nhiệm vụ choices and Phó bản switches are saved through the relay, and malformed ones are refused', async () => {
  const app = await setup();
  app.addAccount('a');
  const refused = [
    app.command('a', 'mission', 'saveSettings', ['top']),
    app.command('a', 'mission', 'saveSettings', [null]),
    app.command('a', 'dungeon', 'saveSettings', [true]),
    app.command('a', 'dungeon', 'saveSettings', [[]]),
  ];
  const mission = app.command('a', 'mission', 'saveSettings', [{ raise: 'prize', skip: true }]);
  const dungeon = app.command('a', 'dungeon', 'saveSettings', [{ bossSpacing: true, revive: false }]);
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.deepEqual(app.replyTo('a', mission), { type: 'reply', id: mission });
  assert.deepEqual(app.replyTo('a', dungeon), { type: 'reply', id: dungeon });
  assert.deepEqual(app.state('a', 'mission').settings, { raise: 'prize', skip: true });
  assert.deepEqual(app.state('a', 'dungeon').settings, { bossSpacing: true, revive: false });
});

test('Hàng ngày is relayed with plain choices, its busy state reaches the panel, and losing the panel stops it first', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = [
    app.command('a', 'daily', 'start', ['loot']),
    app.command('a', 'daily', 'start', [null, 'true']),
    app.command('a', 'daily', 'start', [null, false, 'false']),
    app.command('a', 'daily', 'saveSettings', ['daily']),
    app.command('a', 'daily', 'eval', ['1']),
  ];
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.equal(app.state('a', 'daily').started, null);

  const loot = { categories: ['money'] };
  const settings = { on: { daily: true, train: true }, raise: 'top' };
  const saved = app.command('a', 'daily', 'saveSettings', [settings]);
  const started = app.command('a', 'daily', 'start', [loot, true, false]);
  await settle();
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.deepEqual(app.state('a', 'daily').settings, settings);
  assert.deepEqual(app.state('a', 'daily').started, { loot, bossSpacing: true, revive: false });
  assert.deepEqual(app.latest('a', 'daily').busy, { busy: false });
  assert.deepEqual(app.latest('a', 'daily').snapshot.started, { loot, bossSpacing: true, revive: false });

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'daily').stops, 1);
});

test('Vận tiêu is relayed with plain choices, its busy state reaches the panel, and losing the panel stops it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = app.command('a', 'escort', 'saveSettings', ['personal']);
  const saved = app.command('a', 'escort', 'saveSettings', [{ mode: 'guild', reward: 'Bồ Đề Đơn' }]);
  const started = app.command('a', 'escort', 'start', []);
  await settle();
  assert.ok(app.replyTo('a', refused)?.error);
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.deepEqual(app.state('a', 'escort').settings, { mode: 'guild', reward: 'Bồ Đề Đơn' });
  assert.equal(app.state('a', 'escort').starts, 1);
  assert.deepEqual(app.latest('a', 'escort').busy, { busy: false });

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'escort').stops, 1);
});

test('Thích Khách is relayed with plain choices, its busy state reaches the panel, and losing the panel stops it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = app.command('a', 'assassin', 'saveSettings', [true]);
  const saved = app.command('a', 'assassin', 'saveSettings', [{ rerollMap: true, extras: true, extraCount: 3 }]);
  const started = app.command('a', 'assassin', 'start', []);
  await settle();
  assert.ok(app.replyTo('a', refused)?.error);
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.deepEqual(app.state('a', 'assassin').settings, { rerollMap: true, extras: true, extraCount: 3 });
  assert.equal(app.state('a', 'assassin').starts, 1);
  assert.deepEqual(app.latest('a', 'assassin').busy, { busy: false });

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'assassin').stops, 1);
});

test('Tự PK is relayed with plain settings, its busy state reaches the panel, and losing the panel stops it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = [
    app.command('a', 'pk', 'saveSettings', ['wholeMap']),
    app.command('a', 'pk', 'run', ['window.vlcm']),
  ];
  const settings = { wholeMap: false, range: 12, jumpToPlayers: true };
  const saved = app.command('a', 'pk', 'saveSettings', [settings]);
  const started = app.command('a', 'pk', 'start', []);
  await settle();
  for (const id of refused) assert.ok(app.replyTo('a', id)?.error, `command ${id} was not refused`);
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.deepEqual(app.state('a', 'pk').settings, settings);
  assert.equal(app.state('a', 'pk').starts, 1);
  assert.deepEqual(app.latest('a', 'pk').busy, { busy: false });

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'pk').stops, 1);
});

test('Liên Đấu 3vs3 is relayed with plain choices, its busy state reaches the panel, and losing the panel stops it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = app.command('a', 'arena', 'saveSettings', [true]);
  const choices = { lead: true, loot: true };
  const saved = app.command('a', 'arena', 'saveSettings', [choices]);
  const started = app.command('a', 'arena', 'start', []);
  await settle();
  assert.ok(app.replyTo('a', refused)?.error);
  assert.deepEqual(app.replyTo('a', saved), { type: 'reply', id: saved });
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.deepEqual(app.state('a', 'arena').settings, choices);
  assert.equal(app.state('a', 'arena').starts, 1);
  assert.deepEqual(app.latest('a', 'arena').busy, { busy: false });

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'arena').stops, 1);
});

test('Nhận quà is relayed, its busy state reaches the panel, and losing the panel stops it', async () => {
  const app = await setup();
  app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = app.command('a', 'gift', 'eval', ['1']);
  const started = app.command('a', 'gift', 'start', []);
  await settle();
  assert.ok(app.replyTo('a', refused)?.error);
  assert.deepEqual(app.replyTo('a', started), { type: 'reply', id: started });
  assert.equal(app.state('a', 'gift').starts, 1);
  assert.deepEqual(app.latest('a', 'gift').busy, { busy: false });
  assert.equal(app.latest('a', 'gift').snapshot.starts, 1);

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'gift').stops, 1);
});

test('Đồ họa nhẹ is relayed with a checked switch, stays on without the panel, and ends with its account', async () => {
  const app = await setup();
  const { sessions } = app.addAccount('a');
  app.host.receive({ type: 'attach', accountId: 'a' });
  const refused = app.command('a', 'graphics', 'setOn', ['yes']);
  const turned = app.command('a', 'graphics', 'setOn', [true]);
  await settle();
  assert.ok(app.replyTo('a', refused)?.error);
  assert.deepEqual(app.replyTo('a', turned), { type: 'reply', id: turned });
  assert.equal(app.latest('a', 'graphics').snapshot.on, true);

  app.host.receive({ type: 'panel-gone' });
  await settle();
  assert.equal(app.state('a', 'graphics').ends, 0, 'losing the panel leaves the setting on');
  app.removeAccount('a');
  await settle();
  assert.equal(sessions.graphics.snapshot().ends, 1);
});

test('Kết nối lại marks its account, sends each piece of news once, keeps the account running, and stops first', async () => {
  const app = await setup();
  const { sessions } = app.addAccount('a');
  app.addAccount('b');
  app.host.receive({ type: 'attach', accountId: 'b' });
  await settle();
  const alert = { id: 1, message: 'Cần đăng nhập lại trong game.' };
  sessions.recovery.notify({ phase: 'waiting', link: 'login', alert });
  sessions.recovery.notify({ message: 'again' });
  await settle();
  assert.deepEqual(app.news, [['a', 'link', 'login'], ['a', 'alert', alert.message]]);
  assert.equal(app.running.get('a').at(-1), true);
  app.host.receive({ type: 'stop', accountId: 'a' });
  await settle();
  assert.equal(app.running.get('a').at(-1), false);
  assert.deepEqual(app.news.at(-1), ['a', 'link', 'online']);
});
