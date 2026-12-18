import { isGameUrl } from './inspect.mjs';
import { previewUpgrade, TEST_CHI_LIMIT, verifyAutomaticUpgrade, verifyUpgrade } from '../routines/skill-upgrade.mjs';

// This desktop action contract was checked against this exact public H5 bundle.
const desktopMain = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';

// Runs in the game's main world. Uses either the exposed upgrade action or the same
// game-client sender as that action. No new connection, replay, or direct socket write.
export function readOrUpgradeSkill(origin, characterId, skillId, approved, pinnedMain, testChiLimit) {
  const blocked = reason => ({ kind: 'blocked', reason });
  const uint = value => Number.isSafeInteger(value) && value >= 0;
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) {
    return blocked('Trang game đã thay đổi.');
  }
  const client = window.vlcm;
  const game = client?.game;
  const id = game?.self?.id;
  if (!uint(id) || id === 0 || id !== characterId) return blocked('Nhân vật đã đổi hoặc chưa sẵn sàng.');
  const model = game.skills?.model;
  const def = model?.defs instanceof Map ? model.defs.get(skillId) : null;
  const known = model?.known instanceof Map ? model.known.get(skillId) : null;
  const copper = game.attr?.copper;
  const characterLevel = game.attr?.level;
  if (!uint(skillId) || skillId === 0 || skillId > 0x7fffffff
    || def?.id !== skillId || !uint(known?.level) || known.level === 0) {
    return blocked('Không kiểm tra lại được võ công đã chọn.');
  }

  const panel = game.skillPanels?.ui;
  const callbackExposed = panel?.model === model && typeof panel?.actions?.upgrade === 'function';
  const desktop = !document.documentElement.classList.contains('vl-touch');
  const pinnedDesktop = !callbackExposed && desktop && origin === 'https://h5.mongchiton.vn' && pinnedMain && (
    [...document.scripts].some(script => script.src === pinnedMain)
    || performance.getEntriesByName(pinnedMain, 'resource').some(entry => entry.initiatorType === 'script')
  );
  const socket = pinnedDesktop ? client.socket : null;
  const route = callbackExposed ? 'callback'
    : socket?.open === true && typeof socket.send === 'function' ? 'desktop-client' : null;
  const row = model.up instanceof Map ? model.up.get(skillId) : null;
  const standardTab = [1, 2, 3, 4].includes(def.tab);
  const reliableRow = standardTab && row?.id === skillId && row.level === known.level && typeof row.top === 'boolean';
  const skill = {
    id: skillId, name: def.name, level: known.level,
    atCap: reliableRow ? row.top : null,
    requiredCharacterLevel: reliableRow ? row.need : null,
    copperCost: reliableRow ? row.copper : null,
    remainingTraining: reliableRow && uint(row.total) && uint(row.train) && row.train <= row.total ? row.total - row.train : null,
    canUpgradeWithoutItem: route !== null,
  };
  const chi = uint(model.zhenqi) ? model.zhenqi : null;
  const state = { skill, copper, characterLevel, chi };
  if (!approved) return { kind: 'read', state, route };

  if (!uint(approved.expires) || Date.now() >= approved.expires) return blocked('Hết thời gian đồng ý. Chưa gửi gì.');
  if (!route || route !== approved.route) return blocked('Cách nâng không cần mở menu không còn dùng được. Chưa gửi gì.');
  const visible = selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length > 0);
  if (approved.automatic !== true && document.visibilityState !== 'visible') {
    return blocked('Hãy để tab game hiện trên màn hình khi nâng thủ công.');
  }
  if (game.xserver?.onHost || panel?.panelOpen || visible('.skill-panel')) {
    return blocked('Hãy dùng giao diện game thường và đóng bảng Võ công.');
  }
  if (visible('[role="dialog"], .it-prompt, .npc-dialog, .modal, .dialog, .confirm')) {
    return blocked('Đang có hộp thoại trong game. Chưa gửi gì.');
  }
  if (!reliableRow || row.top || !uint(copper) || !uint(characterLevel) || !uint(row.need) || !uint(row.copper)
    || copper < row.copper || characterLevel < row.need
    || approved.skillId !== skillId || approved.name !== skill.name || approved.level !== skill.level
    || approved.nextLevel !== skill.level + 1 || approved.requiredCharacterLevel !== row.need
    || approved.copperCost !== row.copper
    || (approved.automatic !== true && (approved.copper !== copper || approved.characterLevel !== characterLevel))) {
    return blocked('Võ công, số dư hoặc giá đã thay đổi. Hãy xem giá lại.');
  }
  const chiCost = skill.remainingTraining;
  if (!uint(chiCost) || chiCost !== approved.chiCost || (chiCost > 0 && (
    approved.automatic === true || approved.allowTestChi !== true || !uint(testChiLimit) || chiCost >= testChiLimit
    || chi === null || chi < chiCost || chi !== approved.chiBefore
  ))) return blocked('Chân khí cần hoặc số dư khác với lúc xem giá. Chưa gửi gì.');
  try {
    if (route === 'callback') {
      panel.actions.upgrade(skillId, false);
    } else {
      // The pinned build's Upgrade action serializes this skill ID and a zero consumable flag.
      const queued = socket.send(1201, writer => writer.i32(skillId).u8(0));
      if (queued === false) return blocked('Game không nhận lần nâng.');
      if (queued !== true) return { kind: 'uncertain' };
    }
    return { kind: 'submitted' };
  } catch {
    // Throwing does not prove the callback failed before it sent the action.
    return { kind: 'uncertain' };
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createNativeUpgrade(api, { sleep = wait, now = Date.now } = {}) {
  let approval = null;
  let busy = false;
  let locked = false;
  let cancelled = false;
  const blocked = message => ({ kind: 'blocked', message });

  async function stillActive(target) {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    return tab?.id === target.tabId && isGameUrl(tab.url) && new URL(tab.url).origin === target.origin;
  }

  async function run(target, skillId, approved = null) {
    const [reply] = await api.scripting.executeScript({
      target: { tabId: target.tabId, documentIds: [target.documentId] },
      world: 'MAIN', func: readOrUpgradeSkill,
      args: [target.origin, target.characterId, skillId, approved, desktopMain, TEST_CHI_LIMIT],
    });
    if (reply?.documentId !== target.documentId || !reply.result) throw new Error('Game document changed');
    return reply.result;
  }

  return {
    get locked() { return locked; },
    clear() { approval = null; if (busy) cancelled = true; },
    async prepare(target, skillId, { allowTestChi = false, automatic = false } = {}) {
      if (busy || locked) return blocked('Thao tác trước đang chạy hoặc cần bạn tự kiểm tra.');
      automatic = automatic === true;
      allowTestChi = !automatic && allowTestChi === true;
      approval = null;
      busy = true;
      cancelled = false;
      try {
        if (!target?.documentId || !target.characterId || (!automatic && !(await stillActive(target)))) {
          return blocked('Hãy Đọc võ công lại trên đúng nhân vật.');
        }
        const reply = await run(target, skillId);
        if (cancelled) return blocked('Đã hủy xem giá. Chưa gửi gì.');
        if (reply.kind === 'blocked') return blocked(reply.reason);
        if (!reply.route) return blocked('Tab này không hỗ trợ nâng không cần menu, hoặc kết nối với game đã đóng.');
        const preview = previewUpgrade(reply.state, { allowTestChi });
        if (!preview.ok) return blocked(preview.reason);
        approval = { target, plan: preview.plan, route: reply.route, allowTestChi, automatic, expires: now() + 30000 };
        return { kind: 'preview', plan: { ...preview.plan }, route: reply.route };
      } catch {
        return blocked('Không chuẩn bị được lần nâng. Chưa gửi gì.');
      } finally {
        busy = false;
      }
    },
    async submit() {
      if (busy || locked || !approval) return blocked('Hãy xem giá nâng cấp trước.');
      const pending = approval;
      const { target, plan, route, allowTestChi, automatic, expires } = pending;
      const verify = automatic ? verifyAutomaticUpgrade : verifyUpgrade;
      let attempting = false;
      busy = true;
      cancelled = false;
      try {
        if ((!automatic && !(await stillActive(target))) || approval !== pending || now() >= expires) {
          return blocked('Lần đồng ý đã hết hạn, bị hủy, hoặc không còn ở tab game đang mở. Chưa gửi gì.');
        }
        approval = null;
        attempting = true;
        const reply = await run(target, plan.skillId, { ...plan, expires, route, allowTestChi, automatic });
        if (reply.kind === 'blocked') return blocked(reply.reason);
        if (reply.kind === 'submitted') {
          // Observe only. Never repeat the upgrade, even if the server response is late.
          for (let i = 0; i < 24 && !cancelled; i++) {
            await sleep(250);
            if (cancelled) break;
            const observed = await run(target, plan.skillId);
            if (cancelled || observed.kind === 'blocked') break;
            if (verify(plan, observed.state)) return { kind: 'verified', plan };
          }
        }
      } catch {
        if (!attempting) return blocked('Không xác minh được tab game đang mở. Chưa gửi gì.');
      } finally {
        approval = null;
        busy = false;
      }
      locked = true;
      return { kind: 'uncertain', message: 'Chưa xác minh được lần nâng. Hãy xem Võ công và số dư trước khi thử lại. Không gửi lại.' };
    },
  };
}
