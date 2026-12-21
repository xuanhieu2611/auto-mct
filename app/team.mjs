// The session host's coordination channel, through which one account's routines read their teammates' state and wait
// for it, as Arena 3v3 needs. Pure: no electron import, and nothing here sends anything to a game.
// Each account joins once, when the host opens it, and its sessions get the returned member as `api.host.team`:
// - available: true. The extension's stand-in (extension/runner/team.mjs) has false and never finds a teammate.
// - publish(patch): merges known fields into this account's state: `name` (character name), `server`, `map`,
//   `party` (party ID), and `phase` (what the account's routine is doing, in that routine's own words). Each value is a
//   short string, a finite number, or null.
// - read(name): the state of the teammate whose character is `name`, as a frozen copy, or null when that teammate is
//   unavailable: no other account published that name, it left, or two accounts did, or its server differs from ours.
// - subscribe(name, listener): calls listener(state or null) after each change to what read(name) returns, until the
//   returned function is called. Listeners run on a later microtask, so publishing never waits for a teammate.
// - wait(name, test, { timeoutMs, signal }): resolves { state } once test(read(name)) holds, checked now and after
//   each change, or { state, timedOut: true } or { state, stopped: true } when the time runs out or the signal aborts.
// - leave(): what the host calls when the account is removed. Teammates then read it as unavailable, and the
//   member's own calls publish nothing and find nobody.
// There is no shared queue or lock: an account's publish and read touch only this map, and never wait on another.

export const TEAM_FIELDS = Object.freeze(['name', 'server', 'map', 'party', 'phase']);
const MAX_TEXT = 100;

function checkValue(field, value) {
  if (value === null || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (typeof value === 'string' && value.length <= MAX_TEXT) return value;
  throw new TypeError(`Invalid team ${field}`);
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

  function find(accountId, name) {
    const self = members.get(accountId);
    if (!self || typeof name !== 'string' || !name) return null;
    const matches = [];
    for (const [id, { state }] of members) {
      if (id === accountId || state.name !== name) continue;
      if (typeof self.state.server === 'string' && typeof state.server === 'string' && self.state.server !== state.server) continue;
      matches.push(state);
    }
    return matches.length === 1 ? matches[0] : null;
  }

  function join(accountId) {
    if (members.has(accountId)) throw new Error(`Account ${accountId} already joined the team.`);
    members.set(accountId, { state: Object.freeze({}) });
    changed();
    const read = name => find(accountId, name);

    function subscribe(name, listener) {
      let last = read(name);
      const watcher = () => {
        const now = read(name);
        if (now === last) return;
        last = now;
        listener(now);
      };
      watchers.add(watcher);
      return () => { watchers.delete(watcher); };
    }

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
      subscribe,
      wait(name, test, { timeoutMs, signal } = {}) {
        return new Promise((resolve) => {
          let timer = null;
          let off = () => {};
          const end = (result) => {
            off();
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(result);
          };
          const onAbort = () => end({ state: read(name), stopped: true });
          const check = (state) => {
            if (test(state)) end({ state });
          };
          if (signal?.aborted) return onAbort();
          const state = read(name);
          if (test(state)) return resolve({ state });
          off = subscribe(name, check);
          signal?.addEventListener('abort', onAbort);
          if (timeoutMs !== undefined) timer = setTimeout(() => end({ state: read(name), timedOut: true }), timeoutMs);
        });
      },
      leave() {
        if (members.delete(accountId)) changed();
      },
    };
  }

  return { join };
}
