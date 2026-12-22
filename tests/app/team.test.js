// The desktop app's coordination channel (app/team.mjs), through which accounts that work together read and wait for
// each other's state, and the extension's stand-in, where no teammate is ever available.
const test = require('node:test');
const assert = require('node:assert/strict');

const loadTeam = import('../../app/team.mjs');
const loadStandIn = import('../../extension/runner/team.mjs');
const loadChromeApi = import('../../app/host/chrome-api.mjs');

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

test('two accounts publish their state and read each other\'s', async () => {
  const { createTeam } = await loadTeam;
  const team = createTeam();
  const a = team.join('a');
  const b = team.join('b');
  assert.equal(a.available, true);
  a.publish({ name: 'Lan', server: 'S1', map: 'Tương Dương', party: null, phase: 'leading' });
  b.publish({ name: 'Minh', server: 'S1', map: 'Tương Dương' });
  b.publish({ party: 42, phase: 'joined' });
  assert.deepEqual(b.read('Lan'), { name: 'Lan', server: 'S1', map: 'Tương Dương', party: null, phase: 'leading' });
  assert.deepEqual(a.read('Minh'), { name: 'Minh', server: 'S1', map: 'Tương Dương', party: 42, phase: 'joined' });
  // A reader gets a frozen copy and can't change a teammate's state.
  assert.ok(Object.isFrozen(a.read('Minh')));
  // An account isn't its own teammate.
  assert.equal(a.read('Lan'), null);
});

test('a subscriber hears each change after the publish returns, and a wait resolves once its test holds', async () => {
  const { createTeam } = await loadTeam;
  const team = createTeam();
  const a = team.join('a');
  const b = team.join('b');
  a.publish({ name: 'Lan' });
  const heard = [];
  const off = b.subscribe('Lan', state => heard.push(state?.phase ?? null));
  const ready = b.wait('Lan', state => state?.phase === 'ready', { timeoutMs: 1000 });
  a.publish({ phase: 'forming' });
  assert.deepEqual(heard, [], 'the publisher never waits for a teammate\'s listener');
  await settle();
  a.publish({ phase: 'ready' });
  assert.deepEqual(await ready, { state: { name: 'Lan', phase: 'ready' } });
  assert.deepEqual(heard, ['forming', 'ready']);
  off();
  a.publish({ phase: 'queued' });
  await settle();
  assert.deepEqual(heard, ['forming', 'ready']);
  // Already true: resolves at once.
  assert.deepEqual(await b.wait('Lan', state => state?.phase === 'queued'), { state: { name: 'Lan', phase: 'queued' } });
});

test('a missing, removed, ambiguous, or other-server teammate is unavailable', async () => {
  const { createTeam } = await loadTeam;
  const team = createTeam();
  const a = team.join('a');
  const b = team.join('b');
  a.publish({ name: 'Lan', server: 'S1' });
  b.publish({ name: 'Minh', server: 'S1' });
  assert.equal(a.read('Nobody'), null);
  assert.equal(a.read(''), null);

  const heard = [];
  a.subscribe('Minh', state => heard.push(state));
  const gone = a.wait('Minh', state => state === null, { timeoutMs: 1000 });
  b.leave();
  assert.equal(a.read('Minh'), null);
  assert.deepEqual(await gone, { state: null });
  assert.deepEqual(heard, [null]);
  // A member that left publishes nothing and finds nobody.
  b.publish({ phase: 'late' });
  assert.equal(a.read('Minh'), null);
  assert.equal(b.read('Lan'), null);

  // Two accounts with one name: no guess.
  const c = team.join('c');
  const d = team.join('d');
  c.publish({ name: 'Hoa', server: 'S1' });
  d.publish({ name: 'Hoa', server: 'S1' });
  assert.equal(a.read('Hoa'), null);
  // Once their servers are known, only ours counts.
  d.publish({ server: 'S2' });
  assert.equal(a.read('Hoa').server, 'S1');
  c.publish({ server: 'S3' });
  assert.equal(a.read('Hoa'), null);
});

test('a wait ends with the last state when its time runs out or it is stopped', async () => {
  const { createTeam } = await loadTeam;
  const team = createTeam();
  const a = team.join('a');
  const b = team.join('b');
  b.publish({ name: 'Minh', phase: 'idle' });
  assert.deepEqual(await a.wait('Minh', state => state?.phase === 'ready', { timeoutMs: 10 }),
    { state: { name: 'Minh', phase: 'idle' }, timedOut: true });
  const stop = new AbortController();
  const waiting = a.wait('Minh', state => state?.phase === 'ready', { signal: stop.signal });
  stop.abort();
  assert.deepEqual(await waiting, { state: { name: 'Minh', phase: 'idle' }, stopped: true });
  assert.deepEqual(await a.wait('Minh', () => true, { signal: stop.signal }), { state: { name: 'Minh', phase: 'idle' }, stopped: true });
});

test('only known fields with short plain values are published, and an account joins once', async () => {
  const { createTeam, TEAM_FIELDS } = await loadTeam;
  assert.deepEqual(TEAM_FIELDS, ['name', 'server', 'map', 'party', 'role', 'phase']);
  const team = createTeam();
  const a = team.join('a');
  assert.throws(() => a.publish({ password: 'x' }), /Unknown team field/);
  // A role is only a leader, a member, or none.
  assert.throws(() => a.publish({ role: 'boss' }), /Invalid team role/);
  assert.throws(() => a.publish({ role: 1 }), /Invalid team role/);
  a.publish({ role: 'leader' });
  a.publish({ role: 'member' });
  a.publish({ role: null });
  assert.throws(() => a.publish({ phase: { step: 1 } }), /Invalid team phase/);
  assert.throws(() => a.publish({ party: Number.NaN }), /Invalid team party/);
  assert.throws(() => a.publish({ map: 'x'.repeat(101) }), /Invalid team map/);
  assert.throws(() => a.publish('Lan'), /Expected team state/);
  assert.throws(() => team.join('a'), /already joined/);
});

test('others lists every other named account on our server, and a wait on them resolves once its test holds', async () => {
  const { createTeam } = await loadTeam;
  const team = createTeam();
  const a = team.join('a');
  const b = team.join('b');
  const c = team.join('c');
  const d = team.join('d');
  a.publish({ name: 'Lan', server: 'S1', role: 'leader', phase: 'wait' });
  assert.deepEqual(a.others(), [], 'an account without a name is not listed');
  b.publish({ name: 'Minh', server: 'S1', role: 'member', phase: 'wait' });
  c.publish({ name: 'Hoa', server: 'S2', phase: 'wait' });
  assert.deepEqual(a.others(), [{ name: 'Minh', server: 'S1', role: 'member', phase: 'wait' }]);
  assert.ok(Object.isFrozen(a.others()));
  assert.ok(Object.isFrozen(a.others()[0]));
  assert.deepEqual(b.others().map(state => state.name), ['Lan']);
  // Two accounts with one name are both listed, unlike read, so a routine can tell.
  d.publish({ name: 'Minh', server: 'S1' });
  assert.deepEqual(a.others().map(state => state.name), ['Minh', 'Minh']);
  assert.equal(a.read('Minh'), null);
  d.leave();

  const heard = [];
  const off = a.subscribeOthers(list => heard.push(list.map(state => `${state.name}:${state.phase}`)));
  const two = a.waitOthers(list => list.filter(state => state.phase === 'ready').length === 2, { timeoutMs: 1000 });
  b.publish({ phase: 'ready' });
  assert.deepEqual(heard, [], 'the publisher never waits for a teammate\'s listener');
  await settle();
  c.publish({ server: 'S1', phase: 'ready' });
  const { others } = await two;
  assert.deepEqual(others.map(state => state.name), ['Minh', 'Hoa']);
  assert.deepEqual(heard, [['Minh:ready'], ['Minh:ready', 'Hoa:ready']]);
  // A publish that leaves the list as it was, here our own, is not a change.
  a.publish({ phase: 'form' });
  await settle();
  assert.equal(heard.length, 2);
  off();
  b.leave();
  await settle();
  assert.equal(heard.length, 2);
  assert.deepEqual(a.others().map(state => state.name), ['Hoa']);

  assert.deepEqual(await a.waitOthers(list => list.length > 5, { timeoutMs: 10 }), { others: a.others(), timedOut: true });
  const stop = new AbortController();
  const waiting = a.waitOthers(() => false, { signal: stop.signal });
  stop.abort();
  assert.deepEqual(await waiting, { others: a.others(), stopped: true });
  // A member that left finds nobody.
  a.leave();
  assert.deepEqual(a.others(), []);
});

test('the extension\'s stand-in never has a teammate', async () => {
  const { NO_TEAM, teamOf } = await loadStandIn;
  // The extension passes Chrome's own object, which has no `host`.
  const team = teamOf({ runtime: {}, tabs: {} });
  assert.equal(team, NO_TEAM);
  assert.equal(team.available, false);
  team.publish({ name: 'Lan' });
  assert.equal(team.read('Lan'), null);
  team.subscribe('Lan', () => assert.fail('no teammate ever changes'))();
  assert.deepEqual(await team.wait('Lan', state => state?.phase === 'ready', { timeoutMs: 5 }), { state: null, timedOut: true });
  assert.deepEqual(await team.wait('Lan', state => state === null), { state: null });
  const stop = new AbortController();
  const waiting = team.wait('Lan', () => false, { signal: stop.signal });
  stop.abort();
  assert.deepEqual(await waiting, { state: null, stopped: true });
  assert.deepEqual(team.others(), []);
  team.subscribeOthers(() => assert.fail('no teammate ever changes'))();
  assert.deepEqual(await team.waitOthers(list => list.length === 2, { timeoutMs: 5 }), { others: [], timedOut: true });
  assert.deepEqual(await team.waitOthers(list => list.length === 0), { others: [] });
  const later = new AbortController();
  const nobody = team.waitOthers(() => false, { signal: later.signal });
  later.abort();
  assert.deepEqual(await nobody, { others: [], stopped: true });
});

test('the session host\'s Chrome stand-in carries the account\'s member, and a panel\'s does not', async () => {
  const { createTeam } = await loadTeam;
  const { createChromeApi } = await loadChromeApi;
  const { teamOf } = await loadStandIn;
  const member = createTeam().join('a');
  const api = createChromeApi({ tabId: 1, version: '1', team: member });
  assert.equal(api.host.team, member);
  assert.equal(teamOf(api), member);
  const panelApi = createChromeApi({ version: '1', storageGet: async () => ({}), storageSet: async () => {} });
  assert.equal(panelApi.host.team, undefined);
  assert.equal(teamOf(panelApi).available, false);
});
