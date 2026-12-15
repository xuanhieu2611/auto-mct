// Phó bản clearing: kill every normal monster on the map, then each boss in turn, then walk out.
// Scene IDs, the boss name, and the exit come from VLCM-Offline's copy of the client data. The monster
// and boss counts are user-reported for the live server, and one-shot clearing is the user's choice for it.
export const DUNGEONS = Object.freeze([
  Object.freeze({
    id: 'lien-tram', name: 'Liên Trảm', mapName: 'Khu Liên Trảm', sceneId: 20032, level: 15,
    normals: 1200, bosses: 8, bossNames: Object.freeze(['Quan Liên Trảm']), oneShot: true,
    exit: Object.freeze({ sceneId: 20002, sceneName: 'Tương Dương' }), gate: Object.freeze({ tx: 133, ty: 17 }),
  }),
]);

export const dungeonById = id => DUNGEONS.find(dungeon => dungeon.id === id) ?? null;

// Bosses come one at a time. If none shows up for this long, something else is going on.
export const BOSS_WAIT_MS = 120_000;

export const emptyTotals = () => ({ normals: 0, elites: 0, hud: null });

// Tự Đánh settings for one phase. Clearing skips bosses, except one that attacks first. A dungeon whose
// normal monsters fall to about one skill clears them one shot each, moving on at once. The boss phase
// also takes any monster clearing left behind, and bosses always get every shot. `loot` is the Tự Đánh
// pickup filter, or null to pick nothing up.
export function phaseSettings(dungeon, phase, loot = null) {
  const clearing = phase === 'clear';
  return {
    targetMode: 'monsters', loot, revive: false, oneShot: clearing && dungeon.oneShot, jumpToPlayers: false,
    map: {
      sceneId: dungeon.sceneId, name: dungeon.mapName, bossNames: [...dungeon.bossNames],
      normals: true, elites: !clearing, idle: clearing ? 'sweep' : 'rally',
    },
  };
}

// Kills so far: earlier sessions plus the running one, and the latest dungeon HUD reading.
export const addKills = (totals, progress) => ({
  normals: totals.normals + (progress?.normals ?? 0),
  elites: totals.elites + (progress?.elites ?? 0),
  hud: progress?.hud ?? totals.hud,
});

// The routine counts a kill only when it sees a monster alive, then dead, and misses one that dies
// and vanishes between two looks. The HUD's Đã hạ is the server's count of every kill, bosses
// included, so it wins when shown. Its BOSS wave means every boss before it is dead.
export function kills(dungeon, totals) {
  const { hud } = totals;
  if (!hud) return { normals: totals.normals, elites: totals.elites, cleared: false };
  if (hud.killed >= hud.total) return { normals: dungeon.normals, elites: dungeon.bosses, cleared: true };
  const elites = Math.min(dungeon.bosses, Math.max(totals.elites, (hud.round ?? 1) - 1));
  return { normals: Math.min(dungeon.normals, Math.max(0, hud.killed - elites)), elites, cleared: false };
}

// 'done' when the phase is over, a reason to stop, or null to keep going.
// Clearing is over at the expected count, or after a whole sweep of the map finds nothing left,
// so a miscounted kill or a wrong total can't keep it searching forever. With the HUD, the boss
// phase goes on until it shows every monster dead, so a straggler from clearing is fought too.
export function phaseOutcome(dungeon, phase, totals, progress) {
  const { normals, elites, cleared } = kills(dungeon, totals);
  if (cleared) return 'done';
  if (phase === 'clear') return normals >= dungeon.normals || progress?.emptySweeps > 0 ? 'done' : null;
  if (!totals.hud && elites >= dungeon.bosses) return 'done';
  if (progress?.idleMs >= BOSS_WAIT_MS) {
    const minutes = BOSS_WAIT_MS / 60000;
    return elites < dungeon.bosses
      ? `No boss appeared for ${minutes} minutes after ${elites}/${dungeon.bosses}. Stopped inside the dungeon.`
      : `No monster in sight for ${minutes} minutes, but the HUD shows ${totals.hud.killed}/${totals.hud.total} killed. Stopped inside the dungeon.`;
  }
  return null;
}

// While a phase is running, one that is over still hits a boss left at 0 HP until it goes, and then
// picks up the wanted drops in sight, so the last boss's loot isn't left behind. The page lets a
// boss at 0 HP go after a while, and tries each drop only once, so this ends.
export function runningOutcome(dungeon, phase, totals, progress) {
  const outcome = phaseOutcome(dungeon, phase, totals, progress);
  return outcome === 'done' && (progress?.looting === true || progress?.bossDown === true) ? null : outcome;
}

export function progressText(dungeon, totals) {
  const { normals, elites } = kills(dungeon, totals);
  return `Quái ${Math.min(normals, dungeon.normals)}/${dungeon.normals} · Boss ${Math.min(elites, dungeon.bosses)}/${dungeon.bosses}`;
}

// The way out: a walk to the exit's map through the dungeon's own gate.
export const exitSpot = (target, dungeon) => ({
  origin: target.origin, characterId: target.characterId, anywhere: true,
  sceneId: dungeon.exit.sceneId, sceneName: dungeon.exit.sceneName,
});

// At the gate, the server asks whether to leave, and the walk stops there. The leave page confirms that
// one prompt once.
export const leaveSettings = dungeon => ({
  sceneId: dungeon.sceneId, mapName: dungeon.mapName, gate: { ...dungeon.gate },
  exitSceneId: dungeon.exit.sceneId, exitName: dungeon.exit.sceneName,
});
