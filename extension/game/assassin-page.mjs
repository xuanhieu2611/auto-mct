// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Thích Khách through the client's own mission state (game.cisha), its windows, the NPC dialog, and the bag's own use
// action. `read` reports the mission and the character. `start` runs one step, advancing only on polls:
// - accept: at Lục Tiểu Phụng, press his row "[Thích Khách]<mission>(nhận)" and turn the talk's pages, confirmed by
//   the server's task:result, the mission running with a target, and today's turns rising by one.
// - handin: the same with his "(giao)" row, confirmed by task:result and the mission no longer waiting to be handed
//   in, with at most the one Thích Khách Mật Lệnh (item 9709) gone from the bag.
// - claim: press the only button, "Nhận", on the "Thích Khách thành công" window, opening it first from the HUD's
//   reward icon if needed, confirmed by the reward no longer waiting.
// - order: use a Mật Lệnh from the bag, as a double-click does, read the target from the window it opens, and close it
//   with its "Thoát". The map is looked up by name in the client's world map. A window that never opened is reported as
//   `unopened`; opening it changes nothing, so the runner may ask again.
// - reroll: the same window's "5 tpoint tạo mới mục tiêu", pressed once, confirmed by a new target and exactly 5
//   TPoint gone. A prompt that follows is confirmed once only if it is exactly about 5 TPoint and the target.
// - extra: use a Mật Lệnh with no mission running, confirmed by a mission running with a target within 2 minutes, since the
//   server can be slow to send it. A prompt that follows is confirmed once only if it is exactly about using a Thích
//   Khách Mật Lệnh, with no buying, TPoint, or vàng.
// Any other dialog stops a step. Nothing is retried: a press whose result isn't confirmed ends the step as uncertain.
export function assassinPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.assassin-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác Thích Khách.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (!['read', 'start'].includes(command)) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const cisha = game?.cisha;
  const tasks = game?.tasks;
  const dialog = tasks?.dialog;
  const bag = game?.items?.store;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => (root ? [...root.querySelectorAll(selector)].filter(visible) : []);
  if (!client || !scene || !tied() || typeof cisha?.state !== 'function' || typeof dialog !== 'object' || !dialog
    || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof bag?.countOf !== 'function' || typeof bag.slots?.values !== 'function') {
    return report('Chưa đọc được Thích Khách. Hãy vào game rồi thử lại.');
  }

  const TASK = 20001;
  const LETTER = 9709;
  // How long an extra waits for the server to start the mission after the Mật Lệnh is used.
  const EXTRA_MS = 120_000;
  // How long an extra lets the last hand-in and claim settle before using a Mật Lệnh.
  const SETTLE_MS = 3000;
  const GIVER = { id: 1681, name: 'Lục Tiểu Phụng', sceneId: 20002, sceneName: 'Tương Dương' };
  const player = () => scene.main;
  const reach = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID.
  const npcActor = id => {
    const actor = scene.chars?.get?.(0xc0000000 + id);
    return actor?.kind === 2 && actor.cfgId === id ? actor : null;
  };
  const near = (npc) => {
    const actor = npcActor(npc.id);
    return scene.info?.id === npc.sceneId && !!actor && !!player() && reach(player(), actor) <= 4;
  };
  const ref = r => (r?.id > 0 ? { id: r.id, name: r.name || GIVER.name, sceneId: r.sceneId, sceneName: r.sceneName, x: r.x, y: r.y } : null);
  const info = () => tasks?.store?.infos?.get?.(TASK) ?? null;
  const giver = () => ref(info()?.acceptNpc) ?? GIVER;
  const taker = () => ref(info()?.endNpc) ?? giver();
  function state() {
    const st = cisha.state();
    if (!st || !Number.isSafeInteger(st.status)) return null;
    return {
      status: st.status, left: st.left, taken: st.taken, limit: st.limit, reward: st.reward === true, closed: st.closed === true,
      target: Number.isSafeInteger(st.target) ? st.target : 0,
    };
  }
  const letters = () => bag.countOf(LETTER);
  const letterSlot = () => [...bag.slots.values()].find(item => item?.id === LETTER && item.count > 0 && Number.isSafeInteger(item.slot)) ?? null;
  function wallet() {
    const own = game.mall?.store?.wallet;
    return own?.known === true && Number.isSafeInteger(own.gold) && Number.isSafeInteger(own.locked)
      ? { known: true, total: own.gold + own.locked } : { known: false, total: null };
  }
  // The target in sight: the player the mission names, alive.
  const prey = () => {
    const target = state()?.target;
    return target > 0 ? (scene.list ?? []).find(actor => actor?.kind === 1 && actor.id === target && actor.id !== characterId && !actor.dead) ?? null : null;
  };
  const rewardWin = () => shown(document, '.cs-win.cs-reward').find(win => text(win.querySelector('.dl-title-text')) === 'Thích Khách thành công') ?? null;
  const orderWin = () => shown(document, '.cs-win.cs-order')[0] ?? null;
  function facts() {
    const here = player();
    const st = state();
    return {
      sceneId: scene.info?.id ?? null, sceneName: scene.info?.name ?? '', tx: here?.tx, ty: here?.ty, dead: here?.dead === true,
      level: game.attr?.level ?? 0, channel: Number.isSafeInteger(game.channel?.id) && game.channel.id > 0 ? game.channel.id : null,
      known: st !== null, state: st, letters: letters(), wallet: wallet(),
      npc: { accept: giver(), end: taker() }, nearAccept: near(giver()), nearEnd: near(taker()),
      rewardWindow: !!rewardWin(), targetSeen: !!prey(),
    };
  }
  if (command === 'read') {
    if (game.loading || !player()) return report('Bản đồ đang tải…', { retry: true });
    return report('', { facts: facts() });
  }
  if (window[key]) return report('Một thao tác Thích Khách đang chạy.');

  const { op, runsHidden } = settings ?? {};
  if (!['accept', 'handin', 'claim', 'order', 'reroll', 'extra'].includes(op)) {
    return report('Yêu cầu Thích Khách không hợp lệ.');
  }
  const here = player();
  if (!here || game.loading) return report('Hãy chờ bản đồ tải xong.', { retry: true });
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (here.dead) return report('Nhân vật đã chết.');
  if (game.auto?.state?.isStart === true) return report('Hãy tắt Tự Đánh của game trước.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
    return report('Hãy chờ thao tác đang dở xong.', { retry: true });
  }
  // A dialog of the game's own, outside the Thích Khách windows.
  const answers = ['Xác nhận', 'Đồng ý', 'Hủy bỏ'];
  const prompted = () => shown(document, '.vl-alert, .pt-alert, .lt-tip, .lt-submit, .it-prompt, .pb-alert, [aria-modal="true"]').length > 0
    || shown(document, 'button').some(button => answers.includes(text(button)) && !button.closest('.cs-win'));
  if (prompted()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
  const st0 = state();
  if (!st0) return report('Chưa đọc được Thích Khách. Hãy vào game rồi thử lại.');

  // The one prompt a press may bring up and Auto MCT may confirm, if `words` fits it exactly: one box, with only a
  // confirm and a cancel button. Its confirm button, or null.
  const confirms = ['Xác nhận', 'Đồng ý', 'Sử dụng'];
  const cancels = ['Hủy', 'Hủy bỏ'];
  function exactPrompt(fits) {
    const boxes = shown(document, '.vl-alert, .it-prompt');
    if (boxes.length !== 1 || !fits(text(boxes[0]))) return null;
    const buttons = shown(boxes[0], 'button');
    const ok = buttons.filter(button => confirms.includes(text(button)));
    if (buttons.length !== 2 || ok.length !== 1 || ok[0].disabled || !buttons.some(button => cancels.includes(text(button)))) return null;
    return ok[0];
  }
  const rerollWords = words => /\b5 tpoint\b/i.test(words) && /mục tiêu/i.test(words) && !/vàng|nạp|mua/i.test(words);
  const extraWords = words => words.includes('Thích Khách Mật Lệnh') && /sử dụng|dùng/i.test(words) && !/mua|bán|tpoint|vàng|nạp/i.test(words);

  let phase;
  let deadline;
  let message;
  let lease;
  const after = ms => { deadline = Date.now() + ms; };
  const pending = () => ({ active: true, message });
  const results = [];
  const onResult = event => {
    if (event?.taskId === TASK) results.push({ act: event.act, ok: event.ok === true });
  };
  const end = (reason, extra = {}) => {
    bus.off('task:result', onResult);
    clearTimeout(lease);
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
  };

  // Accept and hand in: Lục Tiểu Phụng's row for the mission, then the talk's pages, as the client's own runner turns them.
  const npc = op === 'handin' ? taker() : giver();
  const mark = op === 'handin' ? 'giao' : 'nhận';
  const row = `[Thích Khách]${info()?.name || 'Thích Khách Mật Lệnh'}(${mark})`;
  const ownDialog = () => dialog.isOpen === true && dialog.npcId === npc.id;
  const talkRows = () => shown(dialog.listEl, '.npc-task').filter(node => text(node) === row);
  let before = null;
  let nexts = 0;
  // The client talks to the NPC by itself on arrival, so a second menu can come after the row is picked and put the talk
  // back at the menu. Picking the row and turning pages sends nothing: only the last page does, closing the dialog. Until
  // then the row may be picked again, up to PICKS times in all; after it, never.
  const PICKS = 3;
  let picks = 0;
  let submitted = false;
  const press = node => {
    node.click();
    if (!ownDialog()) submitted = true;
  };
  const pick = node => {
    picks++;
    nexts = 0;
    after(8000);
    press(node);
    return pending();
  };
  function talk() {
    if (phase === 'open') {
      if (prompted()) return end('Game đang mở một hộp thoại khác. Chưa chọn Thích Khách.');
      if (!ownDialog()) return Date.now() >= deadline ? end(`Không mở được hộp thoại của ${npc.name}.`) : pending();
      const rows = talkRows();
      if (rows.length !== 1) {
        if (Date.now() < deadline) return pending();
        dialog.close?.();
        return end(`${npc.name} không cho ${op === 'handin' ? 'trả' : 'nhận'} Thích Khách lúc này.`, { skip: op === 'accept' });
      }
      before = { taken: state()?.taken, letters: letters() };
      phase = 'sent';
      message = `Đã chọn ${row}. Đang chờ game xác nhận…`;
      return pick(rows[0]);
    }
    if (results.some(result => !result.ok)) return end(`Game từ chối ${op === 'handin' ? 'trả' : 'nhận'} Thích Khách.`);
    const answered = results.some(result => result.ok && result.act === (op === 'handin' ? 3 : 1));
    const now = state();
    if (answered && now) {
      if (op === 'accept' && now.status === 1 && now.target > 0 && now.taken === before.taken + 1) {
        return end(`Đã nhận Thích Khách lượt ${now.taken}/${now.limit}.`, { done: true });
      }
      if (op === 'handin' && now.status !== 2) {
        const gone = before.letters - letters();
        if (gone < 0 || gone > 1) return end(`Đã trả Thích Khách nhưng số Thích Khách Mật Lệnh đổi ${-gone}. Hãy kiểm tra trong game.`, { uncertain: true });
        return end('Đã trả Thích Khách.', { done: true });
      }
    }
    if (shown(document, '.lt-submit').length) return end('Game đang hỏi nộp vật phẩm. Hãy tự chọn trong game.', { uncertain: true });
    if (prompted()) return end('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    if (ownDialog() && dialog.next && nexts < 5 && visible(dialog.underEl)) {
      nexts++;
      press(dialog.underEl);
      return pending();
    }
    if (!submitted && ownDialog() && !dialog.next && picks < PICKS) {
      const rows = talkRows();
      if (rows.length === 1) return pick(rows[0]);
    }
    if (Date.now() >= deadline) return end('Đã chọn Thích Khách nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  // Claim: the reward window's only button, once.
  function claim() {
    if (prompted()) return end('Game hiện hộp thoại khác. Chưa nhận thưởng Thích Khách.');
    if (phase === 'ask') {
      if (!rewardWin()) return Date.now() >= deadline ? end('Không mở được bảng thưởng Thích Khách.') : pending();
      phase = 'window';
    }
    if (phase === 'window') {
      const win = rewardWin();
      const buttons = shown(win, 'button').filter(button => !button.classList.contains('dl-close'));
      if (buttons.length !== 1 || text(buttons[0]) !== 'Nhận' || !buttons[0].classList.contains('cs-reward-claim') || buttons[0].disabled) {
        return end('Bảng thưởng Thích Khách khác thường. Hãy tự nhận trong game.');
      }
      phase = 'sent';
      after(8000);
      message = 'Đã bấm Nhận thưởng Thích Khách. Đang chờ game xác nhận…';
      buttons[0].click();
      return pending();
    }
    if (state()?.reward === false) return end('Đã nhận thưởng Thích Khách.', { done: true });
    if (Date.now() >= deadline) return end('Đã bấm Nhận thưởng Thích Khách nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  // The Mật Lệnh's window, opened by using one from the bag: the target's rows, by their labels.
  const exitOrder = win => {
    const exit = shown(win, 'button.cs-order-exit').find(button => text(button) === 'Thoát');
    exit?.click();
  };
  function readOrder(win) {
    const rows = {};
    for (const node of shown(win, '.cs-order-row')) {
      const [label, value] = node.querySelectorAll('span');
      rows[text(label).replace(/:$/, '')] = text(value);
    }
    const name = rows['Tên'];
    if (!name) return null;
    const online = /^(\d+)\s*Khu$/.exec(rows['Đang lên mạng'] ?? '');
    const where = /^(.+?)\s+(\d+):(\d+)$/.exec(rows['Đang ở đâu'] ?? '');
    if (!online || !where) return { name, online: false };
    return { name, online: true, channel: Number(online[1]), map: where[1], x: Number(where[2]), y: Number(where[3]) };
  }
  let graph = null;
  let order = null;
  function useLetter() {
    const slot = letterSlot();
    if (!slot) return 'Không có Thích Khách Mật Lệnh trong túi.';
    try { game.items.actions.useOne(slot.slot); }
    catch { return 'Không dùng được Thích Khách Mật Lệnh.'; }
    return '';
  }
  function openOrder() {
    if (prompted()) return end('Game hiện hộp thoại khác. Đã dừng.');
    if (phase === 'close') {
      if (orderWin()) return Date.now() >= deadline ? end('Không đóng được Thích Khách Mật Lệnh đang mở.') : pending();
      const unusable = useLetter();
      if (unusable) return end(unusable);
      phase = 'open';
      after(5000);
      message = 'Đang mở Thích Khách Mật Lệnh…';
      return pending();
    }
    const win = orderWin();
    if (!win) return Date.now() >= deadline ? end('Không mở được Thích Khách Mật Lệnh.', { unopened: true }) : pending();
    return op === 'order' ? lookUp(win) : reroll(win);
  }
  function lookUp(win) {
    if (!order) {
      order = readOrder(win);
      if (!order) {
        exitOrder(win);
        return end('Không đọc được Thích Khách Mật Lệnh.');
      }
      exitOrder(win);
      if (!order.online) return end('', { done: true, order });
      // The world map's scenes, by name, from the client's own loader.
      const ask = {};
      bus.emit('worldmap:graph', ask);
      if (typeof ask.load !== 'function') return end('Chưa đọc được bản đồ thế giới.');
      ask.load().then(loaded => { graph = loaded ?? false; }, () => { graph = false; });
      after(8000);
      message = `Đang tìm bản đồ ${order.map}…`;
    }
    if (graph === null) return Date.now() >= deadline ? end('Chưa đọc được bản đồ thế giới.') : pending();
    // Several scenes can share a name: Hoa Sơn and Viên Nguyệt each have phó bản copies. Those have no gates in the world
    // map, so only a scene with a gate out, one that can be walked to, is the target's.
    const named = graph && typeof graph.scenes?.values === 'function' ? [...graph.scenes.values()].filter(entry => entry?.name === order.map) : [];
    const gated = entry => graph.edges?.get?.(entry.id)?.length > 0;
    const scenes = named.length > 1 ? named.filter(gated) : named;
    const found = scenes.length === 1 && Number.isSafeInteger(scenes[0].id) ? scenes[0] : null;
    return end('', { done: true, order: { ...order, sceneId: found?.id ?? null, levelLimit: found?.levelLimit ?? 0 } });
  }

  // Reroll: one press of the window's 5 TPoint button, then the new target and the TPoint, read again.
  let paid = null;
  let answered = false;
  function reroll(win) {
    if (!paid) {
      const buttons = shown(win, 'button.cs-order-refresh');
      if (buttons.length !== 1 || text(buttons[0]).toLowerCase() !== '5 tpoint tạo mới mục tiêu' || buttons[0].disabled) {
        exitOrder(win);
        return end('Nút đổi mục tiêu 5 TPoint khác thường. Chưa đổi.');
      }
      const purse = wallet();
      const now = state();
      if (!purse.known || purse.total < 5) {
        exitOrder(win);
        return end(purse.known ? 'Không đủ 5 TPoint để đổi mục tiêu.' : 'Chưa đọc được TPoint. Chưa đổi mục tiêu.');
      }
      if (now?.status !== 1 || !(now.target > 0)) {
        exitOrder(win);
        return end('Không có mục tiêu Thích Khách để đổi.');
      }
      paid = { target: now.target, total: purse.total };
      after(10_000);
      message = 'Đã bấm đổi mục tiêu 5 TPoint. Đang chờ game xác nhận…';
      buttons[0].click();
      return pending();
    }
    return pending();
  }
  function rerolled() {
    const ok = exactPrompt(rerollWords);
    if (ok && !answered) {
      answered = true;
      ok.click();
      return pending();
    }
    if (shown(document, '.vl-alert, .it-prompt').length || prompted()) {
      return end('Game hỏi thêm khi đổi mục tiêu. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    }
    const now = state();
    const purse = wallet();
    const spent = purse.known ? paid.total - purse.total : null;
    const fresh = now?.status === 1 && now.target > 0 && now.target !== paid.target;
    if (fresh && spent === 5) {
      const win = orderWin();
      if (win) exitOrder(win);
      return end('Đã đổi mục tiêu, tốn 5 TPoint.', { done: true });
    }
    if (spent !== null && spent > 5) return end(`Đổi mục tiêu tốn ${spent} TPoint thay vì 5. Đã dừng.`, { uncertain: true });
    if (Date.now() >= deadline) {
      return end(fresh ? `Đã đổi mục tiêu nhưng TPoint giảm ${spent ?? '?'} thay vì 5. Hãy kiểm tra trong game.`
        : 'Đã bấm đổi mục tiêu nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    }
    return pending();
  }

  // Extra: one Mật Lệnh used with no mission running, once the last turn has settled and the item's cooldown is over: the
  // client's useOne doesn't check the cooldown as a double-click does, and a use sent too soon can go unanswered. The server can take well over 8 s to send the new mission's
  // state, so the wait is long, and starts again once the use prompt is confirmed.
  let held = null;
  function extra() {
    if (phase === 'use') {
      if (prompted()) return end('Game hiện hộp thoại khác. Chưa dùng Thích Khách Mật Lệnh.');
      const st = state();
      if (st?.status !== 0 || st.reward) return end('Trạng thái Thích Khách đã thay đổi. Chưa dùng Thích Khách Mật Lệnh.');
      if (Date.now() < deadline || bag.cooldownLeft?.(LETTER) > 0) return pending();
      held = letters();
      const unusable = useLetter();
      if (unusable) return end(unusable);
      phase = 'sent';
      after(EXTRA_MS);
      message = 'Đã dùng 1 Thích Khách Mật Lệnh. Đang chờ game giao mục tiêu…';
      return pending();
    }
    const ok = exactPrompt(extraWords);
    if (ok && !answered) {
      answered = true;
      ok.click();
      after(EXTRA_MS);
      return pending();
    }
    if (shown(document, '.vl-alert, .it-prompt').length || prompted()) {
      return end('Game hỏi thêm khi dùng Thích Khách Mật Lệnh. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    }
    const now = state();
    if (now?.status === 1 && now.target > 0) return end('Đã dùng 1 Thích Khách Mật Lệnh.', { done: true });
    if (Date.now() < deadline) return pending();
    const wait = `${EXTRA_MS / 60_000} phút`;
    if (now?.status === 1) return end(`Game đã nhận Thích Khách nhưng sau ${wait} vẫn chưa giao mục tiêu. Hãy kiểm tra trong game.`, { uncertain: true });
    if (letters() === held) return end(`Đã dùng Thích Khách Mật Lệnh nhưng sau ${wait} game chưa nhận, Mật Lệnh vẫn còn trong túi. Hãy kiểm tra trong game.`, { uncertain: true });
    return end(`Đã dùng Thích Khách Mật Lệnh nhưng sau ${wait} game chưa giao mục tiêu. Hãy kiểm tra trong game.`, { uncertain: true });
  }

  function poll() {
    renew();
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    if (op === 'accept' || op === 'handin') return talk();
    if (op === 'claim') return claim();
    if (op === 'extra') return extra();
    if (op === 'reroll' && paid) return rerolled();
    if (op === 'order' && order) return lookUp(null);
    return openOrder();
  }

  if (op === 'accept' || op === 'handin') {
    if (!near(npc)) return report('Hãy đứng gần NPC trước.');
    if (dialog.isOpen === true && !ownDialog()) return report('Hộp thoại của NPC khác đang mở. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function') return report('Phiên bản game này không cho nói chuyện với NPC.');
    if (op === 'accept' && st0.status !== 0) return report('Đang có nhiệm vụ Thích Khách.');
    if (op === 'handin' && st0.status !== 2) return report('Nhiệm vụ Thích Khách chưa xong.');
    phase = 'open';
    after(5000);
    message = `Đang nói chuyện với ${npc.name}…`;
  } else if (op === 'claim') {
    if (!st0.reward) return report('Không có thưởng Thích Khách để nhận.');
    if (rewardWin()) phase = 'window';
    else {
      const icons = shown(document, '.guide-box[data-guide="cisha"] button.guide-btn');
      if (icons.length !== 1) return report('Không thấy nút nhận thưởng Thích Khách. Hãy tự nhận trong game.');
      icons[0].click();
      phase = 'ask';
      after(5000);
    }
    message = 'Đang mở bảng thưởng Thích Khách…';
  } else if (op === 'order' || op === 'reroll') {
    if (st0.status !== 1) return report('Không có nhiệm vụ Thích Khách đang làm.');
    if (typeof game.items?.actions?.useOne !== 'function') return report('Phiên bản game này không cho dùng vật phẩm.');
    if (!letterSlot()) return report('Không có Thích Khách Mật Lệnh trong túi.');
    // An open window may show an old target, so it closes first and is opened again.
    phase = 'close';
    after(3000);
    message = 'Đang mở Thích Khách Mật Lệnh…';
    const open = orderWin();
    if (open) exitOrder(open);
  } else if (op === 'extra') {
    if (st0.status !== 0 || st0.reward) return report('Chỉ dùng thêm Thích Khách Mật Lệnh khi không có nhiệm vụ Thích Khách.');
    if (typeof game.items?.actions?.useOne !== 'function') return report('Phiên bản game này không cho dùng vật phẩm.');
    if (!letterSlot()) return report('Không có Thích Khách Mật Lệnh trong túi.');
    phase = 'use';
    after(SETTLE_MS);
    message = 'Đang chuẩn bị dùng Thích Khách Mật Lệnh…';
  }
  window[key] = {
    id: runId, poll,
    stop: () => end(phase === 'sent' || paid ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng.'),
  };
  renew();
  bus.on('task:result', onResult);
  if ((op === 'accept' || op === 'handin') && !ownDialog()) {
    try { game.interact(npcActor(npc.id)); }
    catch { return end('Không nói chuyện được với NPC.'); }
  }
  return poll();
}
