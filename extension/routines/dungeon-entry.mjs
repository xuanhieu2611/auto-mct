// The observed normal Doanh Trại entry. The game still has to supply and verify its current
// NPC menu and dungeon list before an action can be submitted; these constants are not a quote.
export const DOANH_TRAI_ENTRY = Object.freeze({
  townSceneId: 20002,
  npcId: 1656,
  npcName: 'Truyền Tống',
  dungeonSceneId: 20060,
  mode: 1,
  difficulty: 0,
});

// Only start the NPC leg in the town where this entry was observed. Already being inside a
// dungeon, another map, or an unreadable map must never trigger an entry request.
export function needsDoanhTraiEntry(dungeonId, sceneId) {
  return dungeonId === 'doanh-trai' && sceneId === DOANH_TRAI_ENTRY.townSceneId;
}
