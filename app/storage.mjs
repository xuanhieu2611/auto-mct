// One chrome.storage area for an account: in a JSON file when given a path, otherwise in memory.
// Pure: no electron import, so tests load it directly. Values are JSON, as in Chrome.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const copy = value => JSON.parse(JSON.stringify(value));

// A missing file is empty. An unreadable one throws rather than being replaced, which would lose its settings.
async function readItems(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  const items = JSON.parse(text);
  return items && typeof items === 'object' && !Array.isArray(items) ? items : {};
}

// Writes a temporary file and renames it over the old one, so a crash mid-write keeps the previous items.
async function writeItems(path, items) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(items)}\n`);
  await rename(temporary, path);
}

export function createStorageArea(path = null) {
  let loading = null;
  let writing = Promise.resolve();
  let removed = false;
  // Every call shares the one loaded object.
  const ready = () => (loading ??= path ? readItems(path) : Promise.resolve({}));

  return {
    // keys is an array of strings, or null for everything. Only stored keys come back.
    async get(keys) {
      const stored = await ready();
      const wanted = keys == null ? Object.keys(stored) : keys.filter(key => Object.hasOwn(stored, key));
      return copy(Object.fromEntries(wanted.map(key => [key, stored[key]])));
    },
    // Merges items into what is stored. Writes go one at a time, in order, each with the state at its call.
    // Resolves the keys whose value changed, as chrome.storage.onChanged reports them.
    async set(newItems) {
      if (!newItems || typeof newItems !== 'object' || Array.isArray(newItems)) throw new TypeError('Storage items must be an object.');
      const stored = await ready();
      if (removed) throw new Error('This storage area was removed.');
      const items = copy(newItems);
      const changes = {};
      for (const [key, newValue] of Object.entries(items)) {
        if (!Object.hasOwn(stored, key)) changes[key] = { newValue: copy(newValue) };
        else if (JSON.stringify(stored[key]) !== JSON.stringify(newValue)) changes[key] = { oldValue: stored[key], newValue: copy(newValue) };
      }
      Object.assign(stored, items);
      if (path) {
        const snapshot = copy(stored);
        const write = writing.catch(() => {}).then(() => writeItems(path, snapshot));
        writing = write;
        await write;
      }
      return changes;
    },
    // Refuses later writes, lets a pending one finish, then deletes the file, so no write brings it back.
    async remove() {
      removed = true;
      await writing.catch(() => {});
      if (path) await rm(path, { force: true });
    },
  };
}
