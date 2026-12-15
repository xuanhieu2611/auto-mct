// Phó bản clearing: kill every normal monster on the map, then each boss in turn, then walk out.
// Scene IDs, the boss name, and the exit come from VLCM-Offline's copy of the client data. The monster
// and boss counts are user-reported for the live server.
export const DUNGEONS = Object.freeze([
  Object.freeze({
    id: 'lien-tram', name: 'Liên Trảm', mapName: 'Khu Liên Trảm', sceneId: 20032, level: 15,
    normals: 1200, bosses: 8, bossNames: Object.freeze(['Quan Liên Trảm']),
    exit: Object.freeze({ sceneId: 20002, sceneName: 'Tương Dương' }),
  }),
]);

export const dungeonById = id => DUNGEONS.find(dungeon => dungeon.id === id) ?? null;

// Bosses come one at a time. If none shows up for this long, something else is going on.
export const BOSS_WAIT_MS = 120_000;

export const emptyTotals = () => ({ normals: 0, elites: 0 });

// Tự Đánh settings for one phase. Clearing skips bosses, except one that attacks first.
export function phaseSettings(dungeon, phase) {
  const clearing = phase === 'clear';
  return {
    targetMode: 'monsters', loot: null, revive: false, oneShot: false, jumpToPlayers: false,
    map: {
      sceneId: dungeon.sceneId, name: dungeon.mapName, bossNames: [...dungeon.bossNames],
      normals: clearing, elites: !clearing, idle: clearing ? 'sweep' : 'rally',
    },
  };
}

// Kills so far: earlier sessions plus the running one.
export const addKills = (totals, progress) => ({
  normals: totals.normals + (progress?.normals ?? 0),
  elites: totals.elites + (progress?.elites ?? 0),
});

// 'done' when the phase is over, a reason to stop, or null to keep going.
// Clearing is over at the expected count, or after a whole sweep of the map finds nothing left,
// so a miscounted kill or a wrong total can't keep it searching forever.
export function phaseOutcome(dungeon, phase, totals, progress) {
  if (phase === 'clear') return totals.normals >= dungeon.normals || progress?.emptySweeps > 0 ? 'done' : null;
  if (totals.elites >= dungeon.bosses) return 'done';
  if (progress?.idleMs >= BOSS_WAIT_MS) {
    return `No boss appeared for ${BOSS_WAIT_MS / 60000} minutes after ${totals.elites}/${dungeon.bosses}. Stopped inside the dungeon.`;
  }
  return null;
}

export const progressText = (dungeon, totals) =>
  `Quái ${Math.min(totals.normals, dungeon.normals)}/${dungeon.normals} · Boss ${Math.min(totals.elites, dungeon.bosses)}/${dungeon.bosses}`;

// The way out: a walk to the exit's map through the dungeon's own gate.
export const exitSpot = (target, dungeon) => ({
  origin: target.origin, characterId: target.characterId, anywhere: true,
  sceneId: dungeon.exit.sceneId, sceneName: dungeon.exit.sceneName,
});
