// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
export function combatPage(command, origin, characterId, runId, targetMode = 'monsters') {
  const key = Symbol.for('auto-mct.combat-run');
  const now = () => performance.now();
  const report = (message, casts = 0) => ({ active: false, message, casts });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const previous = window[key];
  if (command !== 'start') {
    if (!previous || previous.runId !== runId) return report('Training is not running.');
    if (command === 'stop') previous.stop('Stopped. A queued cast may still finish.');
    if (command === 'status') previous.renew();
    return previous.status();
  }
  if (targetMode !== 'monsters' && targetMode !== 'all') return report('Choose a training target mode.');
  const monstersOnly = targetMode === 'monsters';
  const targetLabel = monstersOnly ? 'monster' : 'target';
  if (previous?.status().active) return report('Training is already running in this tab.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for Tự Đánh.');
  }

  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  const hotbar = game?.skillBar;
  const sceneId = game?.sceneId;
  const model = game?.skills?.model;
  const { tx: anchorX, ty: anchorY } = player ?? {};
  const radius = 20;
  const leaseMs = 2000;
  const finite = (value, min = 0) => Number.isFinite(value) && value >= min;
  const visible = selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length > 0
    && getComputedStyle(el).visibility !== 'hidden');
  const distance = (x, y, a) => Math.max(Math.abs(a.tx - x), Math.abs(a.ty - y));
  const tiedToCharacter = () => Number.isSafeInteger(characterId) && characterId > 0 && game?.self?.id === characterId;
  if (!tiedToCharacter() || !player || !Number.isSafeInteger(sceneId) || !finite(anchorX) || !finite(anchorY)
    || !Array.isArray(hotbar?.bar) || typeof hotbar.cast !== 'function' || typeof hotbar.pending !== 'function'
    || !Array.isArray(scene.list) || typeof scene.chars?.get !== 'function'
    || typeof game.setTarget !== 'function' || typeof game.canAttack !== 'function'
    || typeof game.canAct !== 'boolean' || typeof game.auto?.state?.isStart !== 'boolean') {
    return report('Combat controls are unavailable. Enter the game and try again.');
  }

  function skills() {
    const result = [];
    for (let i = 0; i < 10; i++) {
      const known = hotbar.bar[i]?.known;
      const def = known?.def;
      if (!Number.isSafeInteger(def?.id) || def.id <= 0 || (def.mode !== 1 && !(def.mode === 0 && (def.flags & 4)))
        || !finite(known.mpCost) || !finite(known.cdEnd) || !Number.isFinite(known.sentAt)) continue;
      result.push({ slot: i, known });
    }
    return result;
  }

  function guard() {
    if (window.vlcm !== client || !tiedToCharacter() || scene !== client.scene || player !== scene.main
      || hotbar !== game.skillBar || model !== game.skills?.model || game.sceneId !== sceneId || game.loading) return 'The game or map changed.';
    if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return 'The game page changed.';
    if (document.visibilityState !== 'visible') return 'The game tab is no longer visible.';
    if (client.socket?.open !== true) return 'The game connection closed.';
    if (player.dead || !finite(player.maxHp, 1) || !finite(player.hp, 1) || player.hp / player.maxHp < 0.4) return 'Health is too low.';
    if (game.auto.state.isStart !== false || game.autoAttack || visible('.af-tip')) return 'Turn off the game’s built-in Tự Đánh first.';
    if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return 'Stop the standalone automation first.';
    if (!finite(player.tx) || !finite(player.ty) || distance(anchorX, anchorY, player) > radius) return 'Left the training area.';
    if (document.activeElement?.matches('input, textarea, select, [contenteditable=true]')
      || visible('[role="dialog"], .it-prompt, .npc-dialog, .modal, .confirm')) return 'Close the game dialog or input first.';
    if (!finite(model?.mp) || !finite(game.nowMs)) return 'Combat state is unavailable.';
    return '';
  }

  const initial = guard();
  if (initial) return report(initial);
  if (!skills().length) return report('Put an attack skill on keys 1–0 first.');
  if (hotbar.pending() || player.moving || player.jumping || game.keyWalking || game.route) return report('Stop moving and finish the current action first.');

  const started = now();
  let expires = started + leaseMs;
  let active = true;
  let message = `Looking for ${targetLabel}s…`;
  let casts = 0;
  let cursor = 0;
  let target = null;
  let queued = null;
  let waitingSince = started;
  let movingSince = null;
  let lastX = player.tx;
  let lastY = player.ty;
  let retryAt = 0;
  let rejected = 0;
  let timer;

  function stop(reason) {
    if (!active) return;
    active = false;
    message = reason;
    clearInterval(timer);
    window.removeEventListener('pointerdown', manual, true);
    window.removeEventListener('keydown', manual, true);
    window.removeEventListener('pagehide', pageHidden);
    document.removeEventListener('visibilitychange', visibility);
  }
  const manual = event => { if (event.isTrusted) stop('Manual input. Training stopped.'); };
  const pageHidden = () => stop('The game tab is no longer visible.');
  const visibility = () => { if (document.visibilityState !== 'visible') pageHidden(); };
  const valid = actor => !!actor && actor !== player && Number.isSafeInteger(actor.id)
    && actor.id > 0 && actor.id !== characterId
    && (!monstersOnly || (actor.kind === 3 && actor.mobType === 0))
    && !actor.dead && !actor.noHit && finite(actor.hp, 1)
    && finite(actor.tx) && finite(actor.ty) && scene.chars.get(actor.id) === actor
    && distance(anchorX, anchorY, actor) <= radius && game.canAttack(actor);

  function pick() {
    if (valid(target)) return target;
    let nearest = null;
    let closest = Infinity;
    for (const actor of scene.list) {
      if (!valid(actor)) continue;
      const d = distance(player.tx, player.ty, actor);
      if (d < closest) { nearest = actor; closest = d; }
    }
    return nearest;
  }

  function tick() {
    const at = now();
    if (at >= expires) return stop('Panel disconnected. Training stopped.');
    if (at - started >= 120000) return stop('Two-minute trial complete.');
    const reason = guard();
    if (reason) return stop(reason);
    const moving = player.moving || player.jumping || game.keyWalking || game.route;
    if (moving || hotbar.pending()) {
      if (movingSince === null || player.tx !== lastX || player.ty !== lastY) movingSince = at;
      if (at - movingSince >= 8000) return stop('Could not reach the target.');
    } else movingSince = null;
    lastX = player.tx;
    lastY = player.ty;

    // A submitted cast advances sentAt; damage, hit animations, and HP deltas are not gates.
    if (queued && queued.known.sentAt > queued.sentAt) {
      casts++;
      rejected = 0;
      queued = null;
    }
    if (hotbar.pending() || moving) {
      message = `Approaching ${target?.name || 'target'}…`;
      return;
    }
    if (queued) {
      queued = null;
      if (++rejected >= 6) return stop('The client could not cast the queued skill.');
      retryAt = at + 200;
    }
    if (game.canAct !== true || at < retryAt) return;

    target = pick();
    if (!target) {
      message = `Waiting for ${targetLabel}s…`;
      if (at - waitingSince >= 15000) stop(`No nearby ${targetLabel}s.`);
      return;
    }
    waitingSince = at;
    message = `Fighting ${target.name || targetLabel}`;
    if (scene.target !== target) game.setTarget(target);
    if (scene.target !== target || !valid(target)) return stop(`Could not select the ${targetLabel}.`);

    const equipped = skills();
    if (!equipped.length) return stop('No attack skills on the hotbar.');
    const affordable = equipped.filter(({ known }) => known.mpCost <= model.mp);
    if (!affordable.length) return stop('Not enough MP.');
    const ready = ({ known }) => known.cdEnd <= game.nowMs && game.nowMs - known.sentAt >= 300;
    const action = affordable.find(entry => entry.slot >= cursor && ready(entry)) ?? affordable.find(ready);
    if (!action) return;

    const { slot, known } = action;
    const sentAt = known.sentAt;
    cursor = (slot + 1) % 10;
    // Same skill routine as the hotbar, without selecting a new default attack or using quick items.
    hotbar.cast(known);
    if (known.sentAt > sentAt) { casts++; rejected = 0; }
    else if (hotbar.pending()) queued = { known, sentAt };
    else {
      if (++rejected >= 6) return stop('The client did not accept the attack skills.');
      retryAt = at + 200;
    }
  }

  const status = () => ({ active, message, casts });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      if (now() >= expires) stop('Panel disconnected. Training stopped.');
      else expires = now() + leaseMs;
    },
  };
  window.addEventListener('pointerdown', manual, true);
  window.addEventListener('keydown', manual, true);
  window.addEventListener('pagehide', pageHidden);
  document.addEventListener('visibilitychange', visibility);
  timer = setInterval(() => {
    try { tick(); }
    catch { stop('Combat state changed. Training stopped.'); }
  }, 80);
  return status();
}
