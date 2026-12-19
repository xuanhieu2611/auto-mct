// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Nhiệm Vụ Ngày and Nhiệm Vụ Tuần through the client's own task store and windows. `read` reports one mission's
// state from game.tasks.store. `start` runs one step, advancing only on panel polls so closing the panel can't
// leave an action behind:
// - accept, handin, find: pick the mission in the open NPC's dialog, the row the client marks (nhận), (giao), or
//   (đối thoại), as the client's own mission runner does, and confirm it from the server's task:result and the store.
// - reward: on the game's reward panel, press Tăng phần thưởng and confirm its Thưởng Phạt Lệnh prompt until the
//   level reaches `top` or, with a `prize`, the items offered include it (only with `raise`), checking each press
//   spent exactly one, then close the panel.
// Nothing is retried: a click whose result isn't confirmed ends the step as uncertain.
export function missionPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.mission-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác nhiệm vụ.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (command !== 'read' && command !== 'start') return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const tasks = game?.tasks;
  const store = tasks?.store;
  const cyc = game?.loopTask?.cyc;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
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
      round: loop.loop, max: loop.max, bonus: loop.bonus, active: loop.active === true,
      pickItem: loop.pickItem, pickMount: loop.pickMount,
      offered: offered().map(({ id, name, count }) => ({ id, name, count })),
    };
  }
  const panelTask = () => (cyc?.isOpen === true ? cyc.taskId : 0);
  function facts() {
    return {
      sceneId: scene.info?.id ?? null, sceneName: scene.info?.name ?? '', tx: scene.main?.tx, ty: scene.main?.ty, level: game.attr?.level ?? 0,
      dead: scene.main?.dead === true, panel: panelTask(), items: Number.isSafeInteger(settings.itemId) ? itemCount(settings.itemId) : null,
      mission: mission(),
    };
  }
  if (command === 'read') {
    if (game.loading || !scene.main) return report('Bản đồ đang tải…', { retry: true });
    return report('', { facts: facts() });
  }

  if (window[key]) return report('Một thao tác nhiệm vụ đang chạy.');
  const { op, name, npcId, index, raise, top, itemId, prize = null, runsHidden } = settings;
  const talking = ['accept', 'handin', 'find'].includes(op);
  if (!(talking || op === 'reward')
    || (talking && (typeof name !== 'string' || !name || !Number.isSafeInteger(npcId) || npcId <= 0))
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
  const modal = () => shown(document, '.lt-tip, .lt-submit, .it-prompt, .pb-alert').length > 0;

  let phase;
  let deadline;
  let message;
  let lease;
  let nexts = 0;
  let raised = 0;
  let pressed = null;
  const results = [];
  const onResult = event => {
    if (event?.taskId === taskId) results.push({ act: event.act, ok: event.ok === true, npcId: event.npcId });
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
    if (answered && changed) {
      return end(op === 'handin' ? `Đã trả ${name} lần ${now.round}/${now.max}.` : `Đã ${verb.toLowerCase()} ${name}.`, { done: true });
    }
    if (shown(document, '.lt-submit').length) return end('Game đang hỏi nộp vật phẩm hoặc thú cưỡi. Hãy tự chọn trong game.', { uncertain: true });
    // A talk can take a few pages, which the client's own runner turns with the dialog's next button.
    if (ownDialog() && dialog.next && nexts < 5 && visible(dialog.underEl)) {
      nexts++;
      dialog.underEl.click();
      return pending();
    }
    if (Date.now() >= deadline) return end(`Đã chọn ${name} nhưng chưa xác nhận được. Hãy kiểm tra trong game.`, { uncertain: true });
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

  function poll() {
    renew();
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    return talking ? talk() : reward();
  }

  if (talking) {
    if (!near()) return report(`Hãy đứng gần ${actor?.name?.trim() || 'NPC'} trước.`);
    if (modal()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
    if (dialog.isOpen === true && !ownDialog()) return report('Hộp thoại của NPC khác đang mở. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function') return report('Phiên bản game này không cho nói chuyện với NPC.');
    phase = 'open';
    after(5000);
    message = `Đang nói chuyện với ${actor.name?.trim() || 'NPC'}…`;
  } else {
    if (!box()) return report('Bảng nhiệm vụ của game không mở.');
    phase = 'check';
    message = 'Đang xem bảng nhiệm vụ…';
  }
  window[key] = {
    id: runId, poll,
    stop: () => end(phase === 'sent' || phase === 'raising' ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng.'),
  };
  renew();
  bus.on('task:result', onResult);
  if (talking && !ownDialog()) {
    try { game.interact(actor); }
    catch { return end('Không nói chuyện được với NPC.'); }
  }
  return poll();
}
