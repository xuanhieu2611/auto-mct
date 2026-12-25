// The shared panel's stand-ins for the shown account's sessions, which run in the session host (app/sessions.mjs).
// Pure: no electron import. Each stand-in has the session's own shape, so the shared panels render it unchanged:
// the latest snapshot and busy state the host pushed, subscribe, and the session's actions sent as plain commands.
// It reaches main only through `bridge`:
// - ready(): says the panel listens, so main shows the selected account.
// - sessionCommand({ accountId, view, id, session, action, args }): sends one action, tagged with the account and
//   the showing it was rendered for.
// - onMessage(listener): calls listener with { type: 'show', accountId, view, fresh }, { type: 'update', accountId,
//   session, snapshot, busy }, { type: 'reply', accountId, id, value?, error? }, { type: 'shortcut', name }, or
//   { type: 'host-gone' }, in the order main sent them, so a reply comes after the updates it caused.
const SESSIONS = {
  training: { actions: ['saveSettings', 'readCurrentSpot', 'refreshBosses', 'start', 'stop', 'approveTrip', 'stopTrip', 'resetWalkTest'], busy: ['busy', 'trainingBusy', 'tripBusy'] },
  pk: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  dungeon: { actions: ['start', 'startQueue', 'saveList', 'saveSettings', 'stop', 'check'], busy: ['busy'] },
  mission: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  skill: { actions: ['check', 'setAuto', 'stopAuto'], busy: ['busy'] },
  escort: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  assassin: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  arena: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  gift: { actions: ['start', 'stop'], busy: ['busy'] },
  daily: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  graphics: { actions: ['setOn'], busy: ['busy'] },
  market: { actions: ['saveSettings', 'start', 'stop'], busy: ['busy'] },
  recovery: { actions: ['stop'], busy: ['busy'] },
};

// `show({ accountId, sessions })` runs with fresh stand-ins for this showing only, once the account's every snapshot
// is in hand: at once when main says the panel's last ones for it are still its latest, else once the host has sent
// them. Until then `loading(accountId)` runs, with null for no account, so nothing of the account shown before stays
// on screen. A showing replaced before it shows never shows, and stand-ins of an earlier showing hear no more
// updates; their commands still settle. `shortcut(name)` runs for a keyboard shortcut, only while an account shows.
export function connectPanel(bridge, { loading, show, shortcut }) {
  const pending = new Map();
  let nextId = 1;
  let current = null;
  // Per account, the last snapshot and busy state the panel got for each session. Main says when they are current.
  const latest = new Map();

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
    // The host looks a phó bản and a mission up by their IDs.
    sessions.dungeon.start = (dungeon, loot, oneShot, bossSpacing, revive) => command(accountId, view, 'dungeon', 'start', [dungeon?.id, loot, oneShot, bossSpacing, revive]);
    sessions.mission.start = (mission, loot, raise, skip = false) => command(accountId, view, 'mission', 'start', [mission?.id, loot, raise, skip]);
    return { accountId, states, sessions, shown: false };
  }

  bridge.onMessage((message) => {
    switch (message.type) {
      case 'show': {
        current = message.accountId ? showing(message.accountId, message.view) : null;
        const known = current && latest.get(current.accountId);
        if (!message.fresh || !known || !Object.keys(SESSIONS).every(name => known[name])) {
          loading(message.accountId ?? null);
          return;
        }
        for (const name of Object.keys(SESSIONS)) Object.assign(current.states[name], known[name]);
        current.shown = true;
        show({ accountId: current.accountId, sessions: current.sessions });
        return;
      }
      case 'update': {
        if (!Object.hasOwn(SESSIONS, message.session)) return;
        const received = { snapshot: message.snapshot, busy: message.busy ?? {} };
        if (!latest.has(message.accountId)) latest.set(message.accountId, {});
        latest.get(message.accountId)[message.session] = received;
        if (current?.accountId !== message.accountId) return;
        const state = current.states[message.session];
        Object.assign(state, received);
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
        else entry.resolve(message.value);
        return;
      }
      case 'shortcut':
        if (current?.shown) shortcut(message.name);
        return;
      case 'host-gone':
        latest.clear();
        for (const { reject } of pending.values()) reject(new Error('The session host stopped.'));
        pending.clear();
    }
  });
  bridge.ready();
}
