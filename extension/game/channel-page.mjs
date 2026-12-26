// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Lists channels from the desktop HUD picker, or changes channels as a pick in it does. While the character counts as
// fighting, the server refuses a change and says how many seconds are left: the page waits that long and asks once more.
export function channelPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.channel-run');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (!run || run.id !== runId || run.characterId !== characterId) return report('Không còn thao tác kênh.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  const { op, channel, runsHidden } = settings ?? {};
  const validId = id => Number.isSafeInteger(id) && id > 0 && id <= 255;
  if (command !== 'start' || !(op === 'list' || (op === 'change' && validId(channel)))) return report('Yêu cầu kênh không hợp lệ.');
  if (window[key]) return report('Một thao tác kênh đang chạy.');

  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const current = () => validId(game?.channel?.id) ? game.channel.id : null;
  const listing = op === 'list';
  const fail = (message, extra) => report(message, { ...(listing ? { channels: null } : {}), ...extra });
  if (!scene || !tied() || typeof bus?.emit !== 'function') return fail('Chưa đọc được kênh. Hãy vào game rồi thử lại.');
  if (game.loading || !scene.main) return fail('Hãy chờ bản đồ tải xong.', { retry: true });
  if (runsHidden !== true && document.visibilityState !== 'visible') return fail('Hãy để tab game hiện trên màn hình.');
  if (!listing) {
    if (typeof bus.on !== 'function' || typeof bus.off !== 'function') return report('Phiên bản game này không cho đổi kênh.');
    if (game.xserver?.onHost) return report('Không đổi được kênh trong server liên server.');
    if (scene.main.dead) return report('Nhân vật đã chết.');
    if (game.auto?.state?.isStart === true) return report('Hãy tắt Tự Đánh của game trước.');
    if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
      return report('Hãy chờ thao tác đang dở xong.', { retry: true });
    }
  }
  const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const text = node => node.textContent.replace(/\s+/g, ' ').trim();
  const prompted = () => shown(document, '.vl-alert, .pt-alert, .lt-tip, .lt-submit, .it-prompt, .pb-alert, [aria-modal="true"]').length > 0
    || shown(document, 'button').some(button => ['Xác nhận', 'Đồng ý', 'Hủy bỏ'].includes(text(button)) && !button.closest('.cs-win'));
  if (prompted()) return fail('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');

  const pickers = () => shown(document, '.ch-menu');
  const line = () => bus.emit('hud:button', { name: 'line' });
  if (listing && pickers().length) return fail('Hãy đóng bảng kênh đang mở trước.');
  if (!listing && current() === null) return report('Chưa đọc được kênh hiện tại.');
  if (!listing && current() === channel) return report(`Đã ở kênh ${channel}.`, { done: true, current: channel });

  const message = listing ? 'Đang đọc danh sách kênh…' : `Đang đổi sang kênh ${channel}…`;
  const answerMs = listing ? 5000 : 20_000;
  let deadline = Date.now() + answerMs;
  // The server's refusal while the character counts as fighting. The live client has no copy of the text.
  const fightNotice = /^Sau khi rời trạng thái chiến đấu có thể đổi kênh, còn:?\s*(\d+)\s*giây/;
  // A longer wait than this isn't waited out.
  const maxFightSeconds = 60;
  // The seconds left in a refusal not handled yet; when to ask again; and whether that second request was used up.
  let fighting = null;
  let askAt = null;
  let askedAgain = false;
  const onNotice = event => {
    const match = askAt === null && typeof event?.text === 'string' && fightNotice.exec(event.text.normalize('NFC').trim());
    if (match) fighting = Number(match[1]);
  };
  // The picker's own change. The `channel:change` event drops a second request for the same channel within 30 s, so it's
  // only for a client without the picker's.
  function ask() {
    const own = {};
    bus.emit('channel:m-noi', own);
    if (typeof own.doi === 'function') own.doi(channel);
    else bus.emit('channel:change', { id: channel });
  }
  let lease;
  function end(result) {
    clearTimeout(lease);
    if (!listing) bus.off('notice', onNotice);
    if (window[key]?.id === runId) delete window[key];
    // On desktop, the same HUD action only hides an open picker. Never press a channel row to dismiss it.
    if (listing && tied() && !game.xserver?.onHost && pickers().length === 1) {
      try { line(); }
      catch { return fail('Không đóng được bảng kênh.'); }
      if (pickers().length) return fail('Không đóng được bảng kênh.');
    }
    return result;
  }
  const stop = () => end(fail(listing ? 'Đã dừng.' : 'Đã dừng. Yêu cầu đổi kênh đã gửi có thể vẫn diễn ra.'));
  function poll() {
    if (!tied()) return end(fail('Kết nối hoặc nhân vật đã thay đổi.'));
    if (prompted()) return end(fail('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.'));
    if (listing) {
      const menus = pickers();
      if (menus.length === 1 && Date.now() <= deadline) {
        // The channel plugin renders rows in reply order, including disabled current/full rows. Only labels
        // are exposed in the desktop picker, so reject unknown labels rather than guess IDs by row index.
        const rows = shown(menus[0], '.ch-menu-list .ch-menu-item');
        const ids = rows.slice(1).map(row => {
          const label = text(row).normalize('NFC').replace(/\s*\[Đầy\]$/i, '').replace(/\s*\[ĐT\]$/i, '');
          const match = /^(?:Kênh\s*(\d+)|(\d+)\s*Khu)$/i.exec(label);
          return match ? Number(match[1] ?? match[2]) : null;
        });
        if (/^\[Máy chủ(?: \d+)?\]$/.test(text(rows[0] ?? menus[0])) && ids.length && ids.every(validId) && new Set(ids).size === ids.length) {
          return end(report('Đã đọc danh sách kênh.', { done: true, channels: ids, current: current() }));
        }
      }
      if (Date.now() >= deadline) return end(fail('Không đọc được danh sách kênh.', { unavailable: true }));
    } else {
      if (current() === channel && !game.loading && scene.main) return end(report(`Đã sang kênh ${channel}.`, { done: true, current: channel }));
      if (fighting !== null) {
        const seconds = fighting;
        fighting = null;
        if (askedAgain || seconds > maxFightSeconds) {
          return end(report(`Không đổi được sang kênh ${channel} vì còn trong trạng thái chiến đấu.`, { refused: true }));
        }
        // One second more, since the notice counts whole seconds.
        askAt = Date.now() + (seconds + 1) * 1000;
      }
      if (askAt !== null) {
        if (scene.main?.dead) return end(report('Nhân vật đã chết.'));
        if (Date.now() >= askAt && !game.loading && scene.main) {
          askAt = null;
          askedAgain = true;
          deadline = Date.now() + answerMs;
          try { ask(); }
          catch { return end(report('Không đổi được kênh.')); }
        }
      } else if (Date.now() >= deadline) return end(report(`Không đổi được sang kênh ${channel}.`, { refused: true }));
    }
    clearTimeout(lease);
    lease = setTimeout(stop, 2000);
    const left = askAt === null ? 0 : Math.max(0, Math.ceil((askAt - Date.now()) / 1000));
    return { active: true, message: askAt === null ? message : `Vừa chiến đấu. Đổi sang kênh ${channel} sau ${left} giây…` };
  }
  window[key] = { id: runId, characterId, poll, stop };
  try {
    if (listing) line();
    else {
      bus.on('notice', onNotice);
      ask();
    }
  } catch {
    return end(fail(listing ? 'Không mở được bảng kênh.' : 'Không đổi được kênh.'));
  }
  return poll();
}
