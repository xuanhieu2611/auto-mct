// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Walks to a remembered spot, or up to an NPC, with the client's own auto-travel (`travel:to`), the
// route finder behind the world map's walk and the task links. For a trip that asks for it, to a saved spot or an
// NPC, the client's auto:bay may first request a server-confirmed free VIP flight. It never selects paid flight.
// A trip back to a training spot with `handOver` ends early on the spot's own map, so Tự Đánh can walk the rest
// and fire on the way.
export function travelPage(command, origin, characterId, runId, spot = {}) {
  const key = Symbol.for('auto-mct.travel-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('Không có chuyến đi nào đang chạy.');
    if (command === 'stop') previous.stop('Đã dừng. Nhân vật đứng lại ở ô hiện tại.', true);
    else previous.renew();
    return previous.status();
  }
  if (command !== 'here' && command !== 'start') return report('Lệnh chuyến đi không hợp lệ.');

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
  if (!client || !scene) return report('Không thấy trò chơi. Hãy vào game rồi thử lại.');
  // A map still loading is worth another try, for example right after the game sends a dead character to town.
  if (command === 'here') {
    const here = current();
    return here ? { active: false, message: '', spot: here } : { ...report('Hãy chờ nhân vật vào bản đồ đã tải xong rồi thử lại.'), retry: true };
  }
  // A host that keeps hidden pages at full speed, like the desktop app, can walk while the page is hidden.
  const runsHidden = spot?.runsHidden === true;

  if (previous?.status().active) return report('Đang có một chuyến đi trong tab này rồi.');
  const npcId = Number.isSafeInteger(spot?.npcId) && spot.npcId > 0 ? spot.npcId : 0;
  // A whole map, like the world map's gate rows: the client walks through the portal and stops on arrival.
  const anywhere = !npcId && spot?.anywhere === true;
  // The client walks up to an NPC when given its ID, or to the nearest walkable tile of a spot.
  const destination = npcId ? { sceneId: spot.sceneId, npcId }
    : anywhere ? { sceneId: spot.sceneId } : { sceneId: spot?.sceneId, tx: spot?.tx, ty: spot?.ty };
  if (!Number.isSafeInteger(destination.sceneId) || destination.sceneId <= 0
    || (!npcId && !anywhere && (!tile(destination.tx) || !tile(destination.ty)))) {
    return report('Hãy lưu một điểm trước.');
  }
  if (spot.origin !== origin || spot.characterId !== characterId) return report('Điểm này được lưu cho nhân vật hoặc máy chủ khác.');
  const mapName = typeof spot.sceneName === 'string' && spot.sceneName ? spot.sceneName : `bản đồ ${destination.sceneId}`;
  const label = npcId
    ? `${typeof spot.npcName === 'string' && spot.npcName ? spot.npcName : 'NPC'} ở ${mapName}`
    : anywhere ? mapName : `${mapName} (${destination.tx}, ${destination.ty})`;
  // The client stops within a couple of tiles of an NPC; talking works from a little further.
  const npcReach = 4;
  // With `handOver`, a trip to a spot counts as arrived on the spot's map once it is within this many tiles, once a
  // player hits the character there, or if it dies there: Tự Đánh takes over, with its own walk and death handling.
  // Not beside a gate, where H5 sends a character that stops through it.
  const handOverTiles = 30;
  const handOverHitMs = 3000;
  const handsOver = spot.handOver === true && !npcId && !anywhere;
  let hitAt = -Infinity;
  const besideGate = here => (Array.isArray(scene.info?.trans) ? scene.info.trans : [])
    .some(gate => Math.max(Math.abs(gate?.x - here.tx), Math.abs(gate?.y - here.ty)) <= 2);
  const canHandOver = here => handsOver && !!here && here.sceneId === destination.sceneId && !besideGate(here)
    && (distance(here, destination) <= handOverTiles || now() - hitAt <= handOverHitMs);
  const handedOver = `Đã tới gần ${label}. Tự Đánh đi nốt và đánh trên đường.`;
  const arrivedNear = here => {
    if (!here || here.sceneId !== destination.sceneId) return false;
    const actor = npcId ? npcActor(npcId) : null;
    return npcId ? actor !== null && distance(here, actor) <= npcReach : anywhere || distance(here, destination) <= 1;
  };
  if (!tiedToCharacter() || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof game.travelActive !== 'function' || typeof game.canAct !== 'boolean') {
    return report('Chưa dùng được tự tìm đường. Hãy vào game rồi thử lại.');
  }
  const start = current();
  if (!start) return { ...report('Hãy chờ bản đồ tải xong rồi thử lại.'), retry: true };
  const player = scene.main;
  if (client.socket?.open !== true) return report('Kết nối với game đã đóng.');
  if (!runsHidden && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (player.dead) return report('Hãy hồi sinh trước rồi mới đi về.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active) return report('Hãy dừng Tự Đánh trước.');
  if (game.auto?.state?.isStart === true) return report('Hãy tắt Tự Đánh của game trước.');
  if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return report('Hãy tắt script tự động chạy riêng trước.');
  if (game.travelActive()) return report('Game đang tự tìm đường rồi. Hãy hủy chuyến đó trước.');
  if (game.canAct !== true || player.moving || game.route || game.keyWalking) {
    // A runner handing over from Tự Đánh can try again once the last walk finishes.
    return { ...report('Hãy đứng yên và làm xong thao tác đang dở trước.'), retry: true };
  }
  if (arrivedNear(start)) return report(`Đã ở ${label} rồi.`, true);
  if (canHandOver(start)) return report(handedOver, true);

  const leaseMs = 2000;
  // Long enough for several maps on foot; the client stops on its own when a hop stalls.
  const maxTripMs = spot.bossTravel === true ? 90_000 : 10 * 60000;
  let timedOut = false;
  // world.json may still be loading when the request is sent.
  const answerMs = 8000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  // Set when the client's walk was halted by something other than the player; see finished().
  let halted = false;
  // Set, with `halted`, when the way is blocked: the character stood on one tile, or the client couldn't go on.
  let jammed = false;
  const jamMs = 30_000;
  let stoodOn = '';
  let stoodAt = began;
  // Set when the client's walk finished on the right map but too far from the spot to count as there.
  let short = false;
  // Set when the game has no way there on foot: no route, a level too low, an unknown map, a refused gate, or only a
  // teleport NPC.
  let blocked = false;
  const blockers = new Set(['no-path', 'unreachable', 'level', 'unknown', 'refused']);
  // These are the destinations in the inspected client's own auto:bay candidate list. Restricting
  // the request to an exact candidate makes the saved map the closest possible destination.
  const flightMaps = new Set([20002, 20010, 20006, 20009, 20003, 20004, 20005, 20007, 20001, 20015, 20011, 20012, 20013, 20014, 20212]);
  const buffs = game.buffStore;
  const flight = spot.vipFlight === true && !anywhere && start.sceneId !== destination.sceneId
    && flightMaps.has(destination.sceneId) && buffs?.selfId === characterId && Array.isArray(buffs.own)
    && buffs.own.some(buff => buff?.id === 80000 && buff.endAt > now());
  let flightWaiting = flight;
  let walkRequestedAt = began;
  let message = flight ? `Đang kiểm tra dịch chuyển miễn phí tới ${mapName}…` : `Đang đi tới ${label}…`;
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
  // Whether the player walked, jumped, or acted during the trip. H5 marks a walk or jump of the player's own
  // with `tay`, as Tự Đánh relies on too; its own moves, like mounting for a long walk and walking on, are unmarked.
  let playerInput = false;
  const onWalk = event => { if (event?.tay === true) playerInput = true; };
  const onPad = () => { playerInput = true; };
  const motionKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const onKey = event => { if (event?.isTrusted && motionKeys.has(event.code)) playerInput = true; };
  const onHit = event => {
    if (event?.targetId !== characterId || event.attackerId === characterId) return;
    if (scene.info?.id === destination.sceneId && scene.chars?.get?.(event.attackerId)?.kind === 1) hitAt = now();
  };
  const reasons = {
    dead: 'Nhân vật đã chết. Đã dừng chuyến đi.',
    corrected: 'Máy chủ đã chỉnh lại vị trí của bạn. Đã dừng chuyến đi.',
    'wrong-scene': 'Bị tới một bản đồ không mong đợi. Đã dừng chuyến đi.',
    timeout: 'Không qua được cổng dịch chuyển. Đã dừng chuyến đi.',
    stalled: 'Nhân vật không đi tiếp được. Đã dừng chuyến đi.',
    'no-path': 'Game không tìm được đường đi bộ tới điểm này.',
    manual: 'Bạn tự di chuyển. Đã dừng chuyến đi.',
    cancelled: 'Đã hủy chuyến đi.',
    replaced: 'Một chuyến đi khác đã thay chuyến này.',
    error: 'Tự tìm đường của game bị lỗi. Đã dừng chuyến đi.',
    busy: 'Nhân vật hiện không di chuyển được.',
    level: 'Cấp của bạn quá thấp cho một bản đồ trên đường đi.',
    unreachable: 'Game không tìm được đường đi bộ tới bản đồ đó.',
    unknown: 'Game không biết bản đồ đó.',
    'no-world': 'Game không tải được bản đồ thế giới. Hãy thử lại sau.',
  };

  function stop(reason, cancel = false) {
    if (!active) return;
    active = false;
    message = reason;
    clearInterval(timer);
    bus.off('travel:started', onStarted);
    bus.off('travel:ended', onEnded);
    bus.off('self:walk', onWalk);
    bus.off('self:jump', onWalk);
    bus.off('pad:act', onPad);
    if (handsOver) bus.off('combat:hit', onHit);
    window.removeEventListener('keydown', onKey, true);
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
  const pageHidden = () => stop('Tab game không còn hiện trên màn hình. Đã hủy chuyến đi.', true);
  const visibility = () => { if (!runsHidden && document.visibilityState !== 'visible') pageHidden(); };

  function finished() {
    const event = ended;
    if (!ours(event)) {
      // With no walking route, the client may walk to an NPC that teleports there instead.
      blocked = event.npcId > 0;
      return stop(event.npcId > 0
        ? 'Không có đường đi bộ tới bản đồ đó. Game chỉ tới một NPC dịch chuyển, và vào đó có thể tốn đồng.'
        : 'Tự tìm đường của game đã kết thúc ở một đích khác.');
    }
    if (event.ok !== true) {
      // The client reports `manual` whenever its route changes under it. With no click route or key walk
      // taking over, or none of the player's own input during the trip, the game itself halted or re-routed the
      // character, as when a long walk on foot makes it mount and walk on (live, 2026-12-19).
      // A server correction never comes from the player either.
      const gameHalted = event.reason === 'manual' && ((game.route === null && !game.keyWalking) || !playerInput);
      jammed = event.reason === 'stalled' || event.reason === 'timeout';
      halted = gameHalted || jammed || event.reason === 'corrected';
      blocked = blockers.has(event.reason);
      if (event.reason === 'dead' && handsOver && current()?.sceneId === destination.sceneId) {
        arrived = true;
        return stop(`Nhân vật đã chết gần ${label}. Tự Đánh lo tiếp.`);
      }
      if (gameHalted) return stop('Game dừng nhân vật giữa đường. Đã dừng chuyến đi.');
      const detail = typeof event.detail === 'string' && event.detail ? ` ${event.detail}` : '';
      return stop(event.reason === 'refused' ? `Game từ chối một cổng dịch chuyển.${detail}` : reasons[event.reason] ?? 'Game đã dừng tự tìm đường.');
    }
    const here = current();
    if (!here || here.sceneId !== destination.sceneId) return stop('Game báo đã tới, nhưng ở bản đồ khác.');
    if (npcId) {
      arrived = arrivedNear(here);
      return stop(arrived ? `Đã tới ${label}.` : `Game báo đã tới, nhưng ${label} chưa ở gần.`);
    }
    if (anywhere) {
      arrived = true;
      return stop(`Đã tới ${label}.`);
    }
    const off = distance(here, destination);
    arrived = off <= 2;
    short = !arrived;
    stop(arrived ? `Đã tới ${label}.` : `Dừng cách ${label} ${off} ô. Ô đó có thể bị chặn.`);
  }

  function tick() {
    const at = now();
    if (ended) return finished();
    if (at >= expires) return stop('Bảng điều khiển đã ngắt. Đã hủy chuyến đi.', true);
    if (at - began >= maxTripMs) {
      timedOut = true;
      return stop('Chuyến đi quá lâu nên đã hủy.', true);
    }
    if (window.vlcm !== client || client.scene !== scene || !tiedToCharacter()) return stop('Game hoặc nhân vật đã thay đổi. Đã hủy chuyến đi.', true);
    if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return stop('Trang game đã thay đổi.', true);
    if (client.socket?.open !== true) return stop('Kết nối với game đã đóng.');
    if (flightWaiting && !started) {
      const here = current();
      if (here && here.sceneId === destination.sceneId) {
        flightWaiting = false;
        walkRequestedAt = at;
        message = `Đang đi tới ${label}…`;
        try { bus.emit('travel:to', { ...destination }); }
        catch { return stop('Tự tìm đường của game không bắt đầu được.', true); }
        if (ended) return finished();
      } else {
        if (at - began >= 15000) return stop('Chưa xác nhận được dịch chuyển miễn phí. Hãy kiểm tra game trước khi thử lại.', true);
        return;
      }
    }
    // The client's free-flight request can fall back to its ordinary walk instead.
    if (flightWaiting && started) flightWaiting = false;
    if (started && !ours(started)) {
      blocked = true;
      return stop('Không có đường đi bộ tới bản đồ đó. Game chỉ tới một NPC dịch chuyển, và vào đó có thể tốn đồng.', true);
    }
    if (!started) {
      if (at - walkRequestedAt >= answerMs) stop('Game không bắt đầu tự tìm đường.', true);
      return;
    }
    const here = current();
    if (!scene.main?.dead && canHandOver(here)) {
      arrived = true;
      return stop(handedOver, true);
    }
    // A loading map or a death isn't a blocked way; the client reports those itself.
    const standing = here && !game.loading && !scene.main?.dead ? `${here.sceneId}:${here.tx}:${here.ty}` : '';
    if (!standing || standing !== stoodOn) {
      stoodOn = standing;
      stoodAt = at;
    } else if (at - stoodAt >= jamMs) {
      halted = jammed = true;
      return stop(`Nhân vật đứng yên ${jamMs / 1000} giây khi đang đi. Đã dừng chuyến đi.`, true);
    }
    message = here && here.sceneId !== destination.sceneId && here.sceneName
      ? `Đang đi tới ${label}… Đang ở ${here.sceneName}.`
      : `Đang đi tới ${label}…`;
  }

  const status = () => ({ active, message, arrived, ...(timedOut && { timedOut }), ...(halted ? { halted } : {}), ...(jammed ? { jammed } : {}), ...(short ? { short } : {}), ...(blocked ? { blocked } : {}), ...(active && flightWaiting ? { vipPending: true } : {}) });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      if (now() >= expires) stop('Bảng điều khiển đã ngắt. Đã hủy chuyến đi.', true);
      else expires = now() + leaseMs;
    },
  };
  bus.on('travel:started', onStarted);
  bus.on('travel:ended', onEnded);
  bus.on('self:walk', onWalk);
  bus.on('self:jump', onWalk);
  bus.on('pad:act', onPad);
  if (handsOver) bus.on('combat:hit', onHit);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pagehide', pageHidden);
  document.addEventListener('visibilitychange', visibility);
  try {
    // No range: walk to the nearest walkable tile of the spot itself.
    if (flight) bus.emit('auto:bay', { sceneId: destination.sceneId, walk: { ...destination } });
    else bus.emit('travel:to', { ...destination });
  } catch {
    stop('Tự tìm đường của game không bắt đầu được.', true);
    return status();
  }
  // Refusals, same-spot arrivals, and teleport-NPC fallbacks are decided inside the emit call.
  if (ended) finished();
  else if (started) tick();
  if (active) {
    timer = setInterval(() => {
      try { tick(); }
      catch { stop('Trạng thái chuyến đi đã thay đổi. Đã hủy chuyến đi.', true); }
    }, 200);
  }
  return status();
}
