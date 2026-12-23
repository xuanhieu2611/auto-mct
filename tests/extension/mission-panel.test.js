const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const loadMissionPanel = import('../../extension/side-panel/mission-panel.mjs');
const loadDailyPanel = import('../../extension/side-panel/daily-panel.mjs');
const loadMissionSession = import('../../extension/runner/mission-session.mjs');
const loadDailySession = import('../../extension/runner/daily-session.mjs');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

// A real Nhiệm vụ session on `storage`, whose runs are only recorded in `started`.
async function missionSession(storage) {
  const { createMissionSession } = await loadMissionSession;
  const session = createMissionSession({ fighter: {}, walker: {}, missioner: {}, storage });
  const started = [];
  session.start = (mission, loot, raise, skip) => started.push([mission.id, loot, raise, skip]);
  await settle();
  return { session, started };
}

function controls(document) {
  for (const id of ['mission-lock', 'daily-lock']) document.getElementById(id).closest = () => document.createElement('section');
  for (const id of ['mission-loot', 'daily-loot', 'daily-dungeons', 'daily-spot']) document.getElementById(id).nextElementSibling = document.createElement('button');
}

async function mountMission(document, session) {
  const { mountMissionPanel } = await loadMissionPanel;
  const panel = mountMissionPanel({ document, session, loot: () => null, lootLabel: () => '', otherBusy: () => false, holder: () => null, onChange: () => {} });
  document.getElementById('mission-choice').value = 'daily';
  panel.sync();
  return panel;
}

const choose = (node, change) => {
  Object.assign(node, change);
  node.dispatchEvent({ type: 'change' });
};

test('the Nhiệm vụ choices are saved from the panel, and the Hàng ngày chain sends those to the mission', async () => {
  const storage = memoryStorage();
  const { session, started } = await missionSession(storage);
  const document = createDocument();
  controls(document);
  await mountMission(document, session);
  const byId = id => document.getElementById(id);
  assert.deepEqual([byId('mission-raise').value, byId('mission-skip').checked], ['off', false]);

  choose(byId('mission-raise'), { value: 'top' });
  choose(byId('mission-skip'), { checked: true });
  await settle();
  assert.deepEqual(storage.data.missionSettings, { raise: 'top', skip: true });

  byId('start-mission').click();
  assert.deepEqual(started, [['daily', null, 'top', true]], 'Bắt đầu sends the saved choices');

  const { createDailySession, dailySteps } = await loadDailySession;
  const daily = createDailySession({
    steps: dailySteps({ mission: session }), storage: memoryStorage({ dailySettings: { on: { daily: true } } }),
    missionSettings: () => session.snapshot().settings,
  });
  await settle();
  await daily.start(null);
  assert.deepEqual(started.at(-1), ['daily', null, 'top', true], 'Hàng ngày runs Nhiệm vụ ngày with the same choices');
});

test('an account with only Hàng ngày’s earlier Tăng phần thưởng shows it in Nhiệm vụ', async () => {
  const { session } = await missionSession(memoryStorage({ dailySettings: { on: {}, raise: 'prize' } }));
  assert.equal(session.snapshot().settings.raise, 'prize');
  const document = createDocument();
  controls(document);
  await mountMission(document, session);
  assert.equal(document.getElementById('mission-raise').value, 'prize');
});

test('Hàng ngày shows and saves the same Nhiệm vụ choices, so both tabs show one value', async () => {
  const storage = memoryStorage({ missionSettings: { raise: 'prize', skip: false } });
  const { session: mission } = await missionSession(storage);
  const document = createDocument();
  controls(document);
  await mountMission(document, mission);
  const listeners = new Set();
  const daily = {
    snapshot: () => ({ phase: 'off', message: '', steps: [{ id: 'daily', label: 'Nhiệm vụ ngày' }], settings: { on: { daily: true } }, queue: [], index: 0, stepId: null, results: [] }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy: () => false,
    saveSettings() {},
    start() {},
    stop() {},
  };
  const { mountDailyPanel } = await loadDailyPanel;
  mountDailyPanel({
    document, session: daily, missionSession: () => mission, loot: () => null, lootLabel: () => '', dungeonSettings: () => ({}),
    dungeonLabel: () => '', spotLabel: () => '', otherBusy: () => false, holder: () => null, onChange: () => {},
  });
  const byId = id => document.getElementById(id);
  assert.equal(byId('daily-raise').value, 'prize');

  choose(byId('daily-raise'), { value: 'top' });
  choose(byId('daily-skip'), { checked: true });
  await settle();
  assert.deepEqual(storage.data.missionSettings, { raise: 'top', skip: true });
  assert.deepEqual([byId('mission-raise').value, byId('mission-skip').checked], ['top', true], 'Nhiệm vụ shows the change');

  choose(byId('mission-raise'), { value: 'off' });
  assert.equal(byId('daily-raise').value, 'off', 'and Hàng ngày shows one made in Nhiệm vụ');
});
