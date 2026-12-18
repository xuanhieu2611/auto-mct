// Compatibility probe only. It does not call game actions or access the socket.
const h5Access = { origins: ['https://h5.mongchiton.vn/*'] };

// Call directly from a user gesture inside the panel.
export function requestH5Access(api) {
  return api.permissions.request(h5Access);
}

export function hasH5Access(api) {
  return api.permissions.contains(h5Access);
}

export function isGameUrl(value) {
  try {
    const { origin, pathname } = new URL(value);
    return ['https://h5.mongchiton.vn', 'http://localhost:3100', 'http://127.0.0.1:3100'].includes(origin)
      && (pathname === '/choi' || pathname === '/choi/');
  } catch {
    return false;
  }
}

// Injected into the page's main world. It must not depend on module scope.
export function inspectGamePage(expectedOrigin, includeSkills) {
  if (location.origin !== expectedOrigin || !['/choi', '/choi/'].includes(location.pathname)) return null;
  const game = window.vlcm?.game;
  const model = game?.skills?.model;
  const report = {
    clientFound: Boolean(game),
    touchLayout: document.documentElement.classList.contains('vl-touch'),
    skillDefinitionsReady: model?.defs instanceof Map && model.defs.size > 0,
    learnedSkillsReady: model?.known instanceof Map && model.known.size > 0,
    upgradeRecordsReady: model?.up instanceof Map && model.up.size > 0,
    playerLevelReady: Number.isSafeInteger(game?.attr?.level),
    copperReady: Number.isSafeInteger(game?.attr?.copper),
    upgradeCallbackExposed: typeof game?.skillPanels?.ui?.actions?.upgrade === 'function',
  };
  if (!includeSkills) return report;

  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  report.skillSnapshot = {
    characterId: count(game?.self?.id), characterLevel: count(game?.attr?.level),
    copper: count(game?.attr?.copper), legacyUpgraderActive: Boolean(window.__skillUpgrader), skills: [],
  };
  if (!report.learnedSkillsReady || !report.skillDefinitionsReady) return report;
  for (const [id, known] of model.known) {
    const def = model.defs.get(id);
    const level = count(known?.level);
    if (!count(id) || def?.id !== id || typeof def.name !== 'string' || !def.name.trim() || !level) continue;
    const skill = { id, name: def.name, level, details: 'unknown', need: null, copper: null, chi: null };
    report.skillSnapshot.skills.push(skill);
    // The mirrored client does not offer its normal Upgrade button for tab 5 (Kỹ năng khác).
    if (def.tab === 5) { skill.details = 'not-supported'; continue; }
    const row = report.upgradeRecordsReady ? model.up.get(id) : null;
    if (row?.id !== id || row.level !== level || typeof row.top !== 'boolean' || count(def.tab) === null) continue;
    if (row.top) { skill.details = 'capped'; continue; }
    skill.need = count(row.need);
    skill.copper = count(row.copper);
    const total = count(row.total);
    const trained = count(row.train);
    if (total !== null && trained !== null && trained <= total) skill.chi = total - trained;
    if ([skill.need, skill.copper, skill.chi].every(value => value !== null)) skill.details = 'available';
  }
  return report;
}

// Automatic upgrades re-read the original document, never whichever tab is active now.
export async function inspectPinnedSkills(api, target) {
  const [reply] = await api.scripting.executeScript({
    target: { tabId: target.tabId, documentIds: [target.documentId] },
    world: 'MAIN', func: inspectGamePage, args: [target.origin, true],
  });
  if (reply?.documentId !== target.documentId || reply.result?.skillSnapshot?.characterId !== target.characterId) {
    return { target: null };
  }
  return { target, result: reply.result };
}

export async function inspectActiveTab(api, includeSkills = false) {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (tab?.id == null) return { message: 'Chrome không cho biết tab đang mở. Bấm vào tab game rồi thử lại.' };
  if (!tab.url) {
    const granted = await api.permissions.contains(h5Access);
    return granted
      ? { message: 'Chrome không cho biết địa chỉ tab đang mở. Bấm vào tab game rồi thử lại.' }
      : { needsH5Access: true, message: 'Chrome chưa cho đọc tab này. Nếu đây là tab game, bấm “Cho phép truy cập” ở đầu bảng.' };
  }
  if (!isGameUrl(tab.url)) {
    return { message: 'Tab đang mở không phải trang chơi game. Chuyển sang tab game rồi thử lại.' };
  }
  try {
    const [{ result, documentId } = {}] = await api.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN', func: inspectGamePage, args: [new URL(tab.url).origin, includeSkills],
    });
    const complete = includeSkills ? 'Đã đọc võ công.' : 'Đã kiểm tra tương thích.';
    if (!result) return { message: 'Tab game đã đổi trước khi kịp kiểm tra.' };
    const target = includeSkills && documentId && result.skillSnapshot?.characterId
      ? { tabId: tab.id, documentId, characterId: result.skillSnapshot.characterId, origin: new URL(tab.url).origin }
      : null;
    return { message: result.clientFound ? `${complete} Không có thao tác nào trong game.` : 'Không thấy trò chơi. Đợi nhân vật vào game rồi thử lại.', result, target };
  } catch {
    if (new URL(tab.url).protocol === 'https:' && !(await api.permissions.contains(h5Access))) {
      return { needsH5Access: true, message: 'Chrome đã chặn việc kiểm tra. Bấm “Cho phép truy cập” ở đầu bảng rồi thử lại.' };
    }
    return { message: 'Chrome đã chặn hoặc ngắt việc kiểm tra. Xem quyền truy cập trang web của tiện ích trong Chrome rồi thử lại.' };
  }
}
