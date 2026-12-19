// The shared panel's stand-ins for the shown account's sessions, which run in the session host (app/sessions.mjs).
// Pure: no electron import. Each stand-in has the session's own shape, so the shared panels render it unchanged:
// the latest snapshot and busy state the host pushed, subscribe, and the session's actions sent as plain commands.
// It reaches main only through `bridge`:
// - ready(): says the panel listens, so main shows the selected account.
// - sessionCommand({ accountId, view, id, session, action, args }): sends one action, tagged with the account and
//   the showing it was rendered for.
// - onMessage(listener): calls listener with { type: 'show', accountId, view }, { type: 'update', accountId, session,
//   snapshot, busy }, { type: 'reply', accountId, id, error }, or { type: 'host-gone' }, in the order main sent them,
//   so a reply comes after the updates it caused.
const SESSIONS = {
  training: { actions: ['saveSettings', 'start', 'stop', 'approveTrip', 'stopTrip'], busy: ['busy', 'trainingBusy', 'tripBusy'] },
  dungeon: { actions: ['start', 'stop', 'check'], busy: ['busy'] },
  skill: { actions: ['check', 'select', 'prepare', 'approve', 'cancel', 'setAuto', 'stopAuto'], busy: ['busy'] },
};

// `loading(accountId)` runs as soon as main shows an account, or null for none, so nothing of the account shown
// before stays on screen. `show({ accountId, sessions })` follows once that account's every snapshot has come, with
// fresh stand-ins for this showing only. A showing replaced before then never shows, and stand-ins of an earlier
// showing hear no more updates; their commands still settle.
export function connectPanel(bridge, { loading, show }) {
  const pending = new Map();
  let nextId = 1;
  let current = null;

  function command(accountId, view, session, action, args) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      bridge.sessionCommand({ accountId, view, id, session, action, args });
    });
  }

  function showing(accountId, view) {
    const states = {};
    const sessions = {};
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
      for (const action of actions) proxy[action] = (...args) => command(accountId, view, name, action, args);
      sessions[name] = proxy;
    }
    // The host looks a phó bản up by its ID.
    sessions.dungeon.start = (dungeon, loot) => command(accountId, view, 'dungeon', 'start', [dungeon?.id, loot]);
    return { accountId, states, sessions, shown: false };
  }

  bridge.onMessage((message) => {
    switch (message.type) {
      case 'show':
        current = message.accountId ? showing(message.accountId, message.view) : null;
        loading(message.accountId ?? null);
        return;
      case 'update': {
        if (current?.accountId !== message.accountId || !Object.hasOwn(current.states, message.session)) return;
        const state = current.states[message.session];
        state.snapshot = message.snapshot;
        state.busy = message.busy ?? {};
        for (const listener of [...state.listeners]) listener(state.snapshot);
        if (!current.shown && Object.values(current.states).every(entry => entry.snapshot)) {
          current.shown = true;
          show({ accountId: current.accountId, sessions: current.sessions });
        }
        return;
      }
      case 'reply': {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error));
        else entry.resolve();
        return;
      }
      case 'host-gone':
        for (const { reject } of pending.values()) reject(new Error('The session host stopped.'));
        pending.clear();
    }
  });
  bridge.ready();
}
