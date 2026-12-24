// Main's side of the session host (sessions.mjs). Pure: no electron import, so tests wire it to a host directly.
// Main only relays: each call or port message names its account, and goes to that account's game view, document
// IDs, port relay, storage, or panel. Calls for different accounts never wait on each other.
// - viewsOf(accountId): the account's entry, or undefined once it is removed.
// - post(message): sends to the host this link belongs to. A new host gets a new link, so a late reply can't
//   reach a host that never asked.
// - url(views), run(views, code), inject(views, files): the trusted game-view calls, in that account's view.
// - storage: { get(views, area, keys), set(views, area, items) }, the account's storage areas.
// - toPanel(views, message): sends to that account's panel.
// - running(views, running): whether any of the account's routines runs, for the tab strip.
// - link(views, link): how the account's connection is, `online`, `reconnecting`, or `login`, for the tab strip.
// - alert(views, message): news about the account for a player looking elsewhere.
import { NO_RECEIVER } from './ports.mjs';

export function createSessionLink({ viewsOf, post, url, run, inject, storage, toPanel, running, link = () => {}, alert = () => {} }) {
  // What the host may ask of an account. Scripts run only in the document the host names, and a reply from a
  // page that has since changed is refused.
  const methods = {
    url: views => url(views),
    run: (views, { code, documentId }) => views.documents.run(documentId, () => run(views, String(code))),
    inject: (views, { files, documentId }) => views.documents.run(documentId, () => inject(views, Array.from(files, String))),
    storageGet: (views, area, keys) => storage.get(views, area, keys == null ? null : Array.from(keys, String)),
    storageSet: (views, area, items) => storage.set(views, area, items),
  };

  async function answer({ callId, accountId, method, args }) {
    try {
      const views = viewsOf(accountId);
      if (!views) throw new Error(`No account ${accountId}.`);
      if (!Object.hasOwn(methods, method)) throw new Error(`Unknown call ${method}.`);
      const value = await methods[method](views, ...(Array.isArray(args) ? args : []));
      post({ type: 'reply', callId, value });
    } catch (error) {
      post({ type: 'reply', callId, error: String(error?.message ?? error) });
    }
  }

  return {
    receive(message) {
      if (message.type === 'call') {
        void answer(message);
        return;
      }
      const { accountId, portId } = message;
      const views = viewsOf(accountId);
      switch (message.type) {
        case 'port-connect':
          if (views) views.ports.connect({ portId, documentId: message.documentId, name: message.name });
          else post({ type: 'port', accountId, event: { type: 'disconnect', portId, error: NO_RECEIVER } });
          return;
        case 'port-message':
          views?.ports.hostMessage(portId, message.message);
          return;
        case 'port-disconnect':
          views?.ports.hostDisconnect(portId);
          return;
        case 'panel':
          if (views) toPanel(views, message.message);
          return;
        case 'running':
          if (views) running(views, message.running === true);
          return;
        case 'link':
          if (views) link(views, String(message.link));
          return;
        case 'alert':
          if (views) alert(views, String(message.message));
          return;
      }
    },
    // A port event from an account's relay, for the host.
    portToHost: (accountId, channel, portId, payload) => post({
      type: 'port',
      accountId,
      event: channel === 'port:message' ? { type: 'message', portId, message: payload } : { type: 'disconnect', portId, error: payload },
    }),
  };
}
