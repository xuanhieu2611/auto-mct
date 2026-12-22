// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Nhiệm Vụ Ngày and Nhiệm Vụ Tuần through the client's own task store and windows. `read` reports one mission's
// state from game.tasks.store. `start` runs one step, advancing only on panel polls so closing the panel can't
// leave an action behind:
// - accept, handin, find: pick the mission in the open NPC's dialog, the row the client marks (nhận), (giao), or
//   (đối thoại), as the client's own mission runner does, and confirm it from the server's task:result and the store.
//   A hand-in with `submit` hands in a plain one of that item in the game's Nộp picker, and one with `mount` one
//   mount of that template (horseId) in the game's mount picker, preferring one of `caught`, the instance IDs this
//   round's Bắt caught.
// - buy: buy `count` of item `itemId` from the shop of an NPC standing at the objective's tile (`x`, `y`), opened
//   with its Giao dịch row, at the listed price plus the city's tax, at most `limit` đồng in all, confirmed by the
//   bag and the đồng spent.
// - catch: catch the Bắt objective `index`'s wild mounts named `name` on map `sceneId` with the client's own
//   interact, at most one try every `gap` ms, until the objective's count reaches `need`. Each catch is confirmed by
//   that count rising; `stall` ms without one, a full stable, or a death ends it. It reports the new mounts' IDs.
// - reward: on the game's reward panel, press Tăng phần thưởng and confirm its Thưởng Phạt Lệnh prompt until the
//   level reaches `top` or, with a `prize`, the items offered include it (only with `raise`), checking each press
//   spent exactly one, then close the panel.
// - abandon: open the mission in the game's task window (game.tasks.panel) with the client's own showTask, press its
//   Hủy once, and press Xác nhận once on exactly the client's abandon prompt for this mission, with only Xác nhận and
//   Hủy bỏ. Confirmed by the server's task:result (act 4), the round leaving progress, and the round count going up by
//   exactly one (static, live build 7a6506502d9a). It closes the window if it opened it.
// Nothing is retried: a click whose result isn't confirmed ends the step as uncertain.
// `close`, after a round ran out of time, closes what a step may have left open: the Thưởng Phạt Lệnh prompt and the
// Nộp picker with their Hủy, the abandon prompt with its Hủy bỏ, this mission's reward panel, the shop, and the NPC
// dialog. It confirms nothing.
export function missionPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.mission-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác nhiệm vụ.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (!['read', 'start', 'close'].includes(command)) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const tasks = game?.tasks;
  const store = tasks?.store;
  const cyc = game?.loopTask?.cyc;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  // The client's abandon prompt: its question, the task's name, then for a loop mission the warning.
  const ABANDON_ASK = 'Xác định bỏ nhiệm vụ?';
  const ABANDON_WARN = 'Sau khi hủy bỏ nhiệm vụ tuần hoàn sẽ không nhận được phần thưởng cuối cùng!!!';
  const { taskId } = settings ?? {};
  if (!Number.isSafeInteger(taskId) || taskId <= 0) return report('Yêu cầu nhiệm vụ không hợp lệ.');
  if (!client || !scene || !tied() || typeof store?.infos?.get !== 'function' || typeof store.tasks?.get !== 'function'
    || typeof store.loops?.get !== 'function' || typeof tasks.dialog !== 'object' || !tasks.dialog
    || typeof bus?.on !== 'function' || typeof bus.off !== 'function') {
    return report('Chưa đọc được nhiệm vụ. Hãy vào game rồi thử lại.');
  }
  const itemCount = id => {
    const count = game.items?.store?.countOf?.(id);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  };
  const npc = n => n && { id: n.id, name: n.name, sceneId: n.sceneId, sceneName: n.sceneName, x: n.x, y: n.y };
  // The items the reward panel shows: the task's rewards for every sect (party 0) or the character's.
  const offered = () => {
    const rewards = store.infos.get(taskId)?.rewards;
    return Array.isArray(rewards) ? rewards.filter(reward => reward && (reward.party === 0 || reward.party === store.party)) : [];
  };
  function mission() {
    const info = store.infos.get(taskId);
    const task = store.tasks.get(taskId);
    const loop = store.loops.get(taskId);
    if (!info || !loop) return null;
    return {
      taskId, type: info.type, name: info.name, minLevel: info.level, maxLevel: info.upLevel,
      state: task ? task.state : null, counts: [...(task?.counts ?? [])],
      objectives: (info.objectives ?? []).map(({ kind, id, need, name, sceneId, sceneName, x, y }) => ({ kind, id, need, name, sceneId, sceneName, x, y })),
      acceptNpc: npc(info.acceptNpc), endNpc: npc(info.endNpc),
      round: loop.loop, max: loop.max, bonus: loop.bonus, active: loop.active === true, canAbandon: info.canAbandon === true,
      pickItem: loop.pickItem, pickMount: loop.pickMount,
      offered: offered().map(({ id, name, count }) => ({ id, name, count })),
    };
  }
  const panelTask = () => (cyc?.isOpen === true ? cyc.taskId : 0);
  // The mounts the character keeps, as game.mounts lists them, or null.
  const mounts = game.mounts;
  const stableList = () => {
    const list = typeof mounts?.list === 'function' ? mounts.list() : null;
    return Array.isArray(list) ? list : null;
  };
  const stable = () => {
    const list = stableList();
    const max = typeof mounts?.maxSlot === 'function' ? mounts.maxSlot() : null;
    return list && Number.isSafeInteger(max) ? { count: list.length, max } : null;
  };
  function facts() {
    return {
      sceneId: scene.info?.id ?? null, sceneName: scene.info?.name ?? '', tx: scene.main?.tx, ty: scene.main?.ty, level: game.attr?.level ?? 0,
      dead: scene.main?.dead === true, panel: panelTask(), items: Number.isSafeInteger(settings.itemId) ? itemCount(settings.itemId) : null,
      stable: stable(), mission: mission(),
    };
  }
  if (command === 'read') {
    if (game.loading || !scene.main) return report('Bản đồ đang tải…', { retry: true });
    return report('', { facts: facts() });
  }
  if (window[key]) return report('Một thao tác nhiệm vụ đang chạy.');
  if (command === 'close') {
    // The prompt and the picker sit above the panel, so they go first. Their Hủy and the client's close functions
    // only hide the windows; none of them sends anything.
    const closed = [];
    for (const [selector, button, label, word] of [
      ['.lt-tip', '.lt-tip-cancel', 'hộp tăng phần thưởng', 'Hủy'], ['.lt-submit', '.lt-submit-cancel', 'hộp nộp', 'Hủy'],
      ['.tp-alert', '.tp-alert-cancel', 'hộp hủy nhiệm vụ', 'Hủy bỏ'],
    ]) {
      for (const box of shown(document, selector)) {
        const cancel = box.querySelector(button);
        if (!visible(cancel) || text(cancel) !== word) continue;
        if (selector === '.tp-alert' && text(box.querySelector('.tp-alert-line')) !== ABANDON_ASK) continue;
        cancel.click();
        closed.push(label);
      }
    }
    if (cyc?.isOpen === true && cyc.taskId === taskId && typeof cyc.close === 'function') {
      cyc.close();
      closed.push('bảng nhiệm vụ');
    }
    const shop = game.items?.store;
    if (shop?.shop && typeof shop.closeShop === 'function') {
      shop.closeShop();
      closed.push('cửa hàng');
    }
    if (tasks.dialog.isOpen === true && typeof tasks.dialog.close === 'function') {
      tasks.dialog.close();
      closed.push('hộp thoại NPC');
    }
    return report(closed.length ? `Đã đóng ${closed.join(', ')}.` : '', { closed });
  }

  const {
    op, name, npcId, index, raise, top, itemId, prize = null, submit = 0, mount = 0, caught = [], count, x, y, limit, need, sceneId, gap, stall,
    runsHidden,
  } = settings;
  const talking = ['accept', 'handin', 'find'].includes(op);
  const buying = op === 'buy';
  const catching = op === 'catch';
  const abandoning = op === 'abandon';
  if (!(talking || buying || catching || abandoning || op === 'reward')
    || (abandoning && (typeof name !== 'string' || !name))
    || (talking && (typeof name !== 'string' || !name || !Number.isSafeInteger(npcId) || npcId <= 0 || !Number.isSafeInteger(submit) || submit < 0
      || !Number.isSafeInteger(mount) || mount < 0 || (submit > 0 && mount > 0) || !Array.isArray(caught) || !caught.every(Number.isSafeInteger)))
    || (catching && (typeof name !== 'string' || !name || !Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(need) || need < 1
      || !Number.isSafeInteger(sceneId) || sceneId <= 0 || !Number.isSafeInteger(gap) || gap <= 0 || !Number.isSafeInteger(stall) || stall <= 0))
    || (buying && (typeof name !== 'string' || !name || !Number.isSafeInteger(itemId) || itemId <= 0 || !Number.isSafeInteger(count)
      || count < 1 || count > 99 || !Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)
      || !Number.isSafeInteger(limit) || limit <= 0))
    || (op === 'find' && !Number.isSafeInteger(index))
    || (op === 'reward' && (typeof raise !== 'boolean' || !Number.isSafeInteger(top) || !Number.isSafeInteger(itemId)
      || (prize !== null && !(Number.isSafeInteger(prize?.id) && prize.id > 0 && typeof prize.name === 'string' && prize.name))))) {
    return report('Yêu cầu nhiệm vụ không hợp lệ.');
  }
  const player = scene.main;
  const ready = () => tied() && !game.loading && scene === client.scene && scene.main === player
    && game.canAct === true && !player?.dead && !player?.moving && !game.route && !game.keyWalking
    && game.travelActive?.() !== true && game.auto?.state?.isStart !== true
    && !window[Symbol.for('auto-mct.combat-run')]?.status?.().active
    && !window[Symbol.for('auto-mct.travel-run')]?.status?.().active
    && (runsHidden === true || document.visibilityState === 'visible');
  // Right after a walk or a cast, the character can still be settling, so the runner may try again shortly.
  if (!player || !ready()) return report('Hãy đứng yên, tắt Tự Đánh của game và để tab game hiện trên màn hình.', { retry: true });
  const before = mission();
  if (!before) return report('Chưa đọc được nhiệm vụ. Hãy vào game rồi thử lại.');
  const dialog = tasks.dialog;
  const modal = () => shown(document, '.lt-tip, .lt-submit, .it-prompt, .pb-alert, .tp-alert').length > 0;

  let phase;
  let deadline;
  let message;
  let lease;
  let nexts = 0;
  let raised = 0;
  let pressed = null;
  let handed = null;
  let seller = null;
  let tried = 0;
  let bought = null;
  let picking = null;
  let rode = null;
  let quarry = null;
  let triedAt = 0;
  let tries = 0;
  let counted = 0;
  let countedAt = 0;
  const kept = new Set((stableList() ?? []).map(held => held.id));
  // Abandon: the game's task window, and whether this step opened it.
  const board = tasks.panel;
  let boardOpened = false;
  const results = [];
  const onResult = event => {
    if (event?.taskId === taskId) results.push({ act: event.act, ok: event.ok === true, npcId: event.npcId });
  };
  const end = (reason, extra = {}) => {
    if (abandoning) {
      // A prompt still waiting for its answer is cancelled, never confirmed.
      if (phase === 'ask') cancelAsk();
      if (boardOpened && board.isOpen === true) board.close();
    }
    bus.off('task:result', onResult);
    clearTimeout(lease);
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
  };
  const pending = () => ({ active: true, message });
  const after = ms => { deadline = Date.now() + ms; };

  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID.
  const actor = talking ? scene.chars?.get?.(0xc0000000 + npcId) : null;
  const near = () => actor?.kind === 2 && actor.cfgId === npcId && scene.chars.get(0xc0000000 + npcId) === actor
    && Math.max(Math.abs(player.tx - actor.tx), Math.abs(player.ty - actor.ty)) <= 4;
  const mark = { accept: 'nhận', handin: 'giao', find: 'đối thoại' }[op];
  const verb = { accept: 'Nhận', handin: 'Trả', find: 'Báo' }[op];
  const ownDialog = () => dialog.isOpen === true && dialog.npcId === npcId;

  function talk() {
    if (phase === 'open') {
      if (!ready() && !player.moving) return end('Game đã thay đổi. Chưa chọn nhiệm vụ.');
      if (modal()) return end('Game đang mở một hộp thoại khác. Chưa chọn nhiệm vụ.');
      if (!ownDialog()) {
        if (Date.now() >= deadline) return end(`Không mở được hộp thoại của ${actor.name?.trim() || 'NPC'}.`);
        return pending();
      }
      // The client lists each task the NPC has as `[group]name(n/max)(state)`.
      const rows = shown(dialog.listEl, '.npc-task').filter(row => text(row).includes(`]${name}(`));
      const wanted = rows.filter(row => text(row).endsWith(`(${mark})`));
      if (wanted.length > 1) return end(`Hộp thoại có nhiều dòng ${name}. Chưa chọn.`);
      if (!wanted.length) {
        if (rows.length) return end(`${actor.name?.trim() || 'NPC'} không cho ${verb.toLowerCase()} ${name} lúc này (${text(rows[0])}).`);
        if (Date.now() >= deadline) return end(`Hộp thoại không có ${name}.`);
        return pending();
      }
      phase = 'sent';
      after(8000);
      message = `Đã chọn ${name} (${mark}). Đang chờ game xác nhận…`;
      wanted[0].click();
      return pending();
    }
    // Sent: the server answers with task:result, and the store shows the change.
    const refused = results.find(result => !result.ok);
    if (refused) return end(`Game từ chối ${verb.toLowerCase()} ${name}.`);
    const answered = results.some(result => result.ok && result.npcId === npcId
      && (op === 'accept' ? result.act === 1 : op === 'handin' ? result.act === 3 : true));
    const now = mission();
    const changed = now && (op === 'accept' ? now.state === 1
      : op === 'handin' ? now.round === before.round + 1
        : now.state === 2 || (now.counts[index] ?? 0) > (before.counts[index] ?? 0));
    const given = !handed || (itemCount(submit) ?? handed.have) < handed.have;
    if (answered && changed && given) {
      return end(op === 'handin' ? `Đã trả ${name} lần ${now.round}/${now.max}.${rode ? ` Đã nộp ${rode.name}.` : ''}` : `Đã ${verb.toLowerCase()} ${name}.`, { done: true });
    }
    const pickers = shown(document, '.lt-submit');
    if (pickers.length) {
      if (op === 'handin' && mount && !rode) return handMount(pickers);
      if (op === 'handin' && submit && !handed) return hand(pickers);
      // A mount picker back after its Nộp is closed, never pressed again.
      if (rode) cancelAll(pickers);
      return end('Game đang hỏi nộp vật phẩm hoặc thú cưỡi. Hãy tự chọn trong game.', { uncertain: true });
    }
    // A talk can take a few pages, which the client's own runner turns with the dialog's next button.
    if (ownDialog() && dialog.next && nexts < 5 && visible(dialog.underEl)) {
      nexts++;
      dialog.underEl.click();
      return pending();
    }
    if (Date.now() >= deadline) return end(`Đã chọn ${name} nhưng chưa xác nhận được. Hãy kiểm tra trong game.`, { uncertain: true });
    return pending();
  }

  const cancelAll = boxes => {
    for (const box of boxes) {
      const cancel = box.querySelector('.lt-submit-cancel');
      if (visible(cancel) && text(cancel) === 'Hủy') cancel.click();
    }
  };
  // The mount picker lists the stable's mounts of the loop's template (horseId), each row's data-mount its instance
  // ID, the first selected. Only one that isn't ridden or fighting and can be released is handed in, preferring one
  // this round caught, and only when that leaves exactly one.
  const level = held => `${held.grade}cấp`;
  function rideOf(row, list) {
    if (row.dataset?.mount !== undefined) return list.find(held => held.id === Number(row.dataset.mount)) ?? null;
    // A row without its ID is matched by its exact name and level, and only when that names one mount.
    const named = list.filter(held => held.name?.trim() === text(row.querySelector('.lt-ride-name'))
      && level(held) === text(row.querySelector('.lt-ride-level')));
    return named.length === 1 ? named[0] : undefined;
  }
  function handMount(pickers) {
    const box = pickers[0];
    const ok = box.querySelector('.lt-submit-ok');
    const cancel = box.querySelector('.lt-submit-cancel');
    const buttons = shown(box, '.lt-btn2').map(text).sort();
    const exact = pickers.length === 1 && box.classList.contains('lt-submit-ride') && text(box.querySelector('.lt-submit-title')) === 'Trả nhiệm vụ thú'
      && visible(ok) && text(ok) === 'Nộp' && visible(cancel) && text(cancel) === 'Hủy' && JSON.stringify(buttons) === JSON.stringify(['Hủy', 'Nộp', 'Xem tin']);
    const quit = reason => {
      if (visible(cancel)) cancel.click();
      return end(reason);
    };
    if (!exact) return quit('Hộp nộp thú cưỡi khác thường nên đã bấm Hủy.');
    const rows = shown(box, '.lt-ride-row');
    if (picking) {
      // The client marks the chosen row is-select; Nộp goes only with that one row marked.
      const marked = rows.filter(row => row.classList.contains('is-select'));
      if (marked.length !== 1 || marked[0] !== picking.row || ok.disabled) {
        return Date.now() >= deadline ? quit(`Không chọn được ${picking.held.name} để nộp.`) : pending();
      }
      rode = picking.held;
      after(8000);
      message = `Đã nộp ${rode.name}. Đang chờ game xác nhận…`;
      ok.click();
      return pending();
    }
    const list = stableList();
    const ride = typeof mounts?.rideId === 'function' ? mounts.rideId() : null;
    const fight = typeof game.mountFight?.id === 'function' ? game.mountFight.id() : null;
    if (!list || !Number.isSafeInteger(ride) || !Number.isSafeInteger(fight)) return quit('Không đọc được chuồng thú cưỡi nên đã bấm Hủy.');
    const matched = rows.map(row => ({ row, held: rideOf(row, list) }));
    if (matched.some(({ held }) => held === undefined)) return quit('Hộp nộp có thú cưỡi không phân biệt được nên đã bấm Hủy.');
    const fits = matched.filter(({ held }) => held && held.horseId === mount && held.id !== ride && held.id !== fight && held.canRelease !== false);
    const fresh = fits.filter(({ held }) => caught.includes(held.id));
    const choices = fresh.length ? fresh : fits;
    if (choices.length !== 1) {
      return quit(choices.length ? `Có ${choices.length} thú cưỡi có thể nộp, không biết chọn con nào. Hãy tự trả ${name} trong game.`
        : `Không có thú cưỡi hợp lệ để nộp. Hãy tự trả ${name} trong game.`);
    }
    picking = choices[0];
    after(3000);
    message = `Đang chọn ${picking.held.name} để nộp…`;
    if (!picking.row.classList.contains('is-select')) picking.row.click();
    return pending();
  }

  // Bắt: wild mounts are monsters (kind 3) whose cfgId the client lists in game.mounts.wild, and game.interact
  // walks within 3 tiles of one and asks the server to catch it, which casts "Đang bắt..." (.mount-cast).
  const newMounts = () => (stableList() ?? []).filter(held => !kept.has(held.id)).map(held => held.id);
  const countNow = () => Math.max(0, mission()?.counts[index] ?? 0);
  function capture() {
    if (client.scene !== scene || scene.main !== player || scene.info?.id !== sceneId) return end('Bản đồ đã đổi. Đã dừng bắt.', { caught: newMounts() });
    if (player.dead) return end('Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.', { caught: newMounts() });
    const now = mission();
    if (!now) return end('Không đọc được nhiệm vụ.', { caught: newMounts() });
    const have = countNow();
    if (now.state !== 1 || have >= need) return end(`Đã bắt đủ ${name} (${Math.min(have, need)}/${need}).`, { done: true, caught: newMounts() });
    if (have > counted) {
      counted = have;
      countedAt = Date.now();
    }
    const held = stable();
    if (!held) return end('Không đọc được chuồng thú cưỡi.', { caught: newMounts() });
    if (held.max > 0 && held.count >= held.max) {
      return end(`Chuồng ngựa đã đầy (${held.count}/${held.max}). Hãy thả bớt thú cưỡi rồi bắt đầu lại.`, { caught: newMounts() });
    }
    if (Date.now() - countedAt >= stall) {
      return end(`Không bắt thêm được ${name} trong ${Math.round(stall / 60_000)} phút.`, { caught: newMounts() });
    }
    if (modal()) return end('Game đang mở một hộp thoại khác. Đã dừng bắt.', { caught: newMounts() });
    message = `Đang bắt ${name} (${have}/${need})…`;
    if (player.moving || shown(document, '.mount-cast').length || Date.now() - triedAt < gap) return pending();
    const wild = [...(scene.chars?.values?.() ?? [])]
      .filter(actor => actor?.kind === 3 && !actor.dead && mounts.wild(actor.cfgId) && actor.name?.replace(/\s+/g, ' ').trim() === name);
    const target = wild.find(actor => actor.id === quarry)
      ?? wild.sort((a, b) => apart(a, player.tx, player.ty) - apart(b, player.tx, player.ty))[0];
    if (!target) {
      message = `Chưa thấy ${name} quanh đây. Đang chờ…`;
      return pending();
    }
    quarry = target.id;
    triedAt = Date.now();
    tries++;
    try { game.interact(target); }
    catch { return end(`Không bắt được ${name}.`, { caught: newMounts() }); }
    return pending();
  }

  // The Nộp picker lists the bag's slots holding the item, the first selected. Only a plain one, as a shop sells it,
  // is handed in, so an upgraded or socketed copy is never given away.
  const bag = game.items?.store;
  const plain = slot => {
    const item = bag?.slots?.get?.(slot);
    return item?.id === submit && (item.quality ?? 0) <= 1 && !item.stars?.length && !item.opts?.length && !item.gems?.length
      && !item.ascend && !item.innate;
  };
  function hand(pickers) {
    const box = pickers[0];
    const ok = box.querySelector('.lt-submit-ok');
    const cancel = box.querySelector('.lt-submit-cancel');
    const exact = pickers.length === 1 && box.classList.contains('lt-submit-item') && text(box.querySelector('.lt-submit-title')) === 'Trả nhiệm vụ'
      && visible(ok) && text(ok) === 'Nộp' && visible(cancel) && text(cancel) === 'Hủy';
    const face = exact ? shown(box, '.lt-submit-face').find(node => plain(Number(node.dataset.slot))) : null;
    const item = bag?.def?.(submit)?.name?.trim() || 'vật phẩm';
    if (!exact || !face) {
      if (visible(cancel)) cancel.click();
      return end(exact ? `Không có ${item} thường để nộp. Hãy tự trả ${name} trong game.` : 'Hộp nộp vật phẩm khác thường nên đã bấm Hủy.');
    }
    if (!face.classList.contains('is-select')) face.click();
    if (!face.classList.contains('is-select') || ok.disabled) {
      cancel.click();
      return end(`Không chọn được ${item} để nộp.`);
    }
    handed = { have: itemCount(submit) ?? 0 };
    after(8000);
    message = `Đã nộp ${item}. Đang chờ game xác nhận…`;
    ok.click();
    return pending();
  }

  // Thu thập: the seller is an NPC standing at the objective's tile whose Giao dịch row opens a shop listing the item.
  // Shops in Tương Dương add the city's tax, as the client's own buy prompt does.
  const TAX_CITY = 20002;
  // How long a purchase the bag confirmed may wait for the server to count it toward the objective.
  const COUNT_WAIT_MS = 10_000;
  const apart = (actor, tx, ty) => Math.max(Math.abs(actor.tx - tx), Math.abs(actor.ty - ty));
  const sellers = buying ? [...(scene.chars?.values?.() ?? [])]
    .filter(actor => actor?.kind === 2 && apart(actor, x, y) <= 6 && apart(actor, player.tx, player.ty) <= 4)
    .sort((a, b) => apart(a, x, y) - apart(b, x, y)) : [];
  const sellerName = () => seller?.name?.trim() || 'NPC';
  function buy() {
    if (phase === 'talk') {
      seller = sellers[tried++] ?? null;
      if (!seller) return end(`Không thấy ai bán ${name} ở đây. Hãy tự mua.`);
      phase = 'menu';
      after(5000);
      message = `Đang hỏi ${sellerName()}…`;
      try { game.interact(seller); }
      catch { return end('Không nói chuyện được với NPC.'); }
      return pending();
    }
    if (phase === 'menu') {
      if (modal()) return end('Game đang mở một hộp thoại khác. Chưa mua.');
      if (dialog.isOpen !== true || dialog.npcId !== seller.cfgId) {
        return Date.now() >= deadline ? end(`Không mở được hộp thoại của ${sellerName()}.`) : pending();
      }
      const trade = shown(dialog.listEl, '.npc-func').filter(row => text(row).replace(/^☞\s*/, '') === 'Giao dịch');
      if (trade.length !== 1) {
        dialog.close?.();
        phase = 'talk';
        return pending();
      }
      phase = 'shop';
      after(5000);
      trade[0].click();
      return pending();
    }
    if (phase === 'shop') {
      const shop = bag.shop;
      if (shop?.npcId !== seller.cfgId) return Date.now() >= deadline ? end(`Không mở được cửa hàng của ${sellerName()}.`) : pending();
      const entry = shop.items?.find?.(listed => listed.id === itemId);
      if (!entry) {
        bag.closeShop();
        phase = 'talk';
        return pending();
      }
      const rate = game.siege?.taxRate?.();
      if (!Number.isSafeInteger(entry.price) || entry.price <= 0 || !(Number.isFinite(rate) && rate >= 0)) {
        bag.closeShop();
        return end(`Không đọc được giá ${name}. Hãy tự mua.`);
      }
      const base = entry.price * count;
      const total = base + (scene.info?.id === TAX_CITY ? Math.floor((base * Math.round(rate * 10000)) / 10000) : 0);
      const copper = bag.copper;
      const slots = Math.ceil(count / Math.max(1, bag.def?.(itemId)?.stack ?? 1));
      const why = total > limit ? `${count} ${name} giá ${total} đồng, hơn mức ${limit} đồng. Hãy tự mua.`
        : !(Number.isSafeInteger(copper) && copper >= total) ? `Không đủ ${total} đồng để mua ${count} ${name}.`
          : !(bag.freeSlots?.() >= slots) ? `Hành trang không còn chỗ cho ${name}.` : '';
      if (why) {
        bag.closeShop();
        return end(why);
      }
      bought = { have: itemCount(itemId) ?? 0, copper, total };
      phase = 'buying';
      after(5000);
      message = `Đang mua ${count} ${name}, ${total} đồng…`;
      bag.buy(itemId, count);
      return pending();
    }
    // Counting: the server counts the objective in its own task update, which can come after the bag's. Until it
    // does, the mission reads as before the purchase, so the step waits for it rather than leave the run to buy again.
    if (phase === 'counting') {
      const now = mission();
      if (now && (now.state !== 1 || (now.counts[index] ?? 0) > (before.counts[index] ?? 0))) {
        return end(`Đã mua ${count} ${name} của ${sellerName()}, ${bought.spent} đồng.`, { done: true, spent: bought.spent });
      }
      if (Date.now() >= deadline) {
        return end(`Đã mua ${count} ${name}, ${bought.spent} đồng, nhưng nhiệm vụ chưa tính. Hãy kiểm tra trong game.`, { uncertain: true });
      }
      return pending();
    }
    // Buying: the bag gains the items and exactly the total goes.
    const have = itemCount(itemId) ?? 0;
    if (have >= bought.have + count) {
      const spent = bought.copper - bag.copper;
      bag.closeShop();
      if (spent !== bought.total) return end(`Đã mua ${count} ${name} nhưng tốn ${spent} đồng thay vì ${bought.total}. Đã dừng.`, { uncertain: true });
      bought.spent = spent;
      phase = 'counting';
      after(COUNT_WAIT_MS);
      message = `Đã mua ${count} ${name}. Đang chờ nhiệm vụ tính…`;
      return buy();
    }
    if (Date.now() >= deadline) return end(`Chưa xác nhận được lần mua ${name}. Hãy kiểm tra trong game.`, { uncertain: true });
    return pending();
  }

  // The panel's prompt for Tăng phần thưởng, exactly as the client builds it.
  const tipText = 'Muốn nhiệm vụ dễ mà phần thưởng tốt? Chỉ cần trong túi có Thưởng Phạt Lệnh thì có thể giảm độ khó và tăng phần thưởng.';
  const box = () => {
    const found = shown(document, '.lt-cyc');
    return found.length === 1 && cyc?.isOpen === true && cyc.taskId === taskId ? found[0] : null;
  };
  const bonus = () => store.loops.get(taskId)?.bonus;
  const won = () => prize !== null && offered().some(reward => reward.id === prize.id);
  const offer = () => JSON.stringify(offered().map(reward => [reward.id, reward.count]));
  function reward() {
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    if (phase === 'closing') {
      if (cyc.isOpen !== true) {
        const level = bonus();
        const got = won();
        const outcome = raised ? `Đã tăng mức thưởng lên ${level} bằng ${raised} Thưởng Phạt Lệnh.` : `Nhận ở mức thưởng ${level}.`;
        const sought = prize === null || !raise ? '' : got ? ` Phần thưởng có ${prize.name}.` : ` Phần thưởng chưa có ${prize.name}.`;
        return end(outcome + sought, { done: true, raised, bonus: level, prize: got });
      }
      if (Date.now() >= deadline) return end('Không đóng được bảng nhiệm vụ.');
      return pending();
    }
    const panel = box();
    if (!panel) return end(raised ? `Bảng nhiệm vụ đã đóng sau ${raised} lần tăng.` : 'Bảng nhiệm vụ đã đóng.', { raised, bonus: bonus() });
    if (phase === 'check') {
      const level = bonus();
      const count = itemCount(itemId);
      const richer = panel.querySelector('.lt-c-richer');
      if (raise && level < top && count > 0 && !won() && visible(richer) && !richer.disabled) {
        phase = 'tip';
        after(3000);
        message = prize ? `Đang tăng mức thưởng (${level}/${top}) để có ${prize.name}…` : `Đang tăng mức thưởng (${level}/${top})…`;
        pressed = { level, count, offer: offer() };
        richer.click();
        return pending();
      }
      const ok = panel.querySelector('.lt-c-ok');
      if (!visible(ok) || text(ok) !== 'Nhận nhiệm vụ') return end('Không thấy nút Nhận nhiệm vụ trên bảng.');
      if (raise && level < top && count === 0 && !won()) message = 'Hết Thưởng Phạt Lệnh. Nhận ở mức hiện tại.';
      phase = 'closing';
      after(3000);
      ok.click();
      return pending();
    }
    if (phase === 'tip') {
      const tips = shown(document, '.lt-tip');
      if (!tips.length) return Date.now() >= deadline ? end('Không thấy hỏi xác nhận Thưởng Phạt Lệnh.') : pending();
      const tip = tips[0];
      const ok = tip.querySelector('.lt-tip-ok');
      const cancel = tip.querySelector('.lt-tip-cancel');
      const exact = tips.length === 1 && text(tip.querySelector('.lt-tip-text')) === tipText && !text(tip.querySelector('.lt-tip-warn'))
        && !tip.querySelector('.lt-tip-shop') && visible(ok) && text(ok) === 'Đồng ý' && visible(cancel) && text(cancel) === 'Hủy'
        && tip.querySelectorAll('.lt-btn2').length === 2;
      if (!exact) {
        if (visible(cancel)) cancel.click();
        return end('Hộp thoại tăng phần thưởng khác thường nên đã bấm Hủy.');
      }
      phase = 'raising';
      after(5000);
      ok.click();
      return pending();
    }
    // Settling: the server sends the press's new items apart from its new level, so with a prize in mind, wait for
    // the items to change before deciding on another press.
    if (phase === 'settle') {
      if (offer() !== pressed.offer || Date.now() >= deadline) phase = 'check';
      return pending();
    }
    // Raising: the level goes up, by one or more, and exactly one Thưởng Phạt Lệnh goes.
    const level = bonus();
    const count = itemCount(itemId);
    if (count !== null && count < pressed.count - 1) return end('Lần tăng tốn hơn 1 Thưởng Phạt Lệnh. Đã dừng.', { uncertain: true });
    if (level > pressed.level && count === pressed.count - 1) {
      raised++;
      phase = prize ? 'settle' : 'check';
      after(1500);
      message = `Mức thưởng ${level}/${top}.`;
      return pending();
    }
    if (Date.now() >= deadline) return end('Chưa xác nhận được lần tăng phần thưởng. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  // Abandon: the task window lists accepted tasks on its Đã nhận tab, and showTask opens it there with this task
  // selected. Its Hủy asks first; Xác nhận sends TaskAbandon (305) and the server answers with task:result act 4.
  const asks = () => shown(document, '.tp-alert');
  function cancelAsk() {
    for (const box of asks()) {
      const cancel = box.querySelector('.tp-alert-cancel');
      if (text(box.querySelector('.tp-alert-line')) === ABANDON_ASK && visible(cancel) && text(cancel) === 'Hủy bỏ') cancel.click();
    }
  }
  const turn = `${name} lần ${before.round + 1}/${before.max}`;
  function abandon() {
    if (phase === 'open') {
      const rows = board.box ? shown(board.box, '.tp-task.is-select') : [];
      const cancel = board.cancelBtn;
      const opened = board.isOpen === true && board.tab === 'accepted' && rows.length === 1 && rows[0].dataset?.task === String(taskId)
        && visible(cancel) && text(cancel) === 'Hủy' && !cancel.disabled;
      if (asks().length) return end('Game đang mở một hộp hỏi khác. Chưa hủy nhiệm vụ.');
      if (!opened) return Date.now() >= deadline ? end(`Không mở được ${name} trong bảng nhiệm vụ.`) : pending();
      phase = 'ask';
      after(3000);
      cancel.click();
      return pending();
    }
    if (phase === 'ask') {
      const found = asks();
      if (!found.length) return Date.now() >= deadline ? end('Không thấy game hỏi xác nhận hủy nhiệm vụ.') : pending();
      const box = found[0];
      const ok = box.querySelector('.tp-alert-ok');
      const cancel = box.querySelector('.tp-alert-cancel');
      const lines = shown(box, '.tp-alert-line').map(text);
      const buttons = shown(box, '.tp-alert-btn').map(text).sort();
      const exact = found.length === 1 && shown(document, '.vl-alert').length === 1
        && JSON.stringify(lines) === JSON.stringify([ABANDON_ASK, before.name, ABANDON_WARN])
        && visible(ok) && text(ok) === 'Xác nhận' && visible(cancel) && text(cancel) === 'Hủy bỏ'
        && JSON.stringify(buttons) === JSON.stringify(['Hủy bỏ', 'Xác nhận']);
      if (!exact) {
        if (visible(cancel) && text(cancel) === 'Hủy bỏ') cancel.click();
        phase = 'cancelled';
        return end('Hộp hỏi hủy nhiệm vụ khác thường nên đã bấm Hủy bỏ.');
      }
      phase = 'sent';
      after(8000);
      message = `Đã bấm hủy ${turn}. Đang chờ game xác nhận…`;
      ok.click();
      return pending();
    }
    // Sent: the server answers, the round leaves progress, and the round count goes up by exactly one.
    if (results.some(result => result.act === 4 && !result.ok)) return end(`Game từ chối hủy ${name}.`);
    const answered = results.some(result => result.act === 4 && result.ok);
    const now = mission();
    const left = !!now && now.state !== 1 && now.state !== 2;
    if (answered && left && now.round === before.round + 1) return end(`Đã hủy ${turn}.`, { done: true });
    if (now && now.round > before.round + 1) return end(`Sau khi hủy, số lần nhảy từ ${before.round} lên ${now.round}. Đã dừng.`, { uncertain: true });
    if (Date.now() < deadline) return pending();
    return end(answered && left ? `Game đã hủy ${turn} nhưng không tính lần này. Đã dừng để không hủy thêm.`
      : `Đã bấm hủy ${turn} nhưng chưa xác nhận được. Hãy kiểm tra trong game.`, { uncertain: true });
  }

  function poll() {
    renew();
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    return talking ? talk() : buying ? buy() : catching ? capture() : abandoning ? abandon() : reward();
  }

  if (talking) {
    if (!near()) return report(`Hãy đứng gần ${actor?.name?.trim() || 'NPC'} trước.`);
    if (modal()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (dialog.isOpen === true && !ownDialog()) return report('Hộp thoại của NPC khác đang mở. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function') return report('Phiên bản game này không cho nói chuyện với NPC.');
    phase = 'open';
    after(5000);
    message = `Đang nói chuyện với ${actor.name?.trim() || 'NPC'}…`;
  } else if (buying) {
    if (modal()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (dialog.isOpen === true) return report('Hộp thoại NPC đang mở. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function' || typeof bag?.buy !== 'function' || typeof bag.closeShop !== 'function') {
      return report('Phiên bản game này không cho mua ở NPC.');
    }
    if (bag.shop) return report('Cửa hàng đang mở. Hãy đóng nó trước.');
    if (!sellers.length) return report(`Không thấy ai bán ${name} ở đây. Hãy tự mua.`);
    phase = 'talk';
    message = `Đang tìm người bán ${name}…`;
  } else if (catching) {
    if (scene.info?.id !== sceneId) return report(`Hãy tới chỗ bắt ${name} trước.`);
    if (modal()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function' || typeof mounts?.wild !== 'function' || !stable()) {
      return report('Phiên bản game này không cho bắt thú cưỡi.');
    }
    counted = countNow();
    countedAt = Date.now();
    phase = 'catching';
    message = `Đang tìm ${name}…`;
  } else if (abandoning) {
    if (before.state !== 1) return report(`${name} không ở trạng thái đang làm nên chưa hủy.`);
    if (!before.canAbandon) return report(`Game không cho hủy ${name}.`);
    if (modal()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (cyc?.isOpen === true) return report('Bảng phần thưởng nhiệm vụ đang mở. Hãy đóng nó trước.');
    if (typeof board?.showTask !== 'function' || typeof board.close !== 'function' || !board.box || !board.cancelBtn) {
      return report('Phiên bản game này không cho hủy nhiệm vụ.');
    }
    boardOpened = board.isOpen !== true;
    phase = 'open';
    after(3000);
    message = `Đang mở ${name} trong bảng nhiệm vụ…`;
  } else {
    if (!box()) return report('Bảng nhiệm vụ của game không mở.');
    phase = 'check';
    message = 'Đang xem bảng nhiệm vụ…';
  }
  window[key] = {
    id: runId, poll,
    stop: () => (catching ? end(tries ? 'Đã dừng. Lần bắt đã gửi có thể vẫn diễn ra.' : 'Đã dừng.', { caught: newMounts() })
      : end(['sent', 'raising', 'buying'].includes(phase) ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng.')),
  };
  renew();
  bus.on('task:result', onResult);
  if (talking && !ownDialog()) {
    try { game.interact(actor); }
    catch { return end('Không nói chuyện được với NPC.'); }
  }
  if (abandoning) {
    try { board.showTask(taskId); }
    catch { return end('Không mở được bảng nhiệm vụ.'); }
  }
  return poll();
}
