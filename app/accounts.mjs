// The app's account list, [{ id, label }], kept in one JSON file. Pure: no electron import, so tests load it directly.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// An id names the account's storage partition and, later, its files, so it stays filename-safe.
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_LABEL = 40;

const cleanLabel = value => (typeof value === 'string' ? value.trim().slice(0, MAX_LABEL) : '');

// Drops entries without a usable id or with a repeated one, and gives a blank label its default.
export function normalizeAccounts(raw) {
  const accounts = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !ID.test(entry.id)) continue;
    if (accounts.some(account => account.id === entry.id)) continue;
    accounts.push({ id: entry.id, label: cleanLabel(entry.label) || `Account ${accounts.length + 1}` });
  }
  return accounts;
}

// A missing file is an empty list. An unreadable one throws rather than being replaced, which would orphan its logins.
export async function loadAccounts(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return normalizeAccounts(JSON.parse(text));
}

// Writes a temporary file and renames it over the old one, so a crash mid-write keeps the previous list.
export async function saveAccounts(path, accounts) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(normalizeAccounts(accounts), null, 2)}\n`);
  await rename(temporary, path);
}

export function addAccount(accounts, newId = randomUUID) {
  const account = { id: newId(), label: `Account ${accounts.length + 1}` };
  return { accounts: [...accounts, account], account };
}

// A blank label keeps the old one.
export function renameAccount(accounts, id, label) {
  const clean = cleanLabel(label);
  return accounts.map(account => (account.id === id && clean ? { ...account, label: clean } : account));
}

export function removeAccount(accounts, id) {
  return accounts.filter(account => account.id !== id);
}

// The tab to show after removing one: the next tab, else the previous one, else none.
export function neighborOf(accounts, id) {
  const index = accounts.findIndex(account => account.id === id);
  if (index === -1) return null;
  return (accounts[index + 1] ?? accounts[index - 1])?.id ?? null;
}
