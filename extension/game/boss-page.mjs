// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Opens the client's Thông tin BOSS tab, takes its first reply, and closes the window it opened.
export function bossPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.boss-run');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (!run || run.id !== runId || run.characterId !== characterId) return report('Không còn thao tác đọc danh sách boss.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  const inspect = command === 'inspect';
  if (!inspect && (command !== 'start' || settings?.op !== 'list')) return report('Yêu cầu đọc danh sách boss không hợp lệ.');
  if (!inspect && window[key]) return report('Đang đọc danh sách boss.');

  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  if (!scene || !tied() || !['on', 'off', 'emit'].every(method => typeof bus?.[method] === 'function')) {
    return report('Chưa đọc được danh sách boss. Hãy vào game rồi thử lại.');
  }
  if (game.loading || !scene.main) return report('Hãy chờ bản đồ tải xong.', { retry: true });
  if (settings.runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');

  const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => node.textContent.replace(/\s+/g, ' ').trim();
  const prompted = () => [...document.querySelectorAll('.vl-alert, .pt-alert, .lt-tip, .lt-submit, .it-prompt, .pb-alert, [aria-modal="true"]')].some(visible)
    || [...document.querySelectorAll('button')].some(button => visible(button) && ['Xác nhận', 'Đồng ý', 'Hủy bỏ'].includes(text(button)));
  if (inspect) {
    const player = scene.main;
    const sceneId = game.sceneId ?? scene.info?.id;
    const info = { sceneId, current: game.channel?.id, dead: player.dead === true,
      inDungeon: scene.info?.isFuben === true || [...document.querySelectorAll('.pb-hud')].some(visible),
      characterName: player.name ?? game.self.name };
    if (!info.dead && prompted()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (settings.sceneId !== sceneId || info.dead || info.inDungeon) return report('', { done: true, ...info });
    // A world boss is looked for within 15 tiles of its listed tile; with `radius`, a monster within that many
    // tiles of the character, as the Sóc Báu outing does.
    const around = settings.radius !== undefined;
    const radius = around ? settings.radius : 15;
    const [x, y] = around ? [player.tx, player.ty] : [settings.x, settings.y];
    if (!Array.isArray(scene.list) || ![player.tx, player.ty, x, y].every(Number.isInteger)
      || !Number.isInteger(radius) || radius < 1 || radius > 99) {
      return report(around ? 'Không đọc được vị trí nhân vật.' : 'Không đọc được vị trí Boss thế giới.');
    }
    // Names compare without case or bracketed parts, as the Flash bot's Sóc Báu search does.
    const normalized = value => typeof value === 'string'
      ? value.normalize('NFC').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase() : '';
    const distance = (x, y, actor) => Math.max(Math.abs(actor.tx - x), Math.abs(actor.ty - y));
    const actor = scene.list.filter(a => a?.kind === 3 && !a.dead && !a.noHit && a.hp > 0 && a.id > 0
      && Number.isSafeInteger(a.cfgId) && a.cfgId > 0 && !!normalized(a.name) && normalized(a.name) === normalized(settings.name)
      && distance(player.tx, player.ty, a) <= radius && distance(x, y, a) <= radius)
      .sort((a, b) => distance(x, y, a) - distance(x, y, b))[0];
    const players = scene.list.filter(a => a?.kind === 1 && a.id !== characterId && a !== player && !a.dead && a.hp !== 0
      && distance(actor?.tx ?? x, actor?.ty ?? y, a) <= 15).length;
    return report('', { done: true, ...info, players, quarry: actor ? { id: actor.id, cfgId: actor.cfgId, name: actor.name } : null });
  }
  if (prompted()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
  const windows = () => [...document.querySelectorAll('.dl-window.dl-activity')];
  if (windows().some(visible)) return report('Hãy đóng bảng Hoạt động đang mở trước.');

  const deadline = Date.now() + 5000;
  const bossSelected = win => {
    const pane = win?.querySelector('.dl-pane[data-tab="boss"]');
    return !!pane && !pane.classList.contains('hidden');
  };
  let reply;
  let opened;
  let lease;
  function onData(event) {
    const readAt = Date.now();
    if (reply !== undefined || event?.kind !== 'boss' || readAt > deadline || !tied()) return;
    const { next, secs, rows } = event.data ?? {};
    reply = typeof next === 'string' && Number.isSafeInteger(secs) && Array.isArray(rows) && rows.every(row => row && typeof row === 'object')
      ? { next, secs, readAt, rows: rows.map(({ id, name, level, model, map, sceneId, x, y, percent, killer, killerId, killerOnline, des, skill }) =>
        ({ id, name, level, model, map, sceneId, x, y, percent, killer, killerId, killerOnline, des, skill })) }
      : null;
  }
  function end(result) {
    clearTimeout(lease);
    bus.off('activity:data', onData);
    if (window[key]?.id === runId) delete window[key];
    // The client's first open can still be waiting for window art. Its own close cancels that pending show.
    if (tied() && bossSelected(opened)) {
      const buttons = [...opened.querySelectorAll('.dl-close')];
      if (buttons.length !== 1 || buttons[0].disabled || text(buttons[0]) !== 'Đóng') return report('Không đóng được bảng Hoạt động.');
      buttons[0].click();
      if (visible(opened)) return report('Không đóng được bảng Hoạt động.');
    }
    return result;
  }
  const stop = () => end(report('Đã dừng.'));
  function poll() {
    if (!tied()) return end(report('Kết nối hoặc nhân vật đã thay đổi.'));
    if (prompted()) return end(report('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.'));
    if (reply) return end(report('Đã đọc danh sách boss.', { done: true, ...reply }));
    if (reply === null || Date.now() >= deadline) return end(report('Không đọc được danh sách boss.', { unavailable: true }));
    clearTimeout(lease);
    lease = setTimeout(stop, 2000);
    return { active: true, message: 'Đang đọc danh sách boss…' };
  }
  window[key] = { id: runId, characterId, poll, stop };
  bus.on('activity:data', onData);
  try {
    bus.emit('daily:open', { panel: 'boss' });
  } catch {
    return end(report('Không mở được bảng Thông tin BOSS.'));
  }
  const candidates = windows().filter(bossSelected);
  if (candidates.length === 1) opened = candidates[0];
  return poll();
}
