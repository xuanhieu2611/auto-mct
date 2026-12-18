// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Reads one destination from an NPC's teleport menu and, after approval, sends that teleport once.
// Talking uses the client's normal NPC click (`game.interact`). The client's `npc:menu-open` event is
// marked handled so the dialog stays closed. Its `go` callback is the client's own sender, the one
// the in-game Cổ Mộ Mật Thất panel calls after its đồng prompt. A sent teleport is never retried.
export async function teleportPage(command, origin, characterId, runId, settings = {}) {
  const report = message => ({ active: false, message });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  if (command !== 'quote' && command !== 'enter') return report('Lệnh dịch chuyển không hợp lệ.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('Phiên bản game này chưa được kiểm tra với dịch chuyển qua NPC.');
  }

  const { npcId, func, sceneId, cost: approved, runsHidden = false } = settings ?? {};
  const id = value => Number.isSafeInteger(value) && value > 0;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (!id(npcId) || !id(func) || !id(sceneId) || (command === 'enter' && !count(approved))) return report('Yêu cầu dịch chuyển thiếu thông tin.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const player = scene?.main;
  const tiedToCharacter = () => Number.isSafeInteger(characterId) && characterId > 0 && game?.self?.id === characterId;
  if (!tiedToCharacter() || !player || typeof bus?.on !== 'function' || typeof bus.off !== 'function'
    || typeof game.interact !== 'function' || typeof scene.chars?.get !== 'function') {
    return report('Chưa đọc được điều khiển NPC. Hãy vào game rồi thử lại.');
  }
  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID, like the client's own NPC lookups.
  const actor = scene.chars.get(0xc0000000 + npcId);
  const distance = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  if (client.socket?.open !== true) return report('Kết nối với game đã đóng.');
  // A host that keeps hidden pages at full speed, like the desktop app, can teleport while the page is hidden.
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (game.loading || !Number.isSafeInteger(scene.info?.id)) return report('Hãy chờ bản đồ tải xong rồi thử lại.');
  if (player.dead) return report('Hãy hồi sinh trước rồi mới đi về.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
    return report('Một chức năng Auto MCT khác đang chạy trong tab này.');
  }
  if (game.auto?.state?.isStart === true) return report('Hãy tắt Tự Đánh của game trước.');
  if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return report('Hãy tắt script tự động chạy riêng trước.');
  if (typeof game.travelActive === 'function' && game.travelActive()) return report('Game đang tự tìm đường. Hãy hủy chuyến đó trước.');
  if (game.canAct !== true || player.moving || game.route || game.keyWalking) return report('Hãy đứng yên và làm xong thao tác đang dở trước.');
  if (actor?.kind !== 2 || actor.cfgId !== npcId || distance(player, actor) > 4) return report('Hãy đi tới NPC dịch chuyển trước.');

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Talk once and capture the menu the server sends back.
  function readMenu() {
    return new Promise(resolve => {
      let captured = null;
      let settled = false;
      // Leave the client's emit loop before removing the listener, so its other listeners still run.
      const settle = () => setTimeout(() => {
        bus.off('npc:menu-open', onMenu);
        clearTimeout(timer);
        resolve(captured);
      }, 0);
      const onMenu = event => {
        if (settled || event?.npcId !== npcId) return;
        settled = true;
        event.handled = true;
        captured = event;
        settle();
      };
      const timer = setTimeout(() => { if (!settled) { settled = true; settle(); } }, 5000);
      bus.on('npc:menu-open', onMenu);
      try { game.interact(actor); }
      catch { settled = true; settle(); }
    });
  }
  const menu = await readMenu();
  if (!menu) return report('NPC không trả lời. Hãy tự nói chuyện với NPC một lần rồi thử lại.');
  const rows = Array.isArray(menu.menu?.trans) ? menu.menu.trans.filter(row => row?.func === func) : [];
  const row = rows.find(entry => entry?.sceneId === sceneId);
  if (!row) return report('Menu của NPC không có tầng đó.');
  const quote = {
    sceneId, name: typeof row.name === 'string' ? row.name : '', cost: row.cost, levelMin: row.levelMin, levelMax: row.levelMax,
    open: row.open === true, copper: game.attr?.copper, level: game.attr?.level,
  };
  if (command === 'quote') return { active: false, message: '', quote };

  // Enter: the fresh menu must match what was approved.
  if (!count(quote.cost) || quote.cost !== approved) return report('Giá dịch chuyển đã thay đổi. Chưa gửi gì.');
  if (!quote.open) return report(`${quote.name || 'Tầng đó'} hiện chưa mở. Chưa gửi gì.`);
  if (!count(quote.levelMin) || !count(quote.level) || quote.level < quote.levelMin) return report('Cấp của bạn chưa đủ điều kiện vào tầng này. Chưa gửi gì.');
  if (!count(quote.copper) || quote.copper < quote.cost) return report('Không đủ đồng. Chưa gửi gì.');
  if (typeof menu.go !== 'function') return report('Game chưa sẵn sàng để gửi dịch chuyển. Chưa gửi gì.');
  if (!tiedToCharacter() || client.socket?.open !== true || game.loading || scene.info?.id === sceneId) {
    return report('Game đã thay đổi trước khi dịch chuyển. Chưa gửi gì.');
  }

  const before = quote.copper;
  let refusal = '';
  const onNotice = event => { if (event?.type === 1 && typeof event.text === 'string' && !refusal) refusal = event.text; };
  bus.on('notice', onNotice);
  try {
    menu.go(sceneId);
    for (let waited = 0; waited < 15000; waited += 100) {
      await wait(100);
      if (!game.loading && scene.info?.id === sceneId) {
        const after = game.attr?.copper;
        const spent = count(after) ? before - after : null;
        const paid = spent === quote.cost ? (quote.cost ? ` Đã trả ${quote.cost} đồng.` : ' Không tốn đồng.')
          : spent === null ? '' : ` Đồng thay đổi ${-spent}, có thể do chức năng khác cũng tiêu đồng.`;
        return { active: false, entered: true, message: `Đã dịch chuyển tới ${quote.name || 'tầng đó'}.${paid}` };
      }
      if (refusal && !game.loading) return report(`Game từ chối dịch chuyển: ${refusal}`);
      if (!tiedToCharacter() || client.socket?.open !== true) break;
    }
  } catch {
    return report('Không xác nhận được lần dịch chuyển. Hãy xem lại game trước khi thử lại.');
  } finally {
    bus.off('notice', onNotice);
  }
  return report('Đã gửi dịch chuyển nhưng chưa xác nhận được. Hãy xem lại game trước khi thử lại.');
}
