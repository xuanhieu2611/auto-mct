// Main's side of the window's one side panel. Pure: no electron import, so tests wire it to a session host directly.
// The panel shows the selected account. Every account's sessions keep running in the session host whichever one it
// shows; this only decides what the panel is sent and which of its commands go through.
// - hasAccount(accountId): whether the account is still open.
// - toHost(message): posts to the session host.
// - toPanel(message): sends to the panel on its one ordered channel: { type: 'show', accountId, view },
//   { type: 'update', accountId, session, snapshot, busy }, { type: 'reply', accountId, id, error }, or { type: 'host-gone' }.
//   `view` numbers each showing, and the panel tags every command with the one it was rendered for.

// Stopping, cancelling, and saving an account's own settings are safe on the account a control was rendered for, so
// they go through even after the panel moved on. Anything that starts, approves, or spends needs the panel to still
// show that same rendering of that account; otherwise it is refused, never redirected.
const ANY_TIME = new Set(['training.saveSettings', 'training.stop', 'training.stopTrip', 'dungeon.stop', 'skill.cancel', 'skill.stopAuto']);
const anyTime = (session, action, args) => ANY_TIME.has(`${session}.${action}`) || (session === 'skill' && action === 'setAuto' && args[0] !== true);

export const STALE_COMMAND = 'The panel shows another account now, so this was not sent.';

export function createPanelLink({ hasAccount, toHost, toPanel }) {
  let ready = false;
  let shown = null;
  let view = 0;

  function present() {
    view++;
    if (!ready) return;
    toPanel({ type: 'show', accountId: shown, view });
    if (shown) toHost({ type: 'attach', accountId: shown });
  }

  return {
    // The selected account, or null with none.
    show(accountId) {
      shown = accountId ?? null;
      present();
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
      toHost({ type: 'panel-gone' });
    },
    // A restarted session host has every account open again, all stopped.
    hostStarted() {
      if (ready && shown) toHost({ type: 'attach', accountId: shown });
    },
    hostGone() {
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
      if (!ready || (message.type === 'update' && accountId !== shown)) return;
      toPanel({ ...message, accountId });
    },
  };
}
