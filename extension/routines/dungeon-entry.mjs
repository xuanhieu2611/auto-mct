// Normal, Sơ entries through Truyền Tống's server-populated dungeon list.
const town = { townSceneId: 20002, npcId: 1656, npcName: 'Truyền Tống', mode: 1, difficulty: 0 };
const entries = new Map([
  ['lien-tram', { rowName: 'Liên Trảm', dungeonSceneId: 20032, level: 15, group: 'Hỗn hợp', arrivalName: 'Liên Trảm' }],
  ['thien-quan', { rowName: 'Thiên Quan', dungeonSceneId: 20038, level: 20, group: 'Hỗn hợp', arrivalName: 'Thiên Quan 1' }],
  ['doanh-trai', { rowName: 'Doanh Trại', dungeonSceneId: 20060, level: 25, group: 'Hỗn hợp', arrivalName: 'Doanh Trại 1' }],
  // The entry menu shows the name and level. Hỗn hợp is assumed; a row in another group won't match.
  ['phu-tu', { rowName: 'Phu Tử Trận', dungeonSceneId: 20175, level: 30, group: 'Hỗn hợp', arrivalName: 'Phu Tử Trận' }],
  ['luong-nghi', { rowName: 'Lưỡng nghi Trận', dungeonSceneId: 20176, level: 35, group: 'Tổ đội', arrivalName: 'Lưỡng Nghi Trận' }],
  // The row name and level are from the live menu, the scene from VLCM-Offline's client data. The group is assumed
  // like Thiên Quan's: a row that reads otherwise isn't found, and the run skips Mê Cung.
  ['me-cung', { rowName: 'Mê Cung Trận', dungeonSceneId: 20033, level: 40, group: 'Hỗn hợp', arrivalName: 'Mê Cung 1' }],
  // The native list doesn't expose map IDs. Require a unique level-50 row, not an assumed name.
  ['van-thu', { dungeonSceneId: 20195, level: 50, arrivalName: 'Vạn Thú' }],
]);

export function townDungeonEntry(dungeonId, sceneId) {
  const entry = entries.get(dungeonId);
  return sceneId === town.townSceneId && entry ? { ...town, ...entry } : null;
}
