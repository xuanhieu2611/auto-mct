// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Read-only: what the client knows about the current map, to check a phó bản before clearing it.
// Monsters are grouped by name and mobType, with how far the farthest one is, which shows how much
// of the map the client can see from here. Each monster that isn't a normal one (mobType 0) is also
// listed with its HP and death state, to see what a boss is during the countdown after its kill.
// It sends nothing and changes nothing.
export function dungeonProbe(command, origin, characterId) {
  const report = message => ({ active: false, message });
  if (command !== 'read') return report('Lệnh đọc bản đồ không hợp lệ.');
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const { game, scene } = window.vlcm ?? {};
  const player = scene?.main;
  if (game?.self?.id === characterId && game.loading) {
    return { ...report('Đang chờ bản đồ tải xong…'), retry: true };
  }
  if (game?.self?.id !== characterId || !player || !Array.isArray(scene.list)) {
    return report('Hãy vào game và chờ bản đồ tải xong.');
  }
  const sceneId = scene.info?.id ?? game.sceneId ?? null;
  const tile = value => Number.isSafeInteger(value) && value >= 0;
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
  return {
    active: false, message: '',
    facts: {
      sceneId,
      sceneName,
      size: Number.isSafeInteger(grid?.w) && Number.isSafeInteger(grid?.h) ? [grid.w, grid.h] : null,
      at: [player.tx, player.ty],
      ...(thienQuan && { nextGateOpen: typeof nextGate?.closed === 'boolean' ? !nextGate.closed : null }),
      ...(maze && { loadSeq: Number.isSafeInteger(game.loadSeq) ? game.loadSeq : null, dead: player.dead === true, gates }),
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
