// Compatibility probe only. It does not call game actions or access the socket.
const h5Access = { origins: ['https://h5.mongchiton.vn/*'] };

// Call directly from a user gesture inside the panel.
export function requestH5Access(api) {
  return api.permissions.request(h5Access);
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
  if (tab?.id == null) return { message: 'Chrome did not return an active tab. Focus the game tab and try again.' };
  if (!tab.url) {
    const granted = await api.permissions.contains(h5Access);
    return granted
      ? { message: 'Chrome did not share the active tab URL. Focus the H5 game tab and try again.' }
      : { needsH5Access: true, message: 'Chrome has not shared this tab’s URL. If you’re in the H5 game, you can allow access to that site below.' };
  }
  if (!isGameUrl(tab.url)) {
    return { message: 'The active tab is not the supported H5 play page. Switch to the game and try again.' };
  }
  try {
    const [{ result, documentId } = {}] = await api.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN', func: inspectGamePage, args: [new URL(tab.url).origin, includeSkills],
    });
    const complete = includeSkills ? 'Skill snapshot read.' : 'Compatibility check complete.';
    if (!result) return { message: 'The game tab changed before the check could run.' };
    const target = includeSkills && documentId && result.skillSnapshot?.characterId
      ? { tabId: tab.id, documentId, characterId: result.skillSnapshot.characterId, origin: new URL(tab.url).origin }
      : null;
    return { message: result.clientFound ? `${complete} No game action was taken.` : 'Game client not found. Wait until your character is in the game, then try again.', result, target };
  } catch {
    if (new URL(tab.url).protocol === 'https:' && !(await api.permissions.contains(h5Access))) {
      return { needsH5Access: true, message: 'Chrome blocked the check. Allow access to the H5 site below and try again.' };
    }
    return { message: 'Chrome blocked or interrupted the check. Verify the extension’s site access in Chrome and try again.' };
  }
}
