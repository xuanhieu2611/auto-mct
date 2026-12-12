function startAutoTrain({ radius = 20, durationMs = 120000, maxCasts = 60, idleTimeoutMs = 12000, panelRoot, statusElement } = {}) {
  if (location.origin !== 'https://h5.mongchiton.vn' || location.pathname !== '/choi/') return 'Select the game tab first.';
  if (window.__autoTrain || window.__missionBot || window.__dailyMissionBot) return 'Stop the other automation first.';
  const validTimeout = value => (Number.isFinite(value) && value >= 1000) || value === Infinity;
  if (!Number.isFinite(radius) || radius <= 0 || !validTimeout(durationMs) || !validTimeout(idleTimeoutMs) ||
      (!(Number.isInteger(maxCasts) && maxCasts >= 1) && maxCasts !== Infinity)) return 'Invalid radius, timeout or cast limit.';

  const { scene, game, renderer } = window.vlcm || {};
  const canvas = document.querySelector('canvas#game');
  const player = scene?.main;
  const skill = key => game?.skillBar?.bar?.[key - 1]?.known;
  if (!canvas || !player || !renderer || !Array.isArray(scene.list) || typeof scene.pick !== 'function' ||
      typeof scene.chars?.get !== 'function') return 'Unsupported client: combat state unavailable.';
  const skillIds = [51032, 51033]; // Slot 2 ranged single-target; slot 3 self-centered AoE.
  const slotsMatch = () => skillIds.every((id, i) => skill(i + 2)?.def?.id === id &&
    Number.isFinite(skill(i + 2).def.range) && Number.isFinite(skill(i + 2).mpCost));
  if (!slotsMatch()) return 'Equip Phong Lôi Thiểm Kích on 2 and Thiên Âm Chấn Hồn on 3 first.';
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const guard = () => {
    if (!canvas.isConnected || game.loading || scene.main !== player || game.sceneId !== sceneId) return 'Map changed.';
    if (document.hidden) return 'Game tab hidden.';
    if (!player.pkPeace) return 'Peace mode is required.';
    if (player.dead || !(player.maxHp > 0) || player.hp / player.maxHp < 0.4) return 'Health too low.';
    if (game.auto?.state?.isStart || visible(document.querySelector('.af-tip'))) return 'Turn off Tự Đánh first.';
    if (window.__missionBot || window.__dailyMissionBot) return 'Mission automation is running.';
    if (!slotsMatch()) return 'Skill slots changed.';
    if (!Number.isFinite(player.tx) || !Number.isFinite(player.ty)) return 'Character position unavailable.';
    if (Math.hypot(player.tx - origin.x, player.ty - origin.y) > radius) return 'Character left the training area.';
    if (document.activeElement?.matches('input, textarea, select, [contenteditable=true]') ||
        [...document.querySelectorAll('[role=dialog], .npc-dialog')].some(visible)) return 'A game panel or input is active.';
    return '';
  };
  const sceneId = game.sceneId;
  const origin = { x: player.tx, y: player.ty };
  const initial = guard();
  if (initial) return initial;

  const embedded = !!(panelRoot && statusElement);
  const panel = embedded ? panelRoot : document.createElement('div');
  const status = embedded ? statusElement : document.createElement('div');
  const stopButton = embedded ? null : document.createElement('button');
  document.getElementById('pve-trainer-panel')?.remove();
  if (!embedded) {
    panel.id = 'pve-trainer-panel';
    Object.assign(panel.style, {
      position: 'fixed', top: '12px', left: '50%', transform: 'translateX(-50%)', zIndex: 2147483647,
      maxWidth: '330px', padding: '10px', background: '#171717', color: '#fff', borderRadius: '8px', font: '13px sans-serif',
    });
    status.setAttribute('role', 'status');
    stopButton.type = 'button';
    stopButton.textContent = 'Stop training';
    stopButton.style.marginTop = '6px';
    panel.append(status, stopButton);
    document.body.append(panel);
  }

  const now = () => performance.now();
  const started = now();
  let active = true, reason = '', timer, pending = null, idleSince = started, misses = 0, stoppedAt;
  let focus = null, lastTarget = null, lastTick = started, movingSince = null;
  let lastX = origin.x, lastY = origin.y;
  const stats = { casts: { 2: 0, 3: 0 }, approachCasts: 0, damageResponses: 0, defeated: 0 };
  const blocked = new Map();
  const distance = a => Math.hypot(a.tx - player.tx, a.ty - player.ty);
  const inTrainingArea = a => Math.hypot(a.tx - origin.x, a.ty - origin.y) <= radius;
  const isMonster = a => !!a && a.kind === 3 && a.mobType === 0 && !a.dead && !a.noHit && a.hp > 0;
  const lockedId = () => scene.target?.id ?? scene.target;
  const show = message => {
    const text = `PvE trainer: ${message} (${stats.defeated} down)`;
    if (status.textContent !== text) status.textContent = text;
  };
  function finish(message) {
    if (!active) return;
    active = false;
    stoppedAt = now();
    reason = message;
    clearInterval(timer);
    window.removeEventListener('keydown', onManual, true);
    window.removeEventListener('pointerdown', onManual, true);
    document.removeEventListener('visibilitychange', onVisibility);
    if (window.__autoTrain === control) delete window.__autoTrain;
    show(message);
    if (stopButton) {
      stopButton.textContent = 'Dismiss';
      stopButton.onclick = () => panel.remove();
    }
  }
  function onManual(e) {
    if (e.isTrusted && !panel.contains(e.target)) finish('Manual input detected.');
  }
  function onVisibility() {
    if (document.hidden) finish('Game tab hidden.');
  }
  function pickPoint(a) {
    if (typeof scene.visible?.includes !== 'function' || !scene.visible.includes(a)) return null;
    const rect = canvas.getBoundingClientRect();
    if (!(renderer.viewScale > 0) || !(renderer.width > 0) || !(renderer.height > 0)) return null;
    for (const h of [32, 20, 44, 12, 56]) {
      const worldY = a.py - h;
      if (scene.pick(a.px, worldY) !== a) continue;
      const x = rect.left + (a.px - scene.camX) * renderer.viewScale * rect.width / renderer.width;
      const y = rect.top + (worldY - scene.camY) * renderer.viewScale * rect.height / renderer.height;
      if (document.elementFromPoint(x, y) === canvas) return { x, y };
    }
    return null;
  }
  function clickMonster(point) {
    const event = { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, button: 0, view: window };
    const pointer = { ...event, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', pointer));
    canvas.dispatchEvent(new MouseEvent('click', { ...event, detail: 1 }));
  }
  function pressSkill(key) {
    const opts = { key: String(key), code: `Digit${key}`, keyCode: 48 + key, which: 48 + key, bubbles: true, cancelable: true };
    const el = document.activeElement || canvas;
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }
  const settleMs = 2600;
  const isCurrentMonster = a => isMonster(a) && inTrainingArea(a) && scene.chars.get(a.id) === a;
  const castRange = key => Math.max(skill(key).def.range - 1, 1);
  function chooseAttack(monsters, mp) {
    const readyIn = key => Math.max(0, skill(key).cdEnd - game.nowMs) || 0;
    const keys = [2, 3].filter(key => mp >= skill(key).mpCost);
    const locked = lockedId();
    const makeCandidate = a => {
      if (!isCurrentMonster(a) || blocked.has(a.id)) return null;
      const point = locked === a.id ? null : pickPoint(a);
      return point || locked === a.id ? { a, d: distance(a), point } : null;
    };
    const kept = makeCandidate(focus);
    if (!kept) focus = null;
    const candidates = kept ? [kept] : monsters.map(makeCandidate).filter(Boolean);
    const closeCount = monsters.filter(a => distance(a) <= castRange(3)).length;
    const options = candidates.flatMap(e => keys.map(key => ({ ...e, key, walk: Math.max(0, e.d - castRange(key)), wait: readyIn(key) })));
    const rank = o => o.key === 3 ? (closeCount >= 2 ? 0 : 2) : 1;
    const inPlace = options.filter(o => !o.walk).sort((a, b) => a.wait - b.wait || rank(a) - rank(b) || a.d - b.d);
    // Select a target even during cooldown, but don't walk if a cast in place is nearly ready.
    if (inPlace[0]?.wait <= 350) return inPlace[0];
    const byWalk = (a, b) => a.walk - b.walk || a.d - b.d || a.key - b.key;
    return options.filter(o => o.wait === 0).sort(byWalk)[0] ?? options.sort((a, b) => a.wait - b.wait || byWalk(a, b))[0];
  }
  function tick() {
    const t = now();
    const stopReason = guard();
    if (stopReason) return finish(stopReason);
    if (t - started >= durationMs) return finish('Time limit reached.');
    const tileChanged = player.tx !== lastX || player.ty !== lastY;
    const moving = tileChanged || game.route || game.keyWalking || player.jumping || player.moving || player.glide?.stepping ||
      player.path?.length > 2 * (player.pi + 1) || visible(document.querySelector('.wm-banner'));
    const tickElapsed = t - lastTick;
    lastTick = t;
    lastX = player.tx;
    lastY = player.ty;
    if (moving) {
      if (movingSince === null || tileChanged) movingSince = t;
      if (t - movingSince >= 8000) return finish('Movement stalled.');
      idleSince = t;
      if (pending?.approach && !pending.sent) pending.deadline += tickElapsed;
    } else {
      movingSince = null;
    }
    for (const [id, until] of blocked) if (until <= t) blocked.delete(id);
    if (pending) {
      if (!pending.sent && skill(pending.key).sentAt > pending.initialSentAt) {
        pending.sent = true;
        pending.deadline = t + settleMs;
        if (pending.key === 3 && pending.approach) {
          const watched = new Set(pending.watched.map(({ a }) => a));
          for (const a of scene.list) {
            if (isCurrentMonster(a) && !watched.has(a) && distance(a) <= castRange(3)) {
              pending.watched.push({ a, hp: a.hp });
            }
          }
        }
      }
      if (pending.approach && !pending.sent && !isCurrentMonster(pending.target)) {
        pending = null;
      } else {
        const changed = pending.watched.filter(({ a, hp }) => a.dead || a.hp < hp);
        if (changed.length) {
          stats.damageResponses++;
          stats.defeated += changed.filter(({ a }) => a.dead || a.hp <= 0).length;
          misses = 0;
          pending = null;
        } else if (!isCurrentMonster(pending.target)) {
          pending = null;
        } else if (t >= pending.deadline || t >= pending.giveUpAt) {
          pending = null;
          if (++misses >= 3) return finish('No damage confirmed after 3 skill attempts.');
        } else {
          return show(moving ? 'Approaching target' : 'Waiting for damage');
        }
      }
    }
    if (!pending && stats.casts[2] + stats.casts[3] >= maxCasts) return finish('Cast limit reached.');
    if (moving) return show('Waiting for movement to finish');
    const mp = Number(document.querySelector('.hud-self .hud-mp .hud-bar-num')?.textContent?.split('/')[0]);
    if (!Number.isFinite(mp) || mp < Math.min(...[2, 3].map(k => skill(k).mpCost))) return finish('Not enough MP to continue.');
    if (!Number.isFinite(game.nowMs)) return finish('Combat clock unavailable.');
    const monsters = scene.list.filter(isCurrentMonster);
    const action = chooseAttack(monsters, mp);
    if (!action) {
      if (t - idleSince >= idleTimeoutMs) return finish('No selectable monsters in the training area.');
      return show('Waiting for nearby monsters');
    }
    idleSince = t;
    const { a, key, point, walk, wait } = action;
    if (point) clickMonster(point);
    if (lockedId() !== a.id) {
      blocked.set(a.id, t + 2500);
      if (++misses >= 3) return finish('Could not confirm monster selection.');
      return show(`Could not select ${a.name}`);
    }
    if (!isCurrentMonster(a)) return;
    focus = a;
    lastTarget = a.name;
    if (wait > 0) return show(`Keeping ${a.name} targeted while skills recharge`);
    const inArea = monsters.filter(m => m === a || (key === 3 && distance(m) <= castRange(3)));
    const approach = walk > 0;
    pending = { key, target: a, approach, sent: false, initialSentAt: skill(key).sentAt || 0,
      watched: (approach ? [{ a, hp: a.hp }] : inArea.map(m => ({ a: m, hp: m.hp }))),
      deadline: t + settleMs, giveUpAt: t + 14500 };
    pressSkill(key);
    stats.casts[key]++;
    if (approach) stats.approachCasts++;
    show(approach ? `Approaching ${a.name} with skill ${key}` : `Skill ${key} on ${a.name}`);
  }
  const control = {
    stop: () => finish('Stopped.'),
    report: () => ({ active, reason, elapsedMs: Math.round((stoppedAt ?? now()) - started), lastTarget, ...stats, casts: { ...stats.casts } }),
  };
  window.__autoTrain = control;
  if (stopButton) stopButton.onclick = control.stop;
  window.addEventListener('keydown', onManual, true);
  window.addEventListener('pointerdown', onManual, true);
  document.addEventListener('visibilitychange', onVisibility);
  timer = setInterval(() => {
    try { tick(); }
    catch (error) { finish(`Unexpected client state: ${error.message}`); }
  }, 80);
  show('Starting');
  return 'PvE trainer started; click Stop training or use any manual game input to stop.';
}
