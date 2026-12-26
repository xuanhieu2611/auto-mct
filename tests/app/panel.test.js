// The window's one panel, end to end without Electron: the session host (app/sessions.mjs) joined to main's session
// link and panel link (app/panel-link.mjs) and to the panel's own stand-ins (app/host/session-proxy.mjs), with every
// message structured-cloned and delivered later, as between processes. Main's selection is panelLink.show().
const test = require('node:test');
const assert = require('node:assert/strict');

const loadSessions = import('../../app/sessions.mjs');
const loadLink = import('../../app/session-link.mjs');
const loadPanelLink = import('../../app/panel-link.mjs');
const loadDocuments = import('../../app/documents.mjs');
const loadPorts = import('../../app/ports.mjs');
const loadProxy = import('../../app/host/session-proxy.mjs');

const later = fn => setImmediate(fn);
const settle = async (rounds = 20) => { for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve)); };
async function until(condition, rounds = 500) {
  for (let i = 0; i < rounds && !condition(); i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(condition(), 'condition not met');
}
const hosts = [];
test.afterEach(() => {
  for (const host of hosts.splice(0)) host.receive({ type: 'panel-gone' });
});

function fakeSession(initial, methods) {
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
  };
  return Object.assign(session, methods(session));
}

// Tự Đánh loads its account's saved settings, notes a log line, and ticks through page calls bound to its document.
// It holds a return trip quote, and counts approvals. Võ công's auto-upgrade holds a notice port to the page.
function fakeModules() {
  const created = [];
  return {
    created,
    dungeonById: id => (id === 'lien-tram' ? { id } : null),
    missionById: () => null,
    RAISES: [],
    createAccountSessions(api) {
      const training = fakeSession({ settings: null, phase: 'off', ticks: 0, events: [], quote: { cost: 100 }, approvals: 0 }, (session) => {
        let run = null;
        void api.storage.local.get('trainingSettings').then(({ trainingSettings }) => session.notify({
          settings: trainingSettings, events: [`log of ${trainingSettings.name}`],
        }));
        return {
          busy: () => session.snapshot().phase !== 'off',
          trainingBusy: () => session.snapshot().phase !== 'off',
          tripBusy: () => false,
          async saveSettings(settings) {
            await api.storage.local.set({ trainingSettings: settings });
            session.notify({ settings });
          },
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
            session.notify({ phase: 'off' });
          },
          approveTrip() {
            session.notify({ approvals: session.snapshot().approvals + 1, quote: null });
          },
          stopTrip() {},
        };
      });
      const dungeon = fakeSession({ phase: 'off', started: null }, session => ({
        busy: () => false, start() {}, stop() {}, check() {},
        saveList: list => session.notify({ list }),
        saveSettings: settings => session.notify({ settings }),
        startQueue: (loot, bossSpacing, revive) => session.notify({ started: { queue: session.snapshot().list, loot, bossSpacing, revive } }),
      }));
      const mission = fakeSession({ phase: 'off' }, session => ({
        busy: () => false, start() {}, stop() {}, saveSettings: settings => session.notify({ settings }),
      }));
      const skill = fakeSession({ notices: 0, ended: false }, (session) => {
        let port = null;
        return {
          busy: () => false,
          async setAuto(on) {
            if (!on) return;
            const [tab] = await api.tabs.query({});
            port = api.tabs.connect(tab.id, { name: 'mct-skill-notices' });
            port.onMessage.addListener(() => session.notify({ notices: session.snapshot().notices + 1 }));
            port.onDisconnect.addListener(() => session.notify({ ended: true }));
          },
          stopAuto() {
            port?.disconnect();
            port = null;
          },
          check() {},
        };
      });
      const daily = fakeSession({ phase: 'off', started: null }, session => ({
        busy: () => session.snapshot().phase !== 'off',
        saveSettings() {},
        start: (loot, bossSpacing, revive) => session.notify({ phase: 'on', started: { loot, bossSpacing, revive } }),
        stop: () => session.notify({ phase: 'off' }),
      }));
      const gift = fakeSession({ phase: 'off' }, () => ({ busy: () => false, start() {}, stop() {} }));
      const pk = fakeSession({ phase: 'off', settings: { wholeMap: true, range: 20 } }, session => ({
        busy: () => session.snapshot().phase !== 'off',
        saveSettings: settings => session.notify({ settings }),
        start: () => session.notify({ phase: 'on' }),
        stop: () => session.notify({ phase: 'off' }),
      }));
      const escort = fakeSession({ phase: 'off', settings: { mode: 'personal', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', reward: '', peaceOnly: false } },
        () => ({ busy: () => false, saveSettings() {}, start() {}, stop() {} }));
      const assassin = fakeSession({ phase: 'off', settings: { rerollMap: false, rerollDeaths: false, extras: false, extraCount: 1 } },
        () => ({ busy: () => false, saveSettings() {}, start() {}, stop() {} }));
      const arena = fakeSession({
        phase: 'off', available: true,
        settings: { lead: false, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: false, sort: false, stopAtLimit: true },
      }, () => ({ busy: () => false, saveSettings() {}, start() {}, stop() {} }));
      const graphics = fakeSession({ on: false, message: '' }, session => ({ busy: () => false, setOn: on => session.notify({ on }), end() {} }));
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
      return sessions;
    },
  };
}

async function setup() {
  const { createSessionHost } = await loadSessions;
  const { createSessionLink } = await loadLink;
  const { createPanelLink } = await loadPanelLink;
  const { createDocumentIds } = await loadDocuments;
  const { createPortRelay } = await loadPorts;
  const { connectPanel } = await loadProxy;
  const modules = fakeModules();
  const accounts = new Map();
  const send = (fn, message) => {
    const copy = structuredClone(message);
    later(() => fn(copy));
  };
  let link;
  let panelLink;
  const host = createSessionHost({ modules, post: message => send(m => link.receive(m), message) });
  hosts.push(host);
  link = createSessionLink({
    viewsOf: id => accounts.get(id),
    post: message => send(m => host.receive(m), message),
    url: () => 'https://h5.mongchiton.vn/choi/',
    run: (views, code) => views.game.run(code),
    inject: async () => undefined,
    storage: {
      get: async views => ({ trainingSettings: views.saved }),
      set: async (views, area, { trainingSettings }) => { views.saved = trainingSettings; },
    },
    toPanel: (views, message) => panelLink.fromHost(views.accountId, message),
    running: () => {},
  });
  let toPanel;
  // While `held` is a list, what main's panel link sends the session host waits in it.
  let held = null;
  panelLink = createPanelLink({
    hasAccount: id => accounts.has(id),
    toHost: (message) => {
      if (held) held.push(message);
      else send(m => host.receive(m), message);
    },
    toPanel: message => send(m => toPanel(m), message),
  });
  const holdHost = () => { held = []; };
  const releaseHost = () => {
    for (const message of held.splice(0)) send(m => host.receive(m), message);
    held = null;
  };

  // The panel: what it blanked for and what it rendered, in order. `shown` is the latest rendering.
  const panel = { loads: [], renders: [], shown: null };
  connectPanel({
    ready: () => later(() => panelLink.ready()),
    sessionCommand: command => send(m => panelLink.command(m), command),
    onMessage: (listener) => { toPanel = listener; },
  }, {
    loading: (accountId) => {
      panel.loads.push(accountId);
      panel.shown = null;
    },
    show: ({ accountId, sessions }) => {
      const rendering = { accountId, sessions, seen: [] };
      sessions.training.subscribe(snapshot => rendering.seen.push(snapshot));
      rendering.seen.push(sessions.training.snapshot());
      panel.renders.push(rendering);
      panel.shown = rendering;
    },
  });

  let nextTabId = 1;
  function addAccount(accountId) {
    const documents = createDocumentIds(accountId);
    documents.navigated();
    const game = {
      sent: [],
      hold: null,
      async run(code) {
        if (game.hold) await game.hold;
        return new Function(`return ${code}`)();
      },
    };
    const views = { accountId, documents, game, saved: { name: accountId } };
    views.ports = createPortRelay({
      documents,
      toHost: (...event) => link.portToHost(accountId, ...event),
      toGame: (...message) => game.sent.push(message),
    });
    accounts.set(accountId, views);
    host.receive({ type: 'open', accountId, tabId: nextTabId++ });
    views.sessions = modules.created.at(-1);
    return views;
  }
  // Commands main's own code sends the host, as the tests' starting point.
  let nextId = 1000;
  const command = (accountId, session, action, args = []) => host.receive({ type: 'command', accountId, id: nextId++, session, action, args });
  const state = (accountId, session = 'training') => accounts.get(accountId).sessions[session].snapshot();
  await settle();
  return { panel, panelLink, addAccount, command, state, holdHost, releaseHost };
}

test('switching rapidly shows only the last account, with its own settings and log, and nothing of another paints over it', async () => {
  const app = await setup();
  for (const id of ['a', 'b', 'c']) app.addAccount(id);
  await settle();
  app.command('a', 'training', 'start', [{}]);
  app.command('b', 'training', 'start', [{}]);
  await until(() => app.state('a').ticks >= 2 && app.state('b').ticks >= 2);

  for (const id of ['a', 'b', 'c', 'a', 'c']) app.panelLink.show(id);
  await until(() => app.panel.shown);
  assert.deepEqual(app.panel.renders.map(({ accountId }) => accountId), ['c']);
  const c = app.panel.shown;
  assert.deepEqual(c.sessions.training.snapshot().settings, { name: 'c' });
  assert.deepEqual(c.sessions.training.snapshot().events, ['log of c']);
  await settle();
  const seenByC = c.seen.length;

  // Rapid switches between the training accounts: every rendering sees only its own account, and both keep going.
  for (let round = 0; round < 30; round++) {
    app.panelLink.show(['a', 'b', 'c'][round % 3]);
    await settle(round % 4);
  }
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b' && app.panel.shown.seen.length > 2);
  for (const { accountId, seen } of app.panel.renders) {
    for (const snapshot of seen) assert.deepEqual(snapshot.settings, { name: accountId });
  }
  assert.equal(c.seen.length, seenByC, 'a rendering left behind hears no more updates');
  const aBefore = app.state('a').ticks;
  await until(() => app.state('a').ticks >= aBefore + 10);
  assert.equal(app.state('a').phase, 'on');
  assert.equal(app.state('b').phase, 'on');
  assert.ok(app.panel.shown.sessions.training.busy());
});

test('an account unchanged since the panel left it shows again at once; one that changed waits for the host', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  await settle();
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');

  // Back to A with the session host held: the panel shows A's latest from what it has.
  app.holdHost();
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  assert.deepEqual(app.panel.shown.sessions.training.snapshot().settings, { name: 'a' });
  app.releaseHost();
  await settle();

  // A changes while B is shown, so going back to A waits for A's fresh snapshots.
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  await settle();
  app.command('a', 'training', 'saveSettings', [{ name: 'a2' }]);
  await until(() => app.state('a').settings.name === 'a2');
  await settle();
  app.holdHost();
  app.panelLink.show('a');
  await settle();
  assert.equal(app.panel.shown, null);
  assert.equal(app.panel.loads.at(-1), 'a');
  app.releaseHost();
  await until(() => app.panel.shown?.accountId === 'a');
  assert.deepEqual(app.panel.shown.sessions.training.snapshot().settings, { name: 'a2' });

  // A training account changes all the time, so it never shows from what the panel had.
  app.command('b', 'training', 'start', [{}]);
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b' && app.panel.shown.seen.length > 2);
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  const ticksSeen = app.state('b').ticks;
  await until(() => app.state('b').ticks > ticksSeen);
  app.holdHost();
  app.panelLink.show('b');
  await settle();
  assert.equal(app.panel.shown, null);
  app.releaseHost();
  await until(() => app.panel.shown?.accountId === 'b');
  assert.ok(app.panel.shown.sessions.training.snapshot().ticks > ticksSeen);
  app.command('b', 'training', 'stop');
});

test('a late reply settles the command that asked, and a stale approval is refused', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  app.addAccount('b');
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  const first = app.panel.shown.sessions;

  // A's page holds its reply; the panel moves to B meanwhile.
  let release;
  a.game.hold = new Promise((resolve) => { release = resolve; });
  const starting = first.training.start({});
  await until(() => app.state('a').phase === 'on');
  const saving = first.training.saveSettings({ name: 'a', range: 11 });
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  await saving;
  assert.deepEqual(app.state('a').settings, { name: 'a', range: 11 });
  a.game.hold = null;
  release();
  await until(() => app.state('a').ticks >= 3);
  assert.deepEqual(app.panel.shown.sessions.training.snapshot().settings, { name: 'b' });

  // A's approval rendered before the switch is refused, even once the panel shows A again.
  const { STALE_COMMAND } = await loadPanelLink;
  await assert.rejects(first.training.approveTrip(), { message: STALE_COMMAND });
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  await assert.rejects(first.training.approveTrip(), { message: STALE_COMMAND });
  await settle();
  assert.equal(app.state('a').approvals, 0);
  assert.deepEqual(app.state('a').quote, { cost: 100 });
  await app.panel.shown.sessions.training.approveTrip();
  assert.equal(app.state('a').approvals, 1);

  // Stop is safe on the account it was rendered for, so it goes through after a switch.
  app.panelLink.show('b');
  await first.training.stop();
  assert.equal(app.state('a').phase, 'off');
  await starting;
});

test('switching and hiding keep every routine and notice port; losing the panel stops them all, for good', async () => {
  const app = await setup();
  const a = app.addAccount('a');
  const b = app.addAccount('b');
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  app.panel.shown.sessions.training.start({});
  app.panel.shown.sessions.skill.setAuto(true);
  await until(() => a.game.sent.length === 1);
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  app.panel.shown.sessions.training.start({});
  await until(() => app.state('b').phase === 'on');
  for (let round = 0; round < 20; round++) app.panelLink.show(round % 2 ? 'a' : 'b');
  // No account selected hides the panel, which stops nothing either.
  app.panelLink.show(null);
  await settle();
  assert.equal(app.panel.loads.at(-1), null);
  const aBefore = app.state('a').ticks;
  await until(() => app.state('a').ticks >= aBefore + 5 && app.state('b').ticks >= 5);
  assert.deepEqual(a.game.sent, [['port:connect', { portId: 1, name: 'mct-skill-notices' }]]);
  a.ports.gameMessage(1, { type: 'notice' });
  await until(() => app.state('a', 'skill').notices === 1);
  assert.equal(app.state('a', 'skill').ended, false);
  assert.deepEqual(b.game.sent, []);

  // The panel crashes or reloads: every account stops, its notice port ends, and a reloaded panel starts nothing.
  app.panelLink.gone();
  await until(() => app.state('a').phase === 'off' && app.state('b').phase === 'off');
  await until(() => a.game.sent.length === 2);
  assert.deepEqual(a.game.sent[1], ['port:disconnect', 1]);
  app.panelLink.show('a');
  app.panelLink.ready();
  await until(() => app.panel.shown?.accountId === 'a');
  assert.equal(app.panel.shown.sessions.training.snapshot().phase, 'off');
  const stoppedAt = app.state('a').ticks;
  await settle(50);
  assert.equal(app.state('a').ticks, stoppedAt);
  assert.equal(app.state('b').phase, 'off');
});

test('commands from a panel that is gone, or for an account that is gone, are not sent', async () => {
  const { createPanelLink, STALE_COMMAND } = await loadPanelLink;
  const toHost = [];
  const toPanel = [];
  const link = createPanelLink({ hasAccount: id => id === 'a', toHost: m => toHost.push(m), toPanel: m => toPanel.push(m) });
  const command = (accountId, view, action, args = []) => ({ accountId, view, id: 1, session: 'training', action, args });
  link.command(command('a', 1, 'start'));
  assert.deepEqual(toHost, []);
  link.show('a');
  link.ready();
  assert.deepEqual(toPanel, [{ type: 'show', accountId: 'a', view: 2, fresh: false }]);
  assert.deepEqual(toHost, [{ type: 'attach', accountId: 'a' }]);
  link.command(command('a', 2, 'start'));
  link.command(command('a', 1, 'start'));
  link.command(command('a', 1, 'stop'));
  link.command(command('z', 2, 'stop'));
  link.command({ ...command('a', 2, 'start'), args: 'x' });
  link.command({ accountId: 'a', view: 2, id: 2, session: 'skill', action: 'setAuto', args: [true] });
  link.command({ accountId: 'a', view: 1, id: 3, session: 'skill', action: 'setAuto', args: [true] });
  link.command({ accountId: 'a', view: 1, id: 4, session: 'skill', action: 'setAuto', args: [false] });
  assert.deepEqual(toHost.slice(1).map(({ action, args }) => `${action} ${args}`), ['start ', 'stop ', 'setAuto true', 'setAuto false']);
  assert.deepEqual(toPanel.slice(1).map(({ accountId, error }) => [accountId, error]), [
    ['a', STALE_COMMAND], ['z', 'No account z.'], ['a', STALE_COMMAND],
  ]);
  // Updates for an account the panel doesn't show are dropped; replies aren't.
  link.fromHost('b', { type: 'update', session: 'training', snapshot: {} });
  link.fromHost('b', { type: 'reply', id: 9 });
  assert.deepEqual(toPanel.at(-1), { type: 'reply', id: 9, accountId: 'b' });
  link.gone();
  assert.deepEqual(toHost.at(-1), { type: 'panel-gone' });
  link.command(command('a', 2, 'stop'));
  link.gone();
  assert.equal(toHost.filter(({ type }) => type === 'panel-gone').length, 1);
  assert.equal(toHost.filter(({ type }) => type === 'command').length, 4);
});

test('main says an account is fresh only once the panel got all its latest snapshots and nothing changed since', async () => {
  const { createPanelLink } = await loadPanelLink;
  const toPanel = [];
  const link = createPanelLink({ hasAccount: () => true, toHost: () => {}, toPanel: m => toPanel.push(m) });
  const update = (accountId, session) => link.fromHost(accountId, { type: 'update', session, snapshot: {} });
  const freshOn = (accountId) => {
    link.show(accountId);
    return toPanel.filter(({ type }) => type === 'show').at(-1).fresh;
  };
  link.ready();
  assert.equal(freshOn('a'), false);
  update('a', 'training');
  update('a', 'dungeon');
  assert.equal(freshOn('b'), false);
  assert.equal(freshOn('a'), false, 'skill never came');
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) update('a', session);
  assert.equal(freshOn('b'), false);
  assert.equal(freshOn('a'), true);

  // An update the panel missed, or the host's word that A changed, makes A stale until it is sent again.
  link.show('b');
  update('a', 'skill');
  assert.equal(freshOn('a'), false);
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) update('a', session);
  link.show('b');
  link.fromHost('a', { type: 'changed' });
  assert.equal(freshOn('a'), false);
  assert.ok(toPanel.every(({ type }) => type !== 'changed'), 'the notice stays in main');

  // A reloaded panel or a restarted host has nothing current.
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) update('a', session);
  link.gone();
  link.ready();
  assert.equal(freshOn('a'), false);
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) update('a', session);
  link.hostGone();
  assert.equal(freshOn('a'), false);
});

test('the panel stand-in saves the phó bản queue and switches even after the panel moves on, and starts it only while shown', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  const first = app.panel.shown.sessions.dungeon;
  const firstMission = app.panel.shown.sessions.mission;
  const queue = [{ id: 'lien-tram', oneShot: true, untilUsedUp: true }, { id: 'lien-tram', oneShot: false, untilUsedUp: false }];
  await first.saveList(queue);
  await first.startQueue(null, false, true);
  assert.deepEqual(app.state('a', 'dungeon').started, { queue, loot: null, bossSpacing: false, revive: true });

  // Saving is safe on the account it was rendered for; starting needs that account still on screen.
  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  await first.saveList([queue[1]]);
  assert.deepEqual(app.state('a', 'dungeon').list, [queue[1]]);
  await first.saveSettings({ bossSpacing: true, revive: false });
  assert.deepEqual(app.state('a', 'dungeon').settings, { bossSpacing: true, revive: false });
  await firstMission.saveSettings({ raise: 'prize', skip: true });
  assert.deepEqual(app.state('a', 'mission').settings, { raise: 'prize', skip: true });
  const { STALE_COMMAND } = await loadPanelLink;
  await assert.rejects(first.startQueue(null, false, true), { message: STALE_COMMAND });
  assert.deepEqual(app.state('a', 'dungeon').started.queue, queue, 'the stale start is not sent');
});

test('the panel stand-in starts Hàng ngày, shows it busy, and its Stop still goes through after the panel moves on', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  const { daily } = app.panel.shown.sessions;
  const loot = { categories: ['money'] };
  await daily.start(loot, false, true);
  assert.deepEqual(app.state('a', 'daily').started, { loot, bossSpacing: false, revive: true });
  await until(() => daily.busy());

  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  await daily.stop();
  assert.equal(app.state('a', 'daily').phase, 'off');
  await assert.rejects(daily.start(loot, false, true), /another account/);
});

test('the panel stand-in starts Tự PK and shows it busy; its settings and Stop still go through after the panel moves on', async () => {
  const app = await setup();
  app.addAccount('a');
  app.addAccount('b');
  app.panelLink.show('a');
  await until(() => app.panel.shown?.accountId === 'a');
  const { pk } = app.panel.shown.sessions;
  assert.deepEqual(pk.snapshot().settings, { wholeMap: true, range: 20 });
  await pk.start();
  await until(() => pk.busy());
  assert.equal(app.state('a', 'pk').phase, 'on');

  app.panelLink.show('b');
  await until(() => app.panel.shown?.accountId === 'b');
  await pk.saveSettings({ wholeMap: false, range: 9 });
  assert.deepEqual(app.state('a', 'pk').settings, { wholeMap: false, range: 9 });
  await pk.stop();
  assert.equal(app.state('a', 'pk').phase, 'off');
  await assert.rejects(pk.start(), /another account/);
  assert.equal(app.state('a', 'pk').phase, 'off', 'the stale start is not sent');
});

test('an account whose tab was closed is not fresh when it opens again', async () => {
  const { createPanelLink } = await loadPanelLink;
  const sessions = ['training', 'market', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'recovery'];
  const toPanel = [];
  const link = createPanelLink({ hasAccount: () => true, toHost: () => {}, toPanel: m => toPanel.push(m) });
  link.ready();
  link.show('a');
  for (const session of sessions) link.fromHost('a', { type: 'update', session, snapshot: {} });
  link.show('a');
  assert.equal(toPanel.at(-1).fresh, true);
  link.closed('a');
  link.show('a');
  assert.equal(toPanel.at(-1).fresh, false);
});
