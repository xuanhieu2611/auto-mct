// The session host's coordination channel, through which one account's routines read their teammates' state and wait
// for it, as Arena 3v3 needs. Pure: no electron import, and nothing here sends anything to a game.
// Each account joins once, when the host opens it, and its sessions get the returned member as `api.host.team`:
// - available: true. The extension's stand-in (extension/runner/team.mjs) has false and never finds a teammate.
// - publish(patch): merges known fields into this account's state: `name` (character name), `server`, `map`,
//   `party` (party ID), `role` ('leader', 'member', or null: the account's part in a team routine), and `phase` (what
//   the account's routine is doing, in that routine's own words). Each value is a short string, a finite number, or
//   null; `role` is only one of its three.
// - read(name): the state of the teammate whose character is `name`, as a frozen copy, or null when that teammate is
//   unavailable: no other account published that name, it left, or two accounts did, or its server differs from ours.
// - others(): the states of every other account that published a name and is on our server, as a frozen list of
//   frozen copies in the order the accounts joined. Unlike read, two accounts with one name are both listed, so a
//   routine that finds its team this way can tell.
// - subscribe(name, listener): calls listener(state or null) after each change to what read(name) returns, until the
//   returned function is called. Listeners run on a later microtask, so publishing never waits for a teammate.
// - subscribeOthers(listener): the same for others(), calling listener(list) after each change to it.
// - wait(name, test, { timeoutMs, signal }): resolves { state } once test(read(name)) holds, checked now and after
//   each change, or { state, timedOut: true } or { state, stopped: true } when the time runs out or the signal aborts.
// - waitOthers(test, { timeoutMs, signal }): the same for others(), resolving { others } with the list.
// - leave(): what the host calls when the account is removed. Teammates then read it as unavailable, and the
//   member's own calls publish nothing and find nobody.
// There is no shared queue or lock: an account's publish and read touch only this map, and never wait on another.

export const TEAM_FIELDS = Object.freeze(['name', 'server', 'map', 'party', 'role', 'phase']);
export const TEAM_ROLES = Object.freeze(['leader', 'member']);
const MAX_TEXT = 100;
const NOBODY = Object.freeze([]);

function checkValue(field, value) {
  if (field === 'role') {
    if (value === null || TEAM_ROLES.includes(value)) return value;
    throw new TypeError(`Invalid team ${field}`);
  }
  if (value === null || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (typeof value === 'string' && value.length <= MAX_TEXT) return value;
  throw new TypeError(`Invalid team ${field}`);
}

// Resolves once test(get()) holds, checked now and after each change `listen` reports, as { [key]: value }, with
// timedOut or stopped set when the time runs out or the signal aborts first.
function waitFor(key, get, listen, test, { timeoutMs, signal } = {}) {
  return new Promise((resolve) => {
    let timer = null;
    let off = () => {};
    const end = (extra = {}) => {
      off();
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ [key]: get(), ...extra });
    };
    const onAbort = () => end({ stopped: true });
    if (signal?.aborted) return onAbort();
    if (test(get())) return end();
    off = listen((now) => {
      if (test(now)) end();
    });
    signal?.addEventListener('abort', onAbort);
    if (timeoutMs !== undefined) timer = setTimeout(() => end({ timedOut: true }), timeoutMs);
  });
}

export function createTeam() {
  // Joined accounts by ID: { state }, where state is frozen and replaced on each publish.
  const members = new Map();
  // Every subscription and wait, each told on a later microtask that something changed.
  const watchers = new Set();
  let pending = false;

  function changed() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      for (const watcher of [...watchers]) {
        try {
          watcher();
        } catch {
          // One account's listener can't break another's.
        }
      }
    });
  }

  // Another account's state counts for `accountId` once it has a name and isn't on a different server.
  function seen(accountId) {
    const self = members.get(accountId);
    if (!self) return null;
    const server = self.state.server;
    const list = [];
    for (const [id, { state }] of members) {
      if (id === accountId || typeof state.name !== 'string' || !state.name) continue;
      if (typeof server === 'string' && typeof state.server === 'string' && server !== state.server) continue;
      list.push(state);
    }
    return list;
  }

  function find(accountId, name) {
    if (typeof name !== 'string' || !name) return null;
    const matches = (seen(accountId) ?? []).filter(state => state.name === name);
    return matches.length === 1 ? matches[0] : null;
  }

  // Calls listener(get()) after each change to what get() returns, comparing with `same`.
  function watch(get, same, listener) {
    let last = get();
    const watcher = () => {
      const now = get();
      if (same(now, last)) return;
      last = now;
      listener(now);
    };
    watchers.add(watcher);
    return () => { watchers.delete(watcher); };
  }

  const sameList = (a, b) => a.length === b.length && a.every((state, index) => state === b[index]);

  function join(accountId) {
    if (members.has(accountId)) throw new Error(`Account ${accountId} already joined the team.`);
    members.set(accountId, { state: Object.freeze({}) });
    changed();
    const read = name => find(accountId, name);
    const others = () => {
      const list = seen(accountId);
      return list?.length ? Object.freeze(list) : NOBODY;
    };
    const subscribe = (name, listener) => watch(() => read(name), Object.is, listener);
    const subscribeOthers = listener => watch(others, sameList, listener);

    return {
      available: true,
      publish(patch) {
        if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('Expected team state.');
        const entry = members.get(accountId);
        if (!entry) return;
        const next = { ...entry.state };
        for (const [field, value] of Object.entries(patch)) {
          if (!TEAM_FIELDS.includes(field)) throw new TypeError(`Unknown team field ${field}`);
          next[field] = checkValue(field, value);
        }
        entry.state = Object.freeze(next);
        changed();
      },
      read,
      others,
      subscribe,
      subscribeOthers,
      wait: (name, test, options) => waitFor('state', () => read(name), listener => subscribe(name, listener), test, options),
      waitOthers: (test, options) => waitFor('others', others, subscribeOthers, test, options),
      leave() {
        if (members.delete(accountId)) changed();
      },
    };
  }

  return { join };
}
