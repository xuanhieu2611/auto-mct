// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Read-only: what the client knows about the current map, to check a phó bản before clearing it.
// Monsters are grouped by name and mobType, with how far the farthest one is, which shows how much
// of the map the client can see from here. Each monster that isn't a normal one (mobType 0) is also
// listed with its HP and death state, to see what a boss is during the countdown after its kill.
// The ordered preflight ops are limited to reading and turning off Phu Tử Trận's extra-hit weapons.
export function dungeonProbe(command, origin, characterId, _runId, settings = {}) {
  const report = message => ({ active: false, message });
  if (!['read', 'ordered-weapons', 'ordered-disable', 'ordered-check'].includes(command)) return report('Lệnh đọc bản đồ không hợp lệ.');
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const { game, scene, socket } = window.vlcm ?? {};
  const player = scene?.main;
  if (game?.self?.id === characterId && game.loading) {
    return { ...report('Đang chờ bản đồ tải xong…'), retry: true };
  }
  if (game?.self?.id !== characterId || !player || !Array.isArray(scene.list)) {
    return report('Hãy vào game và chờ bản đồ tải xong.');
  }
  const sceneId = scene.info?.id ?? game.sceneId ?? null;
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const tile = value => Number.isSafeInteger(value) && value >= 0;
  if (command !== 'read') {
    const blocked = () => report('Hãy cất thú chiến, tắt ám khí và cung trước khi vào Phu Tử Trận.');
    if (sceneId !== 20175 || game.sceneId !== sceneId || socket?.open !== true || player.dead
      || (settings.runsHidden !== true && document.visibilityState !== 'visible')) return blocked();
    if ([...document.querySelectorAll('[aria-modal="true"], .it-prompt, .npc-dialog, .modal, .confirm')].some(visible)) {
      return report('Có hộp thoại đang mở. Đã dừng.');
    }
    // The mount panel has its own recall action, not an exposed mount-store method.
    if (game.mountFight?.id?.() !== 0) return blocked();
    const store = game.weaponStore;
    if (!store) return blocked();
    const hidden = typeof store.hidden?.have === 'boolean' && typeof store.hidden?.use === 'boolean'
      ? store.hidden.have && store.hidden.use : null;
    const bow = Number.isSafeInteger(store.bow?.id) && typeof store.bow?.use === 'boolean'
      ? store.bow.id > 0 && store.bow.use : null;
    if (hidden === null || bow === null) {
      if (command === 'ordered-disable') return blocked();
      if (command === 'ordered-weapons') {
        if ((hidden === null && typeof store.requestHidden !== 'function')
          || (bow === null && typeof store.requestBow !== 'function')) return blocked();
        if (hidden === null) store.requestHidden();
        if (bow === null) store.requestBow();
      }
      return { ...report('Đang đọc trạng thái ám khí và cung…'), weapons: 'unknown' };
    }
    if (command === 'ordered-disable' && (hidden || bow)) {
      if (game.canAct !== true || (hidden && typeof store.hiddenUse !== 'function')
        || (bow && typeof store.bowUse !== 'function')) return blocked();
      if (hidden) store.hiddenUse(false);
      if (bow) store.bowUse(false);
    }
    return { ...report(''), weapons: hidden || bow ? 'on' : 'off' };
  }
  const groups = new Map();
  const guardVariants = new Map();
  const bosses = [];
  const away = actor => Math.max(Math.abs(actor.tx - player.tx), Math.abs(actor.ty - player.ty));
  const number = value => (Number.isFinite(value) ? value : null);
  for (const actor of scene.list) {
    if (actor?.kind !== 3 || !tile(actor.tx) || !tile(actor.ty)) continue;
    if (actor.mobType !== 0) {
      bosses.push({
        name: typeof actor.name === 'string' ? actor.name : '', mobType: actor.mobType ?? null,
        hp: number(actor.hp), maxHp: number(actor.maxHp), dead: actor.dead === true, noHit: actor.noHit === true,
        attackable: typeof game.canAttack === 'function' ? game.canAttack(actor) === true : null,
        // The client removes a body at removeAt, on its own clock.
        goneInMs: actor.removeAt > 0 && Number.isFinite(game.nowMs) ? Math.max(0, actor.removeAt - game.nowMs) : null,
        away: away(actor),
      });
    }
    const name = typeof actor.name === 'string' ? actor.name : '';
    // Both Lưỡng Nghi guards have the same name. Report raw fields without guessing their gender.
    if (sceneId === 20176 && name === 'Thủ Vệ Lưỡng Nghi' && !actor.dead && actor.hp !== 0) {
      const cfgId = number(actor.cfgId);
      const sex = number(actor.sex);
      const file = typeof actor.body?.file === 'string' && actor.body.file ? actor.body.file : null;
      const variant = JSON.stringify([cfgId, sex, file]);
      const sample = guardVariants.get(variant) ?? { cfgId, sex, file, alive: 0, at: null, distance: Infinity };
      const distance = away(actor);
      if (!sample.at || distance < sample.distance) {
        sample.at = [actor.tx, actor.ty];
        sample.distance = distance;
      }
      sample.alive++;
      guardVariants.set(variant, sample);
    }
    const key = `${name}\u0000${actor.mobType}`;
    const group = groups.get(key) ?? { name, mobType: actor.mobType ?? null, alive: 0, dead: 0, farthest: 0 };
    group[actor.dead ? 'dead' : 'alive']++;
    group.farthest = Math.max(group.farthest, away(actor));
    groups.set(key, group);
  }
  const hud = [...document.querySelectorAll('.pb-hud-line')]
    .filter(line => line.getClientRects().length > 0)
    .map(line => line.textContent.trim()).filter(Boolean);
  const grid = scene.grid;
  const thienQuan = sceneId >= 20038 && sceneId < 20050;
  const trans = Array.isArray(scene.info?.trans) ? scene.info.trans : [];
  const nextGate = thienQuan ? trans.find(entry => entry?.x === 16 && entry.y === 15) : null;
  // In Mê Cung, every gate as the client knows it, the map load it belongs to, and whether the character is dead.
  // The client marks a gate closed only when the server's gate list says so.
  const sceneName = typeof scene.info?.name === 'string' ? scene.info.name : '';
  const maze = sceneName.normalize('NFC').startsWith('Mê Cung');
  const gates = maze ? trans.filter(entry => tile(entry?.x) && tile(entry.y)).map(entry => ({
    tx: entry.x, ty: entry.y, target: Number.isSafeInteger(entry.target) ? entry.target : null,
    targetName: typeof entry.targetName === 'string' ? entry.targetName : '', open: entry.closed !== true,
  })) : null;
  const ordered = sceneId === 20175;
  // The instance plugin appends its dedicated hint as the last direct HUD row, even when hidden.
  const hint = ordered ? document.querySelector('.pb-hud > .pb-hud-line:last-child') : null;
  const townGates = ordered ? trans.filter(entry => entry?.target === 20002 && tile(entry.x) && tile(entry.y)) : [];
  return {
    active: false, message: '',
    facts: {
      sceneId,
      sceneName,
      size: Number.isSafeInteger(grid?.w) && Number.isSafeInteger(grid?.h) ? [grid.w, grid.h] : null,
      at: [player.tx, player.ty],
      ...(thienQuan && { nextGateOpen: typeof nextGate?.closed === 'boolean' ? !nextGate.closed : null }),
      ...(ordered && {
        hint: hint && visible(hint) ? hint.textContent.trim() : '',
        exitGate: townGates.length === 1 ? { tx: townGates[0].x, ty: townGates[0].y } : null,
      }),
      ...(maze && { loadSeq: Number.isSafeInteger(game.loadSeq) ? game.loadSeq : null, dead: player.dead === true, gates }),
      ...((sceneId === 20190 || sceneId === 20191) && Number.isFinite(game.attr?.exp) && Number.isSafeInteger(game.attr?.level)
        && { experience: { exp: game.attr.exp, level: game.attr.level } }),
      monsters: [...groups.values()].sort((a, b) => b.alive - a.alive),
      bosses: bosses.sort((a, b) => a.away - b.away).slice(0, 4),
      ...(sceneId === 20176 && {
        guardVariants: [...guardVariants.values()].sort((a, b) => a.distance - b.distance)
          .map(({ cfgId, sex, file, alive, at }) => ({ cfgId, sex, file, alive, at })),
      }),
      hud,
    },
  };
}
