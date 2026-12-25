// The app's keyboard shortcuts (app/shortcuts.mjs): Chrome's keys on each system, and the tab each one goes to.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/shortcuts.mjs');
const press = (code, key, held = {}) => ({ type: 'keyDown', code, key, control: false, meta: false, shift: false, alt: false, ...held });
const cmd = { meta: true };
const ctrl = { control: true };

test('macOS uses Cmd and Windows Ctrl, and both switch with Ctrl+Tab', async () => {
  const { shortcutFor } = await load;
  for (const [mac, held, other] of [[true, cmd, ctrl], [false, ctrl, cmd]]) {
    const named = (code, key, more) => shortcutFor(press(code, key, { ...held, ...more }), mac);
    assert.equal(named('Digit1', '1'), 'account-1');
    assert.equal(named('Numpad8', '8'), 'account-8');
    assert.equal(named('Digit9', '9'), 'account-last');
    assert.equal(named('Digit0', '0'), null);
    assert.equal(named('Comma', ','), 'settings');
    assert.equal(named('Enter', 'Enter'), 'start');
    assert.equal(named('Period', '.'), 'stop');
    assert.equal(named('KeyW', 'w'), 'close-tab');
    assert.equal(named('KeyW', 'W'), 'close-tab');
    // A Vietnamese layout types letters on the digit row.
    assert.equal(named('Digit1', 'ă'), 'account-1');
    assert.equal(named('Digit1', '1', { alt: true }), null);
    assert.equal(named('Digit1', '!', { shift: true }), null);
    assert.equal(named('Digit1', '1', { type: 'keyUp' }), null);
    assert.equal(shortcutFor(press('Digit1', '1', other), mac), null);
    assert.equal(shortcutFor(press('Tab', 'Tab', ctrl), mac), 'account-next');
    assert.equal(shortcutFor(press('Tab', 'Tab', { ...ctrl, shift: true }), mac), 'account-previous');
    // The game's own keys pass.
    for (const [code, key] of [['Digit1', '1'], ['Tab', 'Tab'], ['Enter', 'Enter'], ['Period', '.'], ['KeyW', 'w']]) {
      assert.equal(shortcutFor(press(code, key), mac), null);
    }
  }
});

test('account shortcuts go by tab position, wrap around, and ignore a tab that is not there', async () => {
  const { accountFor } = await load;
  const accounts = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(accountFor('account-2', accounts, 'a'), 'b');
  assert.equal(accountFor('account-4', accounts, 'a'), null);
  assert.equal(accountFor('account-last', accounts, 'a'), 'c');
  assert.equal(accountFor('account-next', accounts, 'c'), 'a');
  assert.equal(accountFor('account-previous', accounts, 'a'), 'c');
  assert.equal(accountFor('account-next', accounts, 'a'), 'b');
  assert.equal(accountFor('account-next', [], null), null);
});

test('a panel shortcut waits for the panel, and does nothing until the account it was pressed for shows', async () => {
  const { createPanelLink } = await import('../../app/panel-link.mjs');
  const { connectPanel } = await import('../../app/host/session-proxy.mjs');
  let toPanel;
  const pressed = [];
  const link = createPanelLink({ hasAccount: () => true, toHost: () => {}, toPanel: message => toPanel(message) });
  link.show('a');
  link.shortcut('start');
  connectPanel({ ready: () => link.ready(), onMessage: (listener) => { toPanel = listener; }, sessionCommand: () => {} }, {
    loading: () => {}, show: () => {}, shortcut: name => pressed.push(name),
  });
  link.shortcut('start');
  assert.deepEqual(pressed, []);
  for (const session of ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'market', 'recovery']) {
    link.fromHost('a', { type: 'update', session, snapshot: {}, busy: {} });
  }
  link.shortcut('start');
  assert.deepEqual(pressed, ['start']);
  link.show('b');
  link.shortcut('start');
  assert.deepEqual(pressed, ['start']);
});
