// Runs in the game's main world. Advance only on panel polls, so closing the panel
// cannot leave behind an action that will submit later. Use the native UI, not packet replay.
// A phó bản this character can't enter now (level too low, no attempt left, not in the list of those it can enter,
// or its row or attempt count unreadable) ends `skipped` with the list window closed, so a run can go on to the next.
// The arrival and a skip for no attempt left report the row's count as `count: { used, max }`. With `lastCount`, the
// count an earlier pass of the same queue entry read, it enters only if the count went up since, and otherwise ends
// skipped with `unchanged`, so a repeat never enters on a count the game didn't move.
export function dungeonEntryPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, arrived = false, skipped = false, extra = {}) => ({ active: false, message, arrived, ...(skipped && { skipped }), ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.dungeon-entry');
  if (command !== 'start') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác vào phó bản.');
    return command === 'stop' ? run.stop() : command === 'status' ? run.poll() : report('Lệnh không hợp lệ.');
  }
  if (origin !== 'https://h5.mongchiton.vn' || document.documentElement.classList.contains('vl-touch')) {
    return report('Tự vào phó bản chỉ dùng được trên giao diện máy tính của game H5.');
  }
  if (window[key]) return report('Một thao tác vào phó bản đang chạy.');
  const { npcId, townSceneId, dungeonSceneId, rowName, arrivalName, level, group, mode, difficulty, runsHidden, lastCount } = settings;
  const vanThu = dungeonSceneId === 20195 && level === 50;
  const countable = value => Number.isSafeInteger(value) && value >= 0;
  if (!runId || !Number.isSafeInteger(characterId) || characterId <= 0 || npcId !== 1656 || townSceneId !== 20002
    || !Number.isSafeInteger(dungeonSceneId) || dungeonSceneId === townSceneId || !Number.isSafeInteger(level) || level <= 0
    || !arrivalName || (!vanThu && (!rowName || !['Hỗn hợp', 'Tổ đội'].includes(group))) || mode !== 1 || difficulty !== 0
    || (lastCount != null && !(countable(lastCount.used) && countable(lastCount.max) && lastCount.used < lastCount.max))) {
    return report('Yêu cầu vào phó bản không hợp lệ.');
  }
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const player = scene?.main;
  const actor = scene?.chars?.get?.(0xc0000000 + npcId);
  const connected = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => node?.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const matches = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const one = (root, selector) => {
    const found = matches(root, selector);
    return found.length === 1 ? found[0] : null;
  };
  const text = node => node?.textContent?.trim();
  const button = node => node?.tagName === 'BUTTON' && !node.disabled;
  const panels = () => matches(document, '.pb-list-win');
  const dungeonPrompts = '.pb-alert, .pb-ask, .pb-lenh';
  const modal = () => matches(document, dungeonPrompts).length > 0 || (vanThu
    && matches(document, 'dialog[open], [role="dialog"][aria-modal="true"]').length > 0);
  const ready = () => connected() && !game.loading && scene?.info?.id === townSceneId && scene.main === player
    && game.canAct === true && !player?.dead && !player?.moving && !game.route && !game.keyWalking
    && game.travelActive?.() !== true && game.auto?.state?.isStart !== true
    && !window[Symbol.for('auto-mct.combat-run')]?.status?.().active
    && !window[Symbol.for('auto-mct.travel-run')]?.status?.().active
    && (runsHidden === true || document.visibilityState === 'visible');
  const near = () => actor?.kind === 2 && actor.cfgId === npcId && scene.chars.get(0xc0000000 + npcId) === actor
    && Math.max(Math.abs(player.tx - actor.tx), Math.abs(player.ty - actor.ty)) <= 4;
  if (!player || !ready() || !near() || !Number.isSafeInteger(game.attr?.level)
    || typeof game.interact !== 'function' || !['on', 'off', 'emit'].every(method => typeof bus?.[method] === 'function')) {
    return report(`Hãy đứng yên gần Truyền Tống, tắt Tự Đánh của game và kiểm tra cấp ${level}.`);
  }
  if (game.attr.level < level) return report(`Nhân vật chưa đủ cấp ${level} để vào ${arrivalName}.`, false, true);
  if (modal() || panels().length) return report('Hãy đóng hộp thoại và cửa sổ phó bản trước.');

  let menu = null;
  let listening = true;
  let phase = 'npc';
  let deadline = Date.now() + 5000;
  let message = 'Đang nói chuyện với Truyền Tống…';
  let panel;
  let lease;
  // The row's count as read before pressing Vào.
  let read = null;
  const onMenu = event => {
    if (phase !== 'npc' || event?.handled || event?.npcId !== npcId || !ready() || !near()) return;
    const func = event.menu?.funcs?.find?.(item => item.id === 16 && item.name === 'Phó bản');
    if (!func) return;
    event.handled = true;
    menu = { npcId, func: func.id, name: func.name, handled: false };
  };
  const detach = () => { if (listening) { listening = false; bus.off('npc:menu-open', onMenu); } };
  const end = (reason, arrived, skipped, extra) => {
    detach();
    clearTimeout(lease);
    delete window[key];
    return report(reason, arrived, skipped, extra);
  };
  // Closes the list window with its own close button, which only hides it and sends nothing, then ends skipped.
  const skip = (reason, extra) => {
    const close = one(panel, '.pb-close');
    if (!button(close)) return end(`${reason} Không đóng được danh sách phó bản.`);
    close.click();
    return panels().length ? end(`${reason} Không đóng được danh sách phó bản.`) : end(reason, false, true, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
  };
  const pending = () => ({ active: true, message });
  function dungeonRow(root) {
    const rows = matches(root, '.pb-row').filter(row => text(row.querySelector('.pb-col-level')) === `${level}cấp`
      && (vanThu || (text(row.querySelector('.pb-col-name')?.firstChild)?.normalize('NFC').toLowerCase() === rowName.toLowerCase()
        && text(row.querySelector('.pb-col-team')) === group)));
    return rows.length === 1 ? rows[0] : null;
  }
  // The traced native row has four columns and no cost field. Reject any other layout or group;
  // the separate, paid PBản Lệnh path is also ruled out by the Thường / Sơ check before Vào.
  function freeSoloRow(row) {
    const columns = ['name', 'level', 'team', 'count'].map(name => row?.querySelector(`.pb-col-${name}`));
    return row?.children?.length === columns.length && columns.every((col, i) => col && row.children[i] === col)
      && !!text(columns[0].firstChild) && ['Đơn', 'Hỗn hợp'].includes(text(columns[2]));
  }
  const attempts = row => /^(\d+)\/(\d+)lần$/.exec(text(row?.querySelector('.pb-col-count')));
  function hasAttempt(row) {
    const count = attempts(row);
    return count && Number(count[1]) < Number(count[2]);
  }
  function poll() {
    renew();
    if (!connected()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    if (phase === 'sent') {
      if (vanThu && modal()) return end('Game đang hỏi xác nhận. Hãy kiểm tra trong game.');
      const here = client.scene?.info?.id;
      if (!game.loading && here === dungeonSceneId) return end(`Đã vào ${arrivalName}.`, true, false, { count: read });
      if (!game.loading && Number.isSafeInteger(here) && here !== townSceneId) return end('Game đã chuyển sang bản đồ khác.');
      if (Date.now() >= deadline) return end('Đã bấm Vào nhưng chưa xác nhận được bản đồ. Hãy kiểm tra trong game.');
      if (matches(document, '.pb-alert, .pb-lenh').length) return end('Game đang hỏi xác nhận. Hãy kiểm tra trong game.');
      const party = matches(document, '.pb-ask');
      if (party.length && (group !== 'Tổ đội' || party.length !== 1)) return end('Game đang hỏi xác nhận. Hãy kiểm tra trong game.');
      message = party.length ? 'Đang chờ tổ đội tự xác nhận trong game…' : `Đã bấm Vào. Đang chờ ${arrivalName}…`;
      return pending();
    }
    if (!ready() || !near() || modal()) return end('Game đã thay đổi hoặc đang có hộp thoại. Chưa bấm Vào.');
    if (Date.now() >= deadline && phase === 'list' && one(document, '.pb-list-win') === panel) {
      const reason = `Không thấy đúng một dòng ${arrivalName} trong danh sách phó bản.`;
      return vanThu ? end(`${reason} Chưa bấm Vào.`) : skip(`Không thấy ${arrivalName} trong danh sách phó bản.`);
    }
    if (Date.now() >= deadline) return end(`Không đọc được menu ${arrivalName}. Chưa bấm Vào.`);
    if (phase === 'npc') {
      if (!menu) return pending();
      if (panels().length) return end('Cửa sổ phó bản đã mở ngoài thao tác này.');
      detach();
      phase = 'list';
      deadline = Date.now() + 5000;
      message = 'Đang kiểm tra danh sách phó bản…';
      bus.emit('npc:function', menu);
      panel = one(document, '.pb-list-win');
      return menu.handled && panel ? pending() : end('Không mở được danh sách phó bản.');
    }
    if (one(document, '.pb-list-win') !== panel) return end('Cửa sổ phó bản đã thay đổi. Chưa bấm Vào.');
    if (phase === 'list') {
      const row = dungeonRow(panel);
      if (!row) return pending();
      if (vanThu && !freeSoloRow(row)) return end(`Không xác nhận được lượt miễn phí không cần tổ đội của ${arrivalName}. Chưa bấm Vào.`);
      const count = attempts(row);
      if (!count) return skip(`Không đọc được số lượt ${arrivalName}.`);
      read = { used: Number(count[1]), max: Number(count[2]) };
      if (!hasAttempt(row)) return skip(`${arrivalName} đã hết lượt (${count[1]}/${count[2]} lần).`, { count: read, usedUp: true });
      if (lastCount && (read.max !== lastCount.max || read.used <= lastCount.used)) {
        return skip(`Số lượt ${arrivalName} là ${count[1]}/${count[2]} lần, không tăng so với lần trước (${lastCount.used}/${lastCount.max} lần). Không vào lại.`, { count: read, unchanged: true });
      }
      const filter = one(panel, '.pb-check');
      if (!button(filter)) return end(`Không kiểm tra được điều kiện vào ${arrivalName}.`);
      if (!filter.classList.contains('is-on')) filter.click();
      const eligible = dungeonRow(panel);
      if (!button(eligible)) return skip(`${arrivalName} không có trong danh sách có thể vào.`);
      if (vanThu && !freeSoloRow(eligible)) return end('Điều kiện vào Vạn Thú đã thay đổi. Chưa bấm Vào.');
      eligible.click();
      const difficultyButton = one(panel, '.pb-muc-btn');
      if (!button(difficultyButton) || one(panel, '.pb-muc-menu')) return end('Không kiểm tra được độ khó.');
      difficultyButton.click();
      const easy = one(panel, `.pb-muc-item[data-muc="${difficulty}"]`);
      if (!button(easy) || text(easy) !== 'Sơ' || easy.classList.contains('is-locked')) return end('Không chọn được độ khó Sơ.');
      easy.click();
      phase = 'submit';
      return pending();
    }
    const enter = one(panel, '.pb-enter-btn');
    const selected = dungeonRow(panel);
    if (!hasAttempt(selected) || (vanThu && !freeSoloRow(selected)) || !selected.classList.contains('is-selected')
      || !one(panel, '.pb-check.is-on') || one(panel, '.pb-muc-menu')
      || text(one(panel, '.pb-mode-value:not(.pb-muc-value)')) !== 'Thường' || text(one(panel, '.pb-muc-value')) !== 'Sơ'
      || !button(enter) || text(enter) !== 'Vào') return end(`Lựa chọn ${arrivalName}, Sơ, Thường đã thay đổi. Chưa bấm Vào.`);
    phase = 'sent';
    deadline = Date.now() + (group === 'Tổ đội' ? 60000 : 20000);
    message = `Đã bấm Vào. Đang chờ ${arrivalName}…`;
    enter.click();
    return pending();
  }
  window[key] = { id: runId, poll, stop: () => end(phase === 'sent' ? 'Đã dừng. Lần vào đã gửi có thể vẫn diễn ra.' : 'Đã dừng.') };
  renew();
  bus.on('npc:menu-open', onMenu);
  try { game.interact(actor); }
  catch { return end('Không nói chuyện được với Truyền Tống.'); }
  return pending();
}
