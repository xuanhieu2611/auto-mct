const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const load = import('../../app/accounts.mjs');

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'auto-mct-accounts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('a missing file is an empty list', async (t) => {
  const { loadAccounts } = await load;
  assert.deepEqual(await loadAccounts(join(await tempDir(t), 'accounts.json')), []);
});

test('an unreadable file throws instead of becoming an empty list', async (t) => {
  const { loadAccounts } = await load;
  const path = join(await tempDir(t), 'accounts.json');
  await writeFile(path, '{ not json');
  await assert.rejects(loadAccounts(path), SyntaxError);
});

test('normalizing drops bad and repeated ids and fills blank labels', async () => {
  const { normalizeAccounts } = await load;
  assert.deepEqual(normalizeAccounts([
    { id: 'a1', label: '  Main  ' },
    { id: 'a1', label: 'Copy' },
    { id: '../escape', label: 'Bad' },
    { id: 42, label: 'Number' },
    null,
    { id: 'b2', label: '   ' },
    { id: 'c3' },
  ]), [
    { id: 'a1', label: 'Main' },
    { id: 'b2', label: 'Account 2' },
    { id: 'c3', label: 'Account 3' },
  ]);
  assert.deepEqual(normalizeAccounts({ id: 'a1' }), []);
  assert.equal(normalizeAccounts([{ id: 'a1', label: 'x'.repeat(100) }])[0].label.length, 40);
});

test('adding gives a new id and the next default label', async () => {
  const { addAccount } = await load;
  const ids = ['first', 'second'];
  const one = addAccount([], () => ids.shift());
  assert.deepEqual(one.account, { id: 'first', label: 'Account 1' });
  const two = addAccount(one.accounts, () => ids.shift());
  assert.deepEqual(two.accounts, [{ id: 'first', label: 'Account 1' }, { id: 'second', label: 'Account 2' }]);
  assert.deepEqual(one.accounts, [{ id: 'first', label: 'Account 1' }]);
});

test('the default id is random and filename-safe', async () => {
  const { addAccount, normalizeAccounts } = await load;
  const { accounts } = addAccount(addAccount([]).accounts);
  assert.notEqual(accounts[0].id, accounts[1].id);
  assert.deepEqual(normalizeAccounts(accounts), accounts);
});

test('renaming changes one label and ignores a blank one', async () => {
  const { renameAccount } = await load;
  const accounts = [{ id: 'a', label: 'Account 1' }, { id: 'b', label: 'Account 2' }];
  assert.deepEqual(renameAccount(accounts, 'b', '  Alt  '), [{ id: 'a', label: 'Account 1' }, { id: 'b', label: 'Alt' }]);
  assert.deepEqual(renameAccount(accounts, 'b', '   '), accounts);
  assert.deepEqual(renameAccount(accounts, 'missing', 'Alt'), accounts);
});

test('saved accounts round-trip, creating the folder', async (t) => {
  const { loadAccounts, saveAccounts } = await load;
  const path = join(await tempDir(t), 'nested', 'accounts.json');
  const accounts = [{ id: 'a', label: 'Main' }, { id: 'b', label: 'Alt' }];
  await saveAccounts(path, accounts);
  assert.deepEqual(await loadAccounts(path), accounts);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), accounts);
});

test('removing drops only that account and picks the tab to show next', async () => {
  const { neighborOf, removeAccount } = await load;
  const accounts = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }];
  assert.deepEqual(removeAccount(accounts, 'b'), [{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  assert.deepEqual(removeAccount(accounts, 'missing'), accounts);
  assert.equal(accounts.length, 3);
  assert.equal(neighborOf(accounts, 'b'), 'c');
  assert.equal(neighborOf(accounts, 'c'), 'b');
  assert.equal(neighborOf([{ id: 'a', label: 'A' }], 'a'), null);
  assert.equal(neighborOf(accounts, 'missing'), null);
});
