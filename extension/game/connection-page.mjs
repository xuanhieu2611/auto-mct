// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Reads the game's own connection and never touches it: the H5 client reconnects by itself after a drop, retrying for
// up to 30 minutes, and says so on its bus. The first read leaves a listener on that bus, which only takes notes, so
// a drop shorter than the time between two reads is still seen.
// `state` is:
// - online: in the game, with the map loaded.
// - reconnecting: the connection is down, up but not back in the game yet, or silent for 30 s, which the client
//   itself only notices on a visible page.
// - login: the client gave up, or no character has entered the game on this page.
// - kicked: the server or the client ended the session, with its `reason`. `elsewhere` says the account is used
//   somewhere else.
// `droppedMs` is how long ago the connection last dropped on this page, or null.
export function connectionPage(command, origin) {
  if (command !== 'read' || location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return { state: 'login' };
  const client = window.vlcm;
  const { game, scene, bus, socket } = client ?? {};
  if (!game || !socket || typeof bus?.on !== 'function') return { state: 'login' };
  const key = Symbol.for('auto-mct.connection');
  let notes = window[key];
  if (notes?.bus !== bus) {
    notes = window[key] = { bus, droppedAt: null, down: false, gaveUp: false, kicked: null, bytes: null, bytesAt: 0 };
    const own = notes;
    const drop = () => {
      own.droppedAt = performance.now();
      own.down = true;
    };
    // The client closes on purpose, as `expected`, when it redials or changes server, such as for a 3vs3 match.
    bus.on('net:state', event => { if (event?.state === 'closed' && event.expected !== true) drop(); });
    bus.on('net:relog', event => {
      if (event?.state === 'retry') drop();
      if (event?.state === 'giveup') own.gaveUp = true;
    });
    bus.on('kick', event => {
      drop();
      own.kicked = typeof event?.reason === 'string' ? event.reason.trim().slice(0, 200) : '';
    });
    // The server sends the character again on every entry into the game.
    bus.on('self:info', () => Object.assign(own, { down: false, gaveUp: false, kicked: null }));
  }
  const at = performance.now();
  const bytes = socket.stats?.inBytes;
  if (bytes !== notes.bytes) Object.assign(notes, { bytes, bytesAt: at });
  const silent = Number.isFinite(bytes) && at - notes.bytesAt >= 30_000;
  const characterId = Number.isSafeInteger(game.self?.id) && game.self.id > 0 ? game.self.id : null;
  const facts = { characterId, droppedMs: notes.droppedAt === null ? null : Math.max(0, at - notes.droppedAt) };
  if (notes.kicked !== null) {
    return { ...facts, state: 'kicked', reason: notes.kicked, elsewhere: /ở nơi khác/i.test(notes.kicked.normalize('NFC')) };
  }
  if (notes.gaveUp || characterId === null) return { ...facts, state: 'login' };
  if (notes.down || silent || socket.open !== true || game.loading || !scene?.main) return { ...facts, state: 'reconnecting' };
  return { ...facts, state: 'online' };
}
