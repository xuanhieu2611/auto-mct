// Normal, Sơ entries through Truyền Tống's server-populated dungeon list.
const town = { townSceneId: 20002, npcId: 1656, npcName: 'Truyền Tống', mode: 1, difficulty: 0 };
const entries = new Map([
  ['lien-tram', { rowName: 'Liên Trảm', dungeonSceneId: 20032, level: 15, group: 'Hỗn hợp', arrivalName: 'Liên Trảm' }],
  ['thien-quan', { rowName: 'Thiên Quan', dungeonSceneId: 20038, level: 20, group: 'Hỗn hợp', arrivalName: 'Thiên Quan 1' }],
  ['doanh-trai', { rowName: 'Doanh Trại', dungeonSceneId: 20060, level: 25, group: 'Hỗn hợp', arrivalName: 'Doanh Trại 1' }],
  ['luong-nghi', { rowName: 'Lưỡng nghi Trận', dungeonSceneId: 20176, level: 35, group: 'Tổ đội', arrivalName: 'Lưỡng Nghi Trận' }],
]);

export function townDungeonEntry(dungeonId, sceneId) {
  const entry = entries.get(dungeonId);
  return sceneId === town.townSceneId && entry ? { ...town, ...entry } : null;
}
