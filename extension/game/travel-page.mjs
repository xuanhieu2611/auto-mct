// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Walks to a remembered spot, or up to an NPC, with the client's own auto-travel (`travel:to`), the
// route finder behind the world map's walk and the task links. For return to a saved spot, the
// client's auto:bay may first request a server-confirmed free VIP flight. It never selects paid flight.
export function travelPage(command, origin, characterId, runId, spot = {}) {
  const key = Symbol.for('auto-mct.travel-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('No trip is running.');
    if (command === 'stop') previous.stop('Stopped. The character halts on its current tile.', true);
    else previous.renew();
    return previous.status();
  }
  if (command !== 'here' && command !== 'start') return report('Unknown trip command.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for auto-travel.');
  }

  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  const distance = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID, like the client's own NPC lookups.
  const npcActor = id => {
    const actor = scene?.chars?.get?.(0xc0000000 + id);
    return actor?.kind === 2 && actor.cfgId === id && tile(actor.tx) && tile(actor.ty) ? actor : null;
  };
  const tiedToCharacter = () => Number.isSafeInteger(characterId) && characterId > 0 && game?.self?.id === characterId;
  // The map and tile the client's own travel would start from.
  function current() {
    const info = scene?.info;
    const player = scene?.main;
    if (!tiedToCharacter() || game.loading || !Number.isSafeInteger(info?.id) || info.id <= 0
      || !tile(player?.tx) || !tile(player?.ty)) return null;
    return { sceneId: info.id, sceneName: typeof info.name === 'string' ? info.name : '', tx: player.tx, ty: player.ty };
  }
  if (!client || !scene) return report('Game client not found. Enter the game and try again.');
  // A map still loading is worth another try, for example right after the game sends a dead character to town.
  if (command === 'here') {
    const here = current();
    return here ? { active: false, message: '', spot: here } : { ...report('Wait until your character is on a loaded map, then try again.'), retry: true };
  }
  // A host that keeps hidden pages at full speed, like the desktop app, can walk while the page is hidden.
  const runsHidden = spot?.runsHidden === true;

  if (previous?.status().active) return report('A trip is already running in this tab.');
  const npcId = Number.isSafeInteger(spot?.npcId) && spot.npcId > 0 ? spot.npcId : 0;
  // A whole map, like the world map's gate rows: the client walks through the portal and stops on arrival.
  const anywhere = !npcId && spot?.anywhere === true;
  // The client walks up to an NPC when given its ID, or to the nearest walkable tile of a spot.
  const destination = npcId ? { sceneId: spot.sceneId, npcId }
    : anywhere ? { sceneId: spot.sceneId } : { sceneId: spot?.sceneId, tx: spot?.tx, ty: spot?.ty };
  if (!Number.isSafeInteger(destination.sceneId) || destination.sceneId <= 0
    || (!npcId && !anywhere && (!tile(destination.tx) || !tile(destination.ty)))) {
    return report('Remember a spot first.');
  }
  if (spot.origin !== origin || spot.characterId !== characterId) return report('That spot was saved for another character or server.');
  const mapName = typeof spot.sceneName === 'string' && spot.sceneName ? spot.sceneName : `map ${destination.sceneId}`;
  const label = npcId
    ? `${typeof spot.npcName === 'string' && spot.npcName ? spot.npcName : 'the NPC'} in ${mapName}`
    : anywhere ? mapName : `${mapName} (${destination.tx}, ${destination.ty})`;
  // The client stops within a couple of tiles of an NPC; talking works from a little further.
  const npcReach = 4;
  const arrivedNear = here => {
    if (!here || here.sceneId !== destination.sceneId) return false;
    const actor = npcId ? npcActor(npcId) : null;
    return npcId ? actor !== null && distance(here, actor) <= npcReach : anywhere || distance(here, destination) <= 1;
  };
  if (!tiedToCharacter() || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof game.travelActive !== 'function' || typeof game.canAct !== 'boolean') {
    return report('Auto-travel is unavailable. Enter the game and try again.');
  }
  const start = current();
  if (!start) return { ...report('Wait until the map has loaded, then try again.'), retry: true };
  const player = scene.main;
  if (client.socket?.open !== true) return report('The game connection closed.');
  if (!runsHidden && document.visibilityState !== 'visible') return report('Keep the game tab visible.');
  if (player.dead) return report('Revive first, then go back.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active) return report('Stop Tự Đánh first.');
  if (game.auto?.state?.isStart === true) return report('Turn off the game’s built-in Tự Đánh first.');
  if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return report('Stop the standalone automation first.');
  if (game.travelActive()) return report('The game is already auto-traveling. Cancel that trip first.');
  if (game.canAct !== true || player.moving || game.route || game.keyWalking) {
    // A runner handing over from Tự Đánh can try again once the last walk finishes.
    return { ...report('Stop moving and finish the current action first.'), retry: true };
  }
  if (arrivedNear(start)) return report(`Already at ${label}.`, true);

  const leaseMs = 2000;
  // Long enough for several maps on foot; the client stops on its own when a hop stalls.
  const maxTripMs = 10 * 60000;
  // world.json may still be loading when the request is sent.
  const answerMs = 8000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  // Set when the client's walk was halted by something other than the player; see finished().
  let halted = false;
  // These are the destinations in the inspected client's own auto:bay candidate list. Restricting
  // the request to an exact candidate makes the saved map the closest possible destination.
  const flightMaps = new Set([20002, 20010, 20006, 20009, 20003, 20004, 20005, 20007, 20001, 20015, 20011, 20012, 20013, 20014, 20212]);
  const buffs = game.buffStore;
  const flight = spot.vipFlight === true && !npcId && !anywhere && start.sceneId !== destination.sceneId
    && flightMaps.has(destination.sceneId) && buffs?.selfId === characterId && Array.isArray(buffs.own)
    && buffs.own.some(buff => buff?.id === 80000 && buff.endAt > now());
  let flightWaiting = flight;
  let walkRequestedAt = began;
  let message = flight ? `Checking free VIP travel to ${mapName}…` : `Walking to ${label}…`;
  let started = null;
  let ended = null;
  let timer;
  // The client reports a whole-map trip with tile -1.
  const ours = event => event?.sceneId === destination.sceneId
    && (npcId ? event.npcId === npcId : !(event.npcId > 0)
      && (anywhere ? !(event.tx >= 0) : event.tx === destination.tx && event.ty === destination.ty));
  // The handlers only record. Stopping inside the client's emit loop could skip its other listeners.
  const onStarted = event => { if (active && !ended) started = event ?? {}; };
  const onEnded = event => { if (active && !ended) ended = event ?? {}; };
  const reasons = {
    dead: 'The character died. Trip stopped.',
    corrected: 'The server corrected your position. Trip stopped.',
    'wrong-scene': 'Ended up on an unexpected map. Trip stopped.',
    timeout: 'Could not get through a portal. Trip stopped.',
    stalled: 'The character stopped making progress. Trip stopped.',
    'no-path': 'The game found no walking route to the spot.',
    manual: 'Manual movement. Trip stopped.',
    cancelled: 'Trip cancelled.',
    replaced: 'Another trip replaced this one.',
    error: 'The game’s auto-travel failed. Trip stopped.',
    busy: 'The character can’t move right now.',
    level: 'Your level is too low for a map on the route.',
    unreachable: 'The game found no walking route to that map.',
    unknown: 'The game doesn’t know that map.',
    'no-world': 'The game could not load its world map. Try again later.',
  };

  function stop(reason, cancel = false) {
    if (!active) return;
    active = false;
    message = reason;
    clearInterval(timer);
    bus.off('travel:started', onStarted);
    bus.off('travel:ended', onEnded);
    window.removeEventListener('pagehide', pageHidden);
    document.removeEventListener('visibilitychange', visibility);
    if (!cancel || ended) return;
    // A trip that started and hasn't ended came from this request: replacing it would have ended ours.
    // The client halts on the current tile and reports `cancelled`.
    if (started) {
      if (game.travelActive()) bus.emit('travel:cancel');
      return;
    }
    // world.json may still be loading, so the client can start this trip after we stop.
    const late = event => {
      if (!ours(event) && !(event?.npcId > 0)) return;
      bus.off('travel:started', late);
      setTimeout(() => bus.emit('travel:cancel'), 0);
    };
    bus.on('travel:started', late);
    setTimeout(() => bus.off('travel:started', late), 30000);
  }
  const pageHidden = () => stop('The game tab is no longer visible. Trip cancelled.', true);
  const visibility = () => { if (!runsHidden && document.visibilityState !== 'visible') pageHidden(); };

  function finished() {
    const event = ended;
    if (!ours(event)) {
      // With no walking route, the client may walk to an NPC that teleports there instead.
      return stop(event.npcId > 0
        ? 'No walking route to that map. The game pointed to a teleport NPC instead; entering may cost đồng.'
        : 'The game’s auto-travel ended for a different destination.');
    }
    if (event.ok !== true) {
      // The client reports `manual` whenever its route changes under it. With no click route or key walk
      // taking over, the game itself halted the character, as when a long walk on foot makes it mount.
      // A server correction never comes from the player either.
      const gameHalted = event.reason === 'manual' && game.route === null && !game.keyWalking;
      halted = gameHalted || event.reason === 'corrected';
      if (gameHalted) return stop('The game halted the character mid-walk. Trip stopped.');
      const detail = typeof event.detail === 'string' && event.detail ? ` ${event.detail}` : '';
      return stop(event.reason === 'refused' ? `The game refused a portal.${detail}` : reasons[event.reason] ?? 'The game stopped auto-travel.');
    }
    const here = current();
    if (!here || here.sceneId !== destination.sceneId) return stop('The game reported arrival, but on a different map.');
    if (npcId) {
      arrived = arrivedNear(here);
      return stop(arrived ? `Arrived at ${label}.` : `The game reported arrival, but ${label} isn’t in reach.`);
    }
    if (anywhere) {
      arrived = true;
      return stop(`Arrived at ${label}.`);
    }
    const off = distance(here, destination);
    arrived = off <= 2;
    stop(arrived ? `Arrived at ${label}.` : `Stopped ${off} tiles from ${label}. That tile may be blocked.`);
  }

  function tick() {
    const at = now();
    if (ended) return finished();
    if (at >= expires) return stop('Panel disconnected. Trip cancelled.', true);
    if (at - began >= maxTripMs) return stop('The trip took too long and was cancelled.', true);
    if (window.vlcm !== client || client.scene !== scene || !tiedToCharacter()) return stop('The game or character changed. Trip cancelled.', true);
    if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return stop('The game page changed.', true);
    if (client.socket?.open !== true) return stop('The game connection closed.');
    if (flightWaiting && !started) {
      const here = current();
      if (here && here.sceneId === destination.sceneId) {
        flightWaiting = false;
        walkRequestedAt = at;
        message = `Walking to ${label}…`;
        try { bus.emit('travel:to', { ...destination }); }
        catch { return stop('The game’s auto-travel failed to start.', true); }
        if (ended) return finished();
      } else {
        if (at - began >= 15000) return stop('VIP travel was not confirmed. Check the game before trying again.', true);
        return;
      }
    }
    // The client's free-flight request can fall back to its ordinary walk instead.
    if (flightWaiting && started) flightWaiting = false;
    if (started && !ours(started)) {
      return stop('No walking route to that map. The game pointed to a teleport NPC instead; entering may cost đồng.', true);
    }
    if (!started) {
      if (at - walkRequestedAt >= answerMs) stop('The game did not start auto-travel.', true);
      return;
    }
    const here = current();
    message = here && here.sceneId !== destination.sceneId && here.sceneName
      ? `Walking to ${label}… Now in ${here.sceneName}.`
      : `Walking to ${label}…`;
  }

  const status = () => ({ active, message, arrived, ...(halted ? { halted } : {}), ...(active && flightWaiting ? { vipPending: true } : {}) });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      if (now() >= expires) stop('Panel disconnected. Trip cancelled.', true);
      else expires = now() + leaseMs;
    },
  };
  bus.on('travel:started', onStarted);
  bus.on('travel:ended', onEnded);
  window.addEventListener('pagehide', pageHidden);
  document.addEventListener('visibilitychange', visibility);
  try {
    // No range: walk to the nearest walkable tile of the spot itself.
    if (flight) bus.emit('auto:bay', { sceneId: destination.sceneId, walk: { ...destination } });
    else bus.emit('travel:to', { ...destination });
  } catch {
    stop('The game’s auto-travel failed to start.', true);
    return status();
  }
  // Refusals, same-spot arrivals, and teleport-NPC fallbacks are decided inside the emit call.
  if (ended) finished();
  else if (started) tick();
  if (active) {
    timer = setInterval(() => {
      try { tick(); }
      catch { stop('Travel state changed. Trip cancelled.', true); }
    }, 200);
  }
  return status();
}
