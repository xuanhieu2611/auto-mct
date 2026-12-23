// Luyện on a fake DOM: the Tự Đánh | Tự PK switch shows one mode's controls and dock buttons, so the Người chơi box
// edits that mode's own saved settings and the dock starts that mode's session. Each account remembers its pick.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const uiLoad = import('../../extension/side-panel/ui.mjs');
const combatLoad = import('../../extension/side-panel/combat-panel.mjs');
const pkLoad = import('../../extension/side-panel/pk-panel.mjs');
const trainingSettingsLoad = import('../../extension/side-panel/training-settings.mjs');
const pkSettingsLoad = import('../../extension/side-panel/pk-settings.mjs');

function fakeStorage(data = {}) {
  return {
    data,
    async get(key) {
      return { [key]: data[key] };
    },
    async set(values) {
      Object.assign(data, values);
    },
  };
}
const apiWith = storage => ({ storage: { local: storage }, runtime: {} });
const settle = () => new Promise(resolve => setImmediate(resolve));

// One session per mode that counts saves and starts. `snap` is the snapshot shape its panel reads.
function fakeSession(snap) {
  const listeners = new Set();
  const session = {
    saves: [],
    starts: 0,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy: () => false,
    trainingBusy: () => false,
    async saveSettings(settings) {
      session.saves.push(settings);
    },
    async start() {
      session.starts++;
    },
    async stop() {},
  };
  return session;
}

// Spare chips for one mode's Người chơi box.
function chips(document) {
  return [['guild', 'Chừa bang hội'], ['party', 'Chừa tổ đội'], ['spouse', 'Chừa phu thê']].map(([value, textContent]) => {
    const option = document.createElement('input');
    Object.assign(option, { value, nextElementSibling: { textContent } });
    return option;
  });
}

// Luyện as index.html lays it out: per mode, a view holding its Người chơi box and a dock group holding its Bắt đầu.
async function mountLuyen(storage) {
  const { mountTrainMode } = await uiLoad;
  const { mountCombatPanel } = await combatLoad;
  const { mountPkPanel } = await pkLoad;
  const { normalizeTrainingSettings } = await trainingSettingsLoad;
  const { normalizePkSettings } = await pkSettingsLoad;
  const document = createDocument();
  const byId = id => document.getElementById(id);
  const picks = ['training', 'pk'].map((mode) => {
    const pick = document.createElement('button');
    pick.dataset.trainModePick = mode;
    return pick;
  });
  const views = [];
  const view = (mode, ...children) => {
    const node = document.createElement('div');
    node.dataset.trainMode = mode;
    node.append(...children);
    views.push(node);
    return node;
  };
  view('training', byId('training-players'));
  view('pk', byId('pk-players'));
  view('training', byId('start-training'));
  view('pk', byId('start-pk'));
  const spare = { training: chips(document), pk: chips(document) };
  for (const option of spare.training) byId('training-players').append(option);
  for (const option of spare.pk) byId('pk-players').append(option);
  byId('training-spare').querySelectorAll = () => spare.training;
  byId('pk-spare').querySelectorAll = () => spare.pk;
  // One item type chip, so Nhặt đồ, on by default, lets Tự Đánh start.
  const lootChip = Object.assign(document.createElement('input'), { value: 'money', nextElementSibling: { textContent: 'Đồng' } });
  byId('training-loot-filters').querySelectorAll = () => [lootChip];
  document.querySelectorAll = selector => ({ '[data-train-mode-pick]': picks, '[data-train-mode]': views }[selector] ?? []);

  const training = fakeSession({
    settings: normalizeTrainingSettings({ targetMode: 'all' }),
    training: { phase: 'off', message: '', casts: 0, events: [], stats: null },
    trip: { phase: 'off', message: '', quote: null },
  });
  const pk = fakeSession({ phase: 'off', message: '', casts: 0, events: [], stats: null, settings: normalizePkSettings() });
  const api = apiWith(storage);
  const clipboard = { writeText: async () => {} };
  mountCombatPanel({ document, api, session: training, clipboard, otherBusy: () => false, onChange: () => {} });
  mountPkPanel({ document, api, session: pk, clipboard, otherBusy: () => false, holder: () => null, onChange: () => {} });
  const mode = mountTrainMode({ document, api });

  const shown = element => views.some(node => node.contains(element) && !node.hidden);
  // The Người chơi box and the dock's Bắt đầu as the player sees them.
  const box = () => ['training-players', 'pk-players'].map(byId).find(shown);
  const start = () => ['start-training', 'start-pk'].map(byId).find(shown);
  const pick = name => picks.find(button => button.dataset.trainModePick === name).click();
  return { mode, byId, box, start, pick, picks, spare, training, pk };
}

test('the mode switch picks which settings the Người chơi box edits and which session the dock starts', async () => {
  const storage = fakeStorage();
  const { box, start, pick, picks, spare, training, pk, byId } = await mountLuyen(storage);
  await settle();
  assert.equal(box(), byId('training-players'));
  assert.equal(start(), byId('start-training'));
  assert.deepEqual(picks.map(button => button.getAttribute('aria-pressed')), ['true', 'false']);

  pick('pk');
  assert.deepEqual(picks.map(button => button.getAttribute('aria-pressed')), ['false', 'true']);
  assert.equal(box(), byId('pk-players'));
  spare.pk[0].checked = true;
  box().dispatchEvent({ type: 'change' });
  assert.equal(training.saves.length, 0, 'Tự Đánh keeps its own Chừa bang hội');
  assert.equal(pk.saves.at(-1).spare.guild, true);
  start().click();
  assert.deepEqual([training.starts, pk.starts], [0, 1]);

  pick('training');
  assert.equal(box(), byId('training-players'));
  spare.training[1].checked = true;
  box().dispatchEvent({ type: 'change' });
  assert.equal(training.saves.at(-1).spare.party, true);
  assert.equal(pk.saves.length, 1);
  start().click();
  assert.deepEqual([training.starts, pk.starts], [1, 1]);
});

test('each account remembers its pick, and Tự Đánh shows until one is made', async () => {
  const first = fakeStorage();
  const second = fakeStorage({ trainMode: 'pk' });
  const { mode, box, pick, byId } = await mountLuyen(first);
  await settle();
  assert.equal(box(), byId('training-players'));
  pick('pk');
  assert.equal(first.data.trainMode, 'pk');

  const third = fakeStorage();
  mode.show(apiWith(third));
  await settle();
  assert.equal(box(), byId('training-players'));
  mode.show(apiWith(second));
  await settle();
  assert.equal(box(), byId('pk-players'));
  mode.show(apiWith(first));
  assert.equal(box(), byId('pk-players'), 'a pick already read shows at once');
  pick('training');
  mode.show(apiWith(second));
  mode.show(apiWith(first));
  assert.equal(box(), byId('training-players'));
  assert.equal(first.data.trainMode, 'training');
  assert.equal(second.data.trainMode, 'pk');
});
