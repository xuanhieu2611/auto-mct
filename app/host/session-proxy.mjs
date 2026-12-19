// A panel's stand-ins for its account's sessions, which run in the session host (app/sessions.mjs). Pure: no
// electron import. Each stand-in has the session's own shape, so the shared panels render it unchanged: the
// latest snapshot and busy state the host pushed, subscribe, and the session's actions sent as plain commands.
// It reaches main only through `bridge`:
// - attachSessions(): asks for every session's current snapshot.
// - sessionCommand({ id, session, action, args }): sends one action.
// - onSession(listener): calls listener with { type: 'update', session, snapshot, busy }, { type: 'reply', id, error },
//   or { type: 'host-gone' }, in the order the host sent them, so a reply comes after the updates it caused.
const SESSIONS = {
  training: { actions: ['saveSettings', 'start', 'stop', 'approveTrip', 'stopTrip'], busy: ['busy', 'trainingBusy', 'tripBusy'] },
  dungeon: { actions: ['start', 'stop', 'check'], busy: ['busy'] },
  skill: { actions: ['check', 'select', 'prepare', 'approve', 'cancel', 'setAuto', 'stopAuto'], busy: ['busy'] },
};

// Resolves { training, dungeon, skill } once the host has sent each one's snapshot.
export function connectSessions(bridge) {
  const pending = new Map();
  let nextId = 1;
  const states = {};
  const proxies = {};

  function command(session, action, args) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      bridge.sessionCommand({ id, session, action, args });
    });
  }

  for (const [name, { actions, busy }] of Object.entries(SESSIONS)) {
    const state = { snapshot: null, busy: {}, listeners: new Set() };
    states[name] = state;
    const proxy = {
      snapshot: () => state.snapshot,
      // Returns a function that detaches the listener. Detaching never stops anything.
      subscribe(listener) {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
      },
    };
    for (const key of busy) proxy[key] = () => state.busy[key] === true;
    for (const action of actions) proxy[action] = (...args) => command(name, action, args);
    proxies[name] = proxy;
  }
  // The host looks a phó bản up by its ID.
  proxies.dungeon.start = (dungeon, loot) => command('dungeon', 'start', [dungeon?.id, loot]);

  return new Promise((resolve) => {
    const ready = () => Object.values(states).every(state => state.snapshot);
    bridge.onSession((message) => {
      if (message.type === 'update' && Object.hasOwn(states, message.session)) {
        const state = states[message.session];
        state.snapshot = message.snapshot;
        state.busy = message.busy ?? {};
        for (const listener of [...state.listeners]) listener(state.snapshot);
        if (ready()) resolve(proxies);
      } else if (message.type === 'reply') {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error));
        else entry.resolve();
      } else if (message.type === 'host-gone') {
        for (const { reject } of pending.values()) reject(new Error('The session host stopped.'));
        pending.clear();
      }
    });
    bridge.attachSessions();
  });
}
