// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Nhận quà through the game's own gift windows (its `daily` plugin): Mỗi ngày tích lũy (`.dl-sign`, the HUD's Điểm
// danh) and Hoạt động (`.dl-activity`) with its Năng động and Phần thưởng đăng nhập và online tabs. They open on the
// client bus's `daily:open`, as the HUD buttons do, and every answer of the server comes with the client's gift store
// on `daily:data`, which is what this reads. Every claim is the window's own button. `start` runs one step, advancing
// only on polls:
// - open `panel` ('sign', 'active', 'online'): opens that window or tab, waits for the server's answer, and reports
//   its gifts as `facts`.
// - claim `gift` ({ kind, day, index }, named `label`): presses that gift's button once, only while it is enabled and the
//   bag has more than 1 free slot, as the window asks, and confirms the claim by the store showing it claimed and each
//   of `items`, bag item IDs, rising in the bag. It reports the window's facts after the claim.
// `close` closes both gift windows with their Đóng, which only hides them and sends nothing.
// Any other dialog on screen stops a step, before a press or while confirming one. Nothing is confirmed or retried.
export function giftPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.gift-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác nhận quà.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (!['start', 'close'].includes(command)) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const bag = game?.items?.store;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const one = (root, selector) => {
    const found = root ? shown(root, selector) : [];
    return found.length === 1 ? found[0] : null;
  };
  if (!client || !scene?.main || !tied() || game.loading) return report('Hãy vào game và chờ bản đồ tải xong.');
  // The touch layout has other gift windows.
  if (document.documentElement.classList.contains('vl-touch')) return report('Nhận quà chỉ dùng được trên giao diện máy tính của game.');
  if (!['on', 'off', 'emit'].every(method => typeof bus?.[method] === 'function')
    || typeof bag?.countOf !== 'function' || typeof bag.freeSlots !== 'function') {
    return report('Phiên bản game này không cho nhận quà.');
  }

  const signWin = () => one(document, '.dl-window.dl-sign');
  const activityWin = () => one(document, '.dl-window.dl-activity');
  // The Hoạt động tab shown now: the window keeps one pane per tab and hides all but the current one.
  const pane = tab => one(activityWin(), `.dl-pane[data-tab="${tab}"]`);
  const closeWin = win => {
    const close = one(win, '.dl-close');
    if (!close || text(close) !== 'Đóng') return false;
    close.click();
    return true;
  };
  // A dialog of the game's own: a modal box, or a button answering one, outside the gift windows.
  const answers = ['Xác nhận', 'Đồng ý', 'Hủy', 'Hủy bỏ'];
  const prompted = () => shown(document, '[aria-modal="true"], .it-prompt, .modal, .confirm').length > 0
    || shown(document, 'button').some(button => answers.includes(text(button)) && !button.closest('.dl-window'));

  if (command === 'close') {
    const closed = [];
    if (closeWin(signWin())) closed.push('Mỗi ngày tích lũy');
    if (closeWin(activityWin())) closed.push('Hoạt động');
    return report(closed.length ? `Đã đóng ${closed.join(', ')}.` : '', { closed });
  }
  if (window[key]) return report('Một thao tác nhận quà đang chạy.');

  const { op, panel, gift, label, items = [], runsHidden } = settings ?? {};
  const panels = ['sign', 'active', 'online'];
  // Each kind of gift: the window part showing it, and the store's answer that confirms it.
  const kinds = { sign: 'sign', tier: 'sign', check: 'active', chest: 'active', login: 'online', box: 'online' };
  const { kind, day, index } = gift ?? {};
  if (!(op === 'open' && panels.includes(panel))
    && !(op === 'claim' && Object.hasOwn(kinds, kind) && typeof label === 'string' && label
      && (!['tier', 'login'].includes(kind) || (Number.isSafeInteger(day) && day > 0))
      && (kind !== 'chest' || (Number.isSafeInteger(index) && index >= 1 && index <= 4))
      && Array.isArray(items) && items.every(id => Number.isSafeInteger(id) && id > 0))) {
    return report('Yêu cầu nhận quà không hợp lệ.');
  }
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (prompted()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');

  const names = { sign: 'Mỗi ngày tích lũy', active: 'Năng động', online: 'Phần thưởng đăng nhập và online' };
  const part = op === 'open' ? panel : kinds[kind];
  // The store's packet that answers: the window's own, or the box's.
  const what = kind === 'box' ? 'box' : part;
  let store = null;
  const seen = new Set();
  const onData = event => {
    if (!event?.store) return;
    store = event.store;
    seen.add(event.what);
  };
  const bagItems = list => (Array.isArray(list) ? list : [])
    .filter(reward => Number.isSafeInteger(reward?.id) && reward.id > 0)
    .map(({ id, count, name }) => ({ id, count, name }));
  const signed = sign => sign?.open === true && (sign.mask & (1 << sign.today)) !== 0;
  const boxLeft = () => {
    const left = typeof store?.boxLeft === 'function' ? store.boxLeft(performance.now()) : -1;
    return Number.isSafeInteger(left) ? left : -1;
  };
  function facts() {
    if (part === 'sign') {
      const sign = store?.sign;
      return sign && {
        open: sign.open === true, signed: sign.open !== true || signed(sign),
        tiers: (sign.tiers ?? []).map(({ day: days, state, rewards }) => ({ day: days, state, items: bagItems(rewards) })),
      };
    }
    if (part === 'active') {
      const active = store?.active;
      return active && {
        checked: active.checked === true, score: active.score,
        chests: (active.chests ?? []).map(({ need, state, reward }, at) => ({ index: at + 1, need, state, items: bagItems([reward]) })),
      };
    }
    const online = store?.online;
    return online && {
      loginDays: online.loginDays,
      logins: (online.logins ?? []).map(({ day: days, state, rewards }) => ({ day: days, state, items: bagItems(rewards) })),
      box: boxLeft(),
    };
  }

  let phase;
  let deadline;
  let message;
  let lease;
  const before = new Map();
  const end = (reason, extra = {}) => {
    bus.off('daily:data', onData);
    clearTimeout(lease);
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
  };
  const pending = () => ({ active: true, message });

  function open() {
    if (prompted()) return end('Game đang mở một hộp thoại khác. Chưa nhận quà.');
    const late = Date.now() >= deadline;
    if (!seen.has(part)) return late ? end(`Không đọc được ${names[part]}.`) : pending();
    const read = facts();
    if (!read) return end(`Không đọc được ${names[part]}.`);
    // A closed sign-in month: the client closes the window by itself.
    if (part === 'sign' && !read.open) return end(`${names.sign} đang đóng.`, { done: true, facts: read });
    if (!(part === 'sign' ? signWin() : pane(part))) return late ? end(`Không mở được ${names[part]}.`) : pending();
    return end(`Đã mở ${names[part]}.`, { done: true, facts: read });
  }

  // The gift's button, only while it is the one gift it claims and enabled, or null.
  function claimButton() {
    const ready = (button, wording) => (visible(button) && !button.disabled && text(button) === wording ? button : null);
    if (kind === 'sign') return ready(one(signWin(), 'button.dl-sign-btn'), 'Tích lũy');
    if (kind === 'tier') {
      // Nhận quà claims the tier of the tab pressed down, so press that tab first.
      const win = signWin();
      const wording = `${day} ngày`;
      const tabs = win ? shown(win, '.dl-sign-tabs .dl-tab').filter(tab => text(tab) === wording) : [];
      if (tabs.length !== 1) return null;
      if (!tabs[0].classList.contains('is-down')) tabs[0].click();
      if (text(one(win, '.dl-sign-tabs .dl-tab.is-down')) !== wording) return null;
      return ready(one(win, 'button.dl-sign-get'), 'Nhận quà');
    }
    if (kind === 'check') return ready(one(pane('active'), 'button.dl-second'), 'Nhận');
    if (kind === 'chest') {
      const chests = pane('active') ? [...pane('active').querySelectorAll('button.dl-chest')] : [];
      return chests.length === 4 ? ready(chests[index - 1], 'Nhận') : null;
    }
    if (kind === 'login') {
      const wording = `Tuần này đăng nhập ${day} ngày`;
      const rows = pane('online') ? shown(pane('online'), '.dl-row').filter(row => text(row.querySelector('.dl-white')) === wording) : [];
      return rows.length === 1 ? ready(rows[0].querySelector('button.dl-small'), 'Nhận') : null;
    }
    const box = one(pane('online'), 'button.dl-giftbox');
    return box?.classList.contains('is-ready') && !box.classList.contains('is-wait') ? ready(box, 'Quà tặng') : null;
  }
  function claimed() {
    if (!store || !seen.has(what)) return false;
    if (kind === 'sign') return signed(store.sign);
    if (kind === 'tier') return store.sign?.tiers?.find(tier => tier.day === day)?.state === 2;
    if (kind === 'check') return store.active?.checked === true;
    if (kind === 'chest') return store.active?.chests?.[index - 1]?.state === 2;
    if (kind === 'login') return store.online?.logins?.find(login => login.day === day)?.state === 2;
    // The box starts its next countdown, or has no more today.
    return boxLeft() !== 0;
  }
  const arrived = () => items.every(id => bag.countOf(id) > before.get(id));

  function claim() {
    if (phase === 'press') {
      if (prompted()) return end('Game đang mở một hộp thoại khác. Chưa nhận quà.');
      const button = claimButton();
      if (!button) return end(`Không thấy nút nhận ${label}. Chưa nhận.`);
      if (!(bag.freeSlots() > 1)) return end('Hành trang cần hơn 1 ô trống để nhận quà.');
      for (const id of items) before.set(id, bag.countOf(id));
      seen.clear();
      phase = 'sent';
      deadline = Date.now() + 8000;
      message = `Đang nhận ${label}…`;
      button.click();
      return pending();
    }
    if (claimed() && arrived()) return end(`Đã nhận ${label}.`, { done: true, facts: facts() });
    if (prompted()) return end(`Game hiện hộp thoại sau khi nhận ${label}. Hãy kiểm tra trong game.`, { uncertain: true });
    if (Date.now() < deadline) return pending();
    return end(claimed() ? `Đã nhận ${label} nhưng chưa thấy vật phẩm vào hành trang. Hãy kiểm tra trong game.`
      : `Đã bấm nhận ${label} nhưng chưa xác nhận được. Hãy kiểm tra trong game.`, { uncertain: true });
  }

  function poll() {
    renew();
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    return op === 'open' ? open() : claim();
  }

  window[key] = { id: runId, poll, stop: () => end(phase === 'sent' ? 'Đã dừng. Lần nhận đã gửi có thể vẫn diễn ra.' : 'Đã dừng.') };
  renew();
  bus.on('daily:data', onData);
  if (op === 'open') {
    // The sign-in window asks the server only as it opens, so one already open is opened again.
    if (part === 'sign' && signWin() && (!closeWin(signWin()) || signWin())) return end(`Không mở lại được ${names.sign}.`);
    phase = 'asking';
    deadline = Date.now() + 5000;
    message = `Đang mở ${names[part]}…`;
    try { bus.emit('daily:open', { panel }); }
    catch { return end(`Không mở được ${names[part]}.`); }
    return pending();
  }
  phase = 'press';
  return poll();
}
