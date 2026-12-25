// Main's side of the window's one side panel. Pure: no electron import, so tests wire it to a session host directly.
// The panel shows the selected account. Every account's sessions keep running in the session host whichever one it
// shows; this only decides what the panel is sent and which of its commands go through.
// - hasAccount(accountId): whether the account is still open.
// - toHost(message): posts to the session host.
// - toPanel(message): sends to the panel on its one ordered channel: { type: 'show', accountId, view, fresh },
//   { type: 'update', accountId, session, snapshot, busy }, { type: 'reply', accountId, id, error }, { type: 'shortcut', name }, or { type: 'host-gone' }.
//   `view` numbers each showing, and the panel tags every command with the one it was rendered for. `fresh` says the
//   panel already has the account's latest snapshots, so it can show them before the host sends them again.

// Stopping, cancelling, and saving an account's own settings are safe on the account a control was rendered for, so
// they go through even after the panel moved on. Anything that starts, approves, or spends needs the panel to still
// show that same rendering of that account; otherwise it is refused, never redirected.
const ANY_TIME = new Set([
  'training.saveSettings', 'training.stop', 'training.stopTrip', 'pk.saveSettings', 'pk.stop', 'dungeon.saveList', 'dungeon.saveSettings', 'dungeon.stop', 'mission.saveSettings', 'mission.stop', 'escort.saveSettings', 'escort.stop', 'assassin.saveSettings', 'assassin.stop', 'arena.saveSettings', 'arena.stop', 'gift.stop', 'daily.saveSettings', 'daily.stop', 'graphics.setOn',
  'skill.stopAuto', 'recovery.stop',
]);
const anyTime = (session, action, args) => ANY_TIME.has(`${session}.${action}`) || (session === 'skill' && action === 'setAuto' && args[0] !== true);

export const STALE_COMMAND = 'The panel shows another account now, so this was not sent.';
const SESSIONS = ['training', 'pk', 'dungeon', 'mission', 'skill', 'escort', 'assassin', 'arena', 'gift', 'daily', 'graphics', 'recovery'];

export function createPanelLink({ hasAccount, toHost, toPanel }) {
  let ready = false;
  let shown = null;
  let view = 0;
  // Per account, the sessions whose latest snapshot the panel got. An update the panel misses, or the host's word
  // that a hidden account changed, makes the account stale until it is shown again.
  const received = new Map();
  const fresh = accountId => SESSIONS.every(name => received.get(accountId)?.has(name));

  function present() {
    view++;
    if (!ready) return;
    toPanel({ type: 'show', accountId: shown, view, fresh: shown !== null && fresh(shown) });
    if (shown) toHost({ type: 'attach', accountId: shown });
  }

  return {
    // The selected account, or null with none.
    show(accountId) {
      shown = accountId ?? null;
      present();
    },
    // The account's sessions ended. If its tab opens again, nothing the panel got of the old ones counts.
    closed(accountId) {
      received.delete(accountId);
    },
    // The panel's page has loaded and listens.
    ready() {
      ready = true;
      present();
    },
    // The panel's page reloaded or crashed. With no Stop control left, every account's routines stop, as closing
    // the panel does in Chrome, and nothing starts again when it loads.
    gone() {
      if (!ready) return;
      ready = false;
      view++;
      received.clear();
      toHost({ type: 'panel-gone' });
    },
    // A keyboard shortcut the panel carries out, 'start' or 'settings'. It comes after the showing it was pressed for.
    shortcut(name) {
      if (ready) toPanel({ type: 'shortcut', name });
    },
    // A restarted session host has every account open again, all stopped.
    hostStarted() {
      if (ready && shown) toHost({ type: 'attach', accountId: shown });
    },
    hostGone() {
      received.clear();
      if (ready) toPanel({ type: 'host-gone' });
    },
    command({ accountId, view: renderedFor, id, session, action, args } = {}) {
      if (!ready || !Number.isSafeInteger(id) || typeof accountId !== 'string' || typeof session !== 'string'
        || typeof action !== 'string' || !Array.isArray(args)) return;
      const refuse = error => toPanel({ type: 'reply', accountId, id, error });
      if (!hasAccount(accountId)) return refuse(`No account ${accountId}.`);
      const current = renderedFor === view && accountId === shown;
      if (!current && !anyTime(session, action, args)) return refuse(STALE_COMMAND);
      toHost({ type: 'command', accountId, id, session, action, args });
    },
    // From the session host. An update reaches the panel only while it shows that account, so a late one can't
    // paint over another account. A reply always does, so the command that asked settles.
    fromHost(accountId, message) {
      if (message.type === 'changed' || (message.type === 'update' && (!ready || accountId !== shown))) {
        received.delete(accountId);
        return;
      }
      if (!ready) return;
      if (message.type === 'update') {
        if (!received.has(accountId)) received.set(accountId, new Set());
        received.get(accountId).add(message.session);
      }
      toPanel({ ...message, accountId });
    },
  };
}
