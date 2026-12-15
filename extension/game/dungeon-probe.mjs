// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Read-only: what the client knows about the current map, to check a phó bản before clearing it.
// Monsters are grouped by name and mobType, with how far the farthest one is, which shows how much
// of the map the client can see from here. Each monster that isn't a normal one (mobType 0) is also
// listed with its HP and death state, to see what a boss is during the countdown after its kill.
// It sends nothing and changes nothing.
export function dungeonProbe(command, origin, characterId) {
  const report = message => ({ active: false, message });
  if (command !== 'read') return report('Unknown probe command.');
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const { game, scene } = window.vlcm ?? {};
  const player = scene?.main;
  if (game?.self?.id !== characterId || !player || !Array.isArray(scene.list) || game.loading) {
    return report('Enter the game and wait for the map to load.');
  }
  const tile = value => Number.isSafeInteger(value) && value >= 0;
  const groups = new Map();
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
  return {
    active: false, message: '',
    facts: {
      sceneId: scene.info?.id ?? game.sceneId ?? null,
      sceneName: typeof scene.info?.name === 'string' ? scene.info.name : '',
      size: Number.isSafeInteger(grid?.w) && Number.isSafeInteger(grid?.h) ? [grid.w, grid.h] : null,
      at: [player.tx, player.ty],
      monsters: [...groups.values()].sort((a, b) => b.alive - a.alive),
      bosses: bosses.sort((a, b) => a.away - b.away).slice(0, 4),
      hud,
    },
  };
}
