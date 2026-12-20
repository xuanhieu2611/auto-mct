// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Vận tiêu through the client's own escort store (game.partytask.store), its windows, and its auto-travel. `read`
// reports the escort's state and, with `ask`, has the store ask the server for today's personal carts, as the accept
// window does when it opens. `start` runs one step, advancing only on polls:
// - accept: at Hàn Nã Sơn, open the personal escort window from his dialog row "[Bang hội]Vận tiêu cá nhân(nhận)",
//   pick `cart` and `destination` in its lists, read the cart's deposit again, and press "Nhận nhiệm vụ vận tiêu"
//   once. It's confirmed by the trip running, today's turns dropping by 1, and đồng dropping by exactly the deposit.
// - lead: lead the personal cart to the end NPC with the client's auto-travel, halting whenever the cart falls behind,
//   and waiting for it at each gate, until the character and the cart are both by the end NPC.
// - invite: wait up to `wait` ms for the bang chủ's "Mời nhiệm vụ vận tiêu bang hội" window, press its "Nhận nhiệm
//   vụ" once, and confirm the guild trip running. It never answers a prompt that follows.
// - follow: follow the guild cart, across maps too, until the game lets the member receive the reward.
// - handin: at the end NPC, press its "(giao)" row, pick `reward` on "Phần thưởng vận tiêu", and press "Hoàn thành
//   nhiệm vụ" once, confirmed by the trip ending and the reward reaching the bag.
// Any other dialog stops a step. Nothing is retried: a press whose result isn't confirmed ends the step as uncertain.
export function escortPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.escort-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác vận tiêu.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (!['read', 'start'].includes(command)) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const store = game?.partytask?.store;
  const dialog = game?.tasks?.dialog;
  const bag = game?.items?.store;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => (root ? [...root.querySelectorAll(selector)].filter(visible) : []);
  if (!client || !scene || !tied() || typeof store?.needCarts !== 'function' || typeof dialog !== 'object' || !dialog
    || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof bag?.countOf !== 'function' || typeof game.travelActive !== 'function') {
    return report('Chưa đọc được vận tiêu. Hãy vào game rồi thử lại.');
  }

  const NPC = 1643;
  const ACCEPT_ROW = '[Bang hội]Vận tiêu cá nhân(nhận)';
  const hypot = (a, b) => Math.hypot(a.tx - b.tx, a.ty - b.ty);
  const reach = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID.
  const npcActor = id => {
    const actor = scene.chars?.get?.(0xc0000000 + id);
    return actor?.kind === 2 && actor.cfgId === id ? actor : null;
  };
  const player = () => scene.main;
  const near = id => {
    const actor = npcActor(id);
    return !!actor && !!player() && reach(player(), actor) <= 4;
  };
  const ref = r => r && { id: r.id, name: r.name, sceneId: r.sceneId, sceneName: r.sceneName, x: r.x, y: r.y };
  // The cart where the character is: its actor, else the last place the server gave.
  function cartHere() {
    const cart = store.cart;
    if (!cart || cart.scene !== scene.info?.id) return null;
    const actor = scene.chars?.get?.(cart.entity);
    if (actor && !actor.dead && Number.isFinite(actor.tx) && Number.isFinite(actor.ty)) return { tx: actor.tx, ty: actor.ty };
    return Number.isFinite(cart.x) && Number.isFinite(cart.y) ? { tx: cart.x, ty: cart.y } : null;
  }
  const peace = () => {
    const buffs = game.buffStore;
    const buff = buffs?.selfId === characterId && Array.isArray(buffs.own) ? buffs.own.find(entry => entry?.id === 80001) : null;
    return { on: player()?.pkPeace === true, left: buff ? Math.max(0, buff.endAt - performance.now()) : 0 };
  };
  const guildId = () => {
    const guild = game.guild?.store;
    return guild?.known === true && Number.isSafeInteger(guild.self?.id) ? guild.self.id : null;
  };
  function carts() {
    const own = store.carts?.[1];
    if (!own || !Number.isSafeInteger(own.times)) return null;
    return {
      times: own.times, vll: own.vll === true,
      carts: (own.carts ?? []).map(cart => ({
        name: cart.name, enable: cart.enable === true, deposit: cart.deposit,
        lines: (cart.line ?? []).map(({ name, level }) => ({ name, level })),
        goods: (cart.goods ?? []).map(({ id, name, count }) => ({ id, name, count })),
      })),
    };
  }
  const prizeBox = () => shown(document, '.pt-panel.pt-prize').filter(box => text(box.querySelector('.pt-title-text')) === 'Phần thưởng vận tiêu');
  function facts() {
    const { state } = store;
    const here = player();
    return {
      sceneId: scene.info?.id ?? null, tx: here?.tx, ty: here?.ty, dead: here?.dead === true, level: game.attr?.level ?? 0,
      copper: bag.copper, guild: guildId(), known: store.known === true, active: store.active === true, failed: store.failed === true,
      state: {
        type: state.type, status: state.status, canSelf: state.canSelf === true, canGuild: state.canGuild === true,
        canReceive: state.canReceive === true, owner: state.owner === true, endRef: ref(state.endRef), acceptRef: ref(state.acceptRef),
      },
      carts: carts(), peace: peace(),
      nearAccept: scene.info?.id === 20002 && near(NPC),
      nearEnd: !!state.endRef?.id && scene.info?.id === state.endRef.sceneId && near(state.endRef.id),
      prize: prizeBox().length > 0,
    };
  }
  if (command === 'read') {
    if (game.loading || !player()) return report('Bản đồ đang tải…', { retry: true });
    if (settings?.ask === true) store.needCarts(1);
    return report('', { facts: facts() });
  }
  if (window[key]) return report('Một thao tác vận tiêu đang chạy.');

  const { op, cart: cartName, destination, reward, wait, peaceOnly, guild, runsHidden } = settings ?? {};
  const ops = ['accept', 'lead', 'invite', 'follow', 'handin'];
  if (!ops.includes(op)
    || (op === 'accept' && (typeof cartName !== 'string' || !cartName || typeof destination !== 'string' || !destination || typeof peaceOnly !== 'boolean'))
    || (op === 'handin' && (typeof reward !== 'string' || !reward || typeof guild !== 'boolean'))
    || (op === 'invite' && !(Number.isSafeInteger(wait) && wait > 0))) {
    return report('Yêu cầu vận tiêu không hợp lệ.');
  }
  const here = player();
  if (!here || game.loading) return report('Hãy chờ bản đồ tải xong.', { retry: true });
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (here.dead) return report('Nhân vật đã chết.');
  if (game.auto?.state?.isStart === true) return report('Hãy tắt Tự Đánh của game trước.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
    return report('Hãy chờ thao tác đang dở xong.', { retry: true });
  }
  // A dialog of the game's own, outside the escort window this step works in.
  const answers = ['Xác nhận', 'Đồng ý', 'Hủy bỏ'];
  const prompted = (allow = null) => shown(document, '.pt-alert, .lt-tip, .lt-submit, .it-prompt, .pb-alert, [aria-modal="true"]').length > 0
    || shown(document, '.pt-panel.pt-invite').some(box => box !== allow)
    || shown(document, 'button').some(button => answers.includes(text(button)) && !button.closest('.pt-panel'));
  if (prompted(op === 'invite' ? shown(document, '.pt-panel.pt-invite')[0] : null)) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');

  let phase;
  let deadline;
  let message;
  let lease;
  const after = ms => { deadline = Date.now() + ms; };
  const pending = () => ({ active: true, message });
  let ended = null;
  let started = null;
  const onEnded = event => { ended = event ?? {}; };
  const onStarted = event => { started = event ?? {}; };
  const end = (reason, extra = {}) => {
    bus.off('travel:ended', onEnded);
    bus.off('travel:started', onStarted);
    clearTimeout(lease);
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => { halt(); end('Đã dừng.'); }, 2000);
  };
  const moving = () => game.travelActive() || player()?.moving === true;
  // Halts the client's auto-travel on the tile the character is on.
  const halt = () => { if (game.travelActive()) bus.emit('travel:cancel'); };
  const ownDialog = id => dialog.isOpen === true && dialog.npcId === id;

  // Opens an NPC's dialog and presses its row `wording`, then `next` runs.
  function pressRow(id, wording, rowClass, next) {
    if (!ownDialog(id)) {
      if (Date.now() >= deadline) return end('Không mở được hộp thoại của NPC.');
      return pending();
    }
    const rows = shown(dialog.listEl, `button.npc-task.${rowClass}`).filter(row => text(row) === wording);
    if (rows.length !== 1) {
      if (Date.now() < deadline) return pending();
      dialog.close?.();
      return end(`NPC không có dòng ${wording} lúc này.`, { skip: op === 'accept' });
    }
    next();
    rows[0].click();
    return pending();
  }

  // Accept: the personal window, its cart and destination lists, then one press.
  const escortWin = () => shown(document, '.pt-panel.pt-window').find(win => shown(win, '.pt-tab.is-down').some(tab => text(tab) === 'Vận tiêu thường ngày của cá nhân'));
  let sent = null;
  function accept() {
    if (phase === 'open') return pressRow(NPC, ACCEPT_ROW, 'npc-task-accept', () => { phase = 'panel'; after(5000); message = 'Đang mở bảng Vận tiêu…'; });
    if (prompted()) return end('Game hiện hộp thoại khác. Chưa nhận tiêu.');
    if (phase !== 'sent') {
      const win = escortWin();
      const panes = shown(win, '.pt-pane.pt-pane-escort');
      const own = store.carts?.[1];
      if (!win || panes.length !== 1 || !own) {
        if (!own) store.needCarts(1);
        return Date.now() >= deadline ? end('Không mở được bảng Vận tiêu cá nhân.') : pending();
      }
      const pane = panes[0];
      const close = () => win.querySelector('.pt-close')?.click();
      const quit = reason => { close(); return end(reason); };
      const texts = [...pane.querySelectorAll('.pt-drop-text')];
      const drops = [...pane.querySelectorAll('.pt-drop')];
      if (texts.length !== 2 || drops.length !== 2) return quit('Bảng Vận tiêu khác thường. Chưa nhận tiêu.');
      const cart = own.carts?.find(entry => entry.name === cartName);
      const at = cart ? own.carts.indexOf(cart) : -1;
      const line = cart?.line?.findIndex(entry => entry.name === destination) ?? -1;
      if (!cart || !cart.enable || line < 0) return quit(`Không chọn được ${cartName} đi ${destination}. Chưa nhận tiêu.`);
      // Picking a cart resets the destination, so the cart goes first, each by its row in the list.
      for (const [index, list, wanted, row] of [[0, drops[0], cartName, at], [1, drops[1], destination, line]]) {
        if (text(texts[index]) === wanted) continue;
        const item = list.querySelectorAll('button.pt-drop-item')[row];
        if (!item || text(item) !== wanted || item.classList.contains('is-dim')) return quit(`Không chọn được ${wanted}. Chưa nhận tiêu.`);
        item.click();
        message = `Đang chọn ${wanted}…`;
        return pending();
      }
      // Read once more just before the press: the deposit, the turns, the đồng, and the peace.
      const buttons = shown(pane, 'button.pt-btn2').filter(button => text(button) === 'Nhận nhiệm vụ vận tiêu');
      if (buttons.length !== 1 || buttons[0].disabled) return quit('Nút Nhận nhiệm vụ vận tiêu không bấm được. Chưa nhận tiêu.');
      const { deposit } = cart;
      if (!(Number.isFinite(deposit) && deposit >= 0)) return quit('Không đọc được tiền bảo đảm. Chưa nhận tiêu.');
      if (!(Number.isSafeInteger(own.times) && own.times > 0)) return quit('Đã hết lượt vận tiêu cá nhân. Chưa nhận tiêu.');
      if (!(bag.copper >= deposit)) return quit(`Không đủ ${deposit} đồng tiền bảo đảm. Chưa nhận tiêu.`);
      const calm = peace();
      if (peaceOnly && !(calm.on && calm.left > 15 * 60_000)) return quit('Trạng thái hòa bình không còn hơn 15 phút. Chưa nhận tiêu.');
      sent = { times: own.times, copper: bag.copper, deposit };
      phase = 'sent';
      after(8000);
      message = `Đã bấm Nhận nhiệm vụ vận tiêu, tiền bảo đảm ${deposit} đồng. Đang chờ game xác nhận…`;
      buttons[0].click();
      return pending();
    }
    // Sent: the trip runs, the turns go down by one, and exactly the deposit goes.
    const running = store.active === true && store.state.type === 1 && !store.failed;
    const own = store.carts?.[1];
    if (running && !own) store.needCarts(1);
    if (running && Number.isSafeInteger(own?.times)) {
      const spent = sent.copper - bag.copper;
      if (own.times === sent.times - 1 && spent === sent.deposit) return end(`Đã nhận ${cartName} đi ${destination}, tiền bảo đảm ${spent} đồng.`, { done: true });
      return end(`Đã nhận tiêu nhưng lượt còn ${own.times} (trước ${sent.times}) và tốn ${spent} đồng thay vì ${sent.deposit}. Đã dừng.`, { uncertain: true });
    }
    if (Date.now() >= deadline) return end('Đã bấm Nhận nhiệm vụ vận tiêu nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  // Lead and follow: the client's auto-travel, one leg at a time.
  const LEAD_GO = 4.5;
  const LEAD_SETTLED = 5.5;
  const LEAD_LIMIT = 8;
  const GATE_LIMIT = 6.5;
  const GATE_NEAR = 4;
  const END_CART = 7;
  const TRIP_MS = 40 * 60_000;
  const CART_LOST_MS = 30_000;
  const STILL_MS = 90_000;
  const failures = { 'no-path': 'đường đi', unreachable: 'đường đi', unknown: 'bản đồ', level: 'cấp', refused: 'cổng', dead: 'chết' };
  let map = null;
  let settleUntil = 0;
  let cartAt = Date.now();
  let sentAt = 0;
  let heldAt = Date.now();
  let catching = false;
  let goal = null;
  let lastPos = null;
  let movedAt = Date.now();
  let goneAt = 0;
  const began = Date.now();
  const go = to => {
    started = null;
    ended = null;
    sentAt = Date.now();
    goal = to;
    bus.emit('travel:to', { ...to });
  };
  // Common checks while travelling: why to end, or null.
  function travelTrouble() {
    const self = player();
    if (!self || self.dead) return 'Nhân vật đã chết. Đã dừng vận tiêu.';
    if (store.failed) return 'Chuyến tiêu thất bại.';
    if (prompted()) return 'Game hiện hộp thoại khác. Đã dừng vận tiêu.';
    if (Date.now() - began >= TRIP_MS) return 'Vận tiêu quá 40 phút. Đã dừng.';
    if (started && goal && (started.sceneId !== goal.sceneId || (goal.npcId ? started.npcId !== goal.npcId : started.npcId > 0))) {
      return 'Không có đường đi bộ cho Tiêu Xa. Game chỉ tới một NPC dịch chuyển.';
    }
    if (ended && failures[ended.reason]) return `Tự tìm đường của game dừng (${failures[ended.reason]}). Đã dừng vận tiêu.`;
    if (!lastPos || reach(self, lastPos) >= 1) {
      lastPos = { tx: self.tx, ty: self.ty };
      movedAt = Date.now();
    } else if (Date.now() - movedAt >= STILL_MS) return 'Nhân vật không đi tiếp được. Đã dừng vận tiêu.';
    return null;
  }
  // A new map: let the character and the cart arrive before going on.
  function settled(wait) {
    if (scene.info?.id !== map) {
      map = scene.info?.id;
      settleUntil = Date.now() + wait;
      cartAt = Date.now();
      catching = false;
      halt();
    }
    return Date.now() >= settleUntil;
  }

  function lead() {
    if (store.active !== true || store.state.type !== 1) { halt(); return end('Chuyến tiêu cá nhân đã kết thúc trước khi tới nơi.'); }
    const trouble = travelTrouble();
    if (trouble) { halt(); return end(trouble); }
    if (!settled(500)) return pending();
    const self = player();
    const cart = cartHere();
    if (!cart) {
      halt();
      if (Date.now() - cartAt >= CART_LOST_MS) return end('Không thấy Tiêu Xa quanh nhân vật. Đã dừng vận tiêu.');
      message = 'Đang chờ Tiêu Xa…';
      return pending();
    }
    cartAt = Date.now();
    const endRef = store.state.endRef;
    const endNpc = scene.info?.id === endRef?.sceneId ? npcActor(endRef.id) : null;
    if (endNpc && reach(self, endNpc) <= 4 && hypot(cart, endNpc) <= END_CART) {
      halt();
      return end(`Đã dẫn Tiêu Xa tới ${endRef.name || 'nơi giao tiêu'}.`, { done: true });
    }
    const d = hypot(self, cart);
    const gates = Array.isArray(scene.info?.trans) ? scene.info.trans : [];
    const atGate = gates.some(gate => gate?.target > 0 && gate.target !== map && reach(self, { tx: gate.x, ty: gate.y }) <= GATE_NEAR);
    const limit = atGate ? GATE_LIMIT : LEAD_LIMIT;
    if (moving()) {
      if (catching ? d <= LEAD_GO : d >= limit) {
        halt();
        heldAt = Date.now();
        catching = false;
      }
      message = catching ? 'Đang quay lại gần Tiêu Xa…' : 'Đang dẫn Tiêu Xa…';
      return pending();
    }
    const calm = Date.now() - heldAt;
    if ((d <= LEAD_GO || (d <= LEAD_SETTLED && calm >= 850)) && Date.now() - sentAt >= 650) {
      go({ sceneId: endRef.sceneId, npcId: endRef.id });
      message = 'Đang dẫn Tiêu Xa…';
      return pending();
    }
    // The cart stopped out of reach: walk back beside it.
    if (d > LEAD_LIMIT && calm >= 3000 && Date.now() - sentAt >= 3000) {
      catching = true;
      go({ sceneId: map, tx: Math.round(cart.tx), ty: Math.round(cart.ty) });
    }
    message = 'Chờ Tiêu Xa theo kịp…';
    return pending();
  }

  function follow() {
    if (store.state.canReceive === true) { halt(); return end('Game cho nhận thưởng vận tiêu bang hội.', { done: true }); }
    if (store.active !== true || store.state.type !== 2) {
      goneAt ||= Date.now();
      if (Date.now() - goneAt >= 5000) { halt(); return end('Chuyến tiêu bang đã kết thúc mà chưa nhận thưởng.'); }
      return pending();
    }
    goneAt = 0;
    const trouble = travelTrouble();
    if (trouble) { halt(); return end(trouble); }
    if (!settled(1000)) return pending();
    const self = player();
    const cart = store.cart;
    if (!cart) {
      if (Date.now() - cartAt >= CART_LOST_MS) { halt(); return end('Không thấy Tiêu Xa của bang. Đã dừng vận tiêu.'); }
      message = 'Đang chờ Tiêu Xa của bang…';
      return pending();
    }
    cartAt = Date.now();
    const local = cartHere();
    if (local) {
      const d = hypot(self, local);
      if (moving()) {
        if (d <= 2) halt();
        else if (goal?.tx !== undefined && hypot(goal, local) >= 4 && Date.now() - sentAt >= 1500) {
          go({ sceneId: map, tx: Math.round(local.tx), ty: Math.round(local.ty) });
        }
      } else if (d > 3 && Date.now() - sentAt >= 1500) go({ sceneId: map, tx: Math.round(local.tx), ty: Math.round(local.ty) });
      message = 'Đang theo Tiêu Xa của bang…';
      return pending();
    }
    // The cart is on another map: walk there to where the server last saw it.
    if (!moving() && Date.now() - sentAt >= 2500 && Number.isFinite(cart.x) && Number.isFinite(cart.y)) {
      go({ sceneId: cart.scene, tx: Math.round(cart.x), ty: Math.round(cart.y) });
    }
    message = 'Đang đuổi theo Tiêu Xa của bang…';
    return pending();
  }

  // Invite: the bang chủ's invitation, exactly, and one press.
  const inviteWin = () => {
    const boxes = shown(document, '.pt-panel.pt-invite');
    if (boxes.length !== 1 || text(boxes[0].querySelector('.pt-title-text')) !== 'Mời nhiệm vụ vận tiêu bang hội') return null;
    const buttons = shown(boxes[0], 'button');
    const words = buttons.filter(button => !button.classList.contains('pt-close')).map(text).sort();
    return JSON.stringify(words) === JSON.stringify(['Hủy', 'Nhận nhiệm vụ']) ? boxes[0] : null;
  };
  function invite() {
    if (phase === 'wait') {
      if (shown(document, '.pt-panel.pt-invite').length && !inviteWin()) return end('Lời mời vận tiêu bang hội khác thường. Chưa nhận.');
      if (prompted(inviteWin())) return end('Game hiện hộp thoại khác. Chưa nhận lời mời.');
      const box = inviteWin();
      if (!box) {
        if (Date.now() >= deadline) return end(`Không có lời mời vận tiêu bang hội trong ${Math.round(wait / 60_000)} phút.`, { skip: true });
        return pending();
      }
      const ok = shown(box, 'button.pt-btn2').find(button => text(button) === 'Nhận nhiệm vụ');
      if (!ok || ok.disabled) return end('Nút Nhận nhiệm vụ không bấm được. Chưa nhận lời mời.');
      phase = 'sent';
      after(10_000);
      message = 'Đã nhận lời mời vận tiêu bang hội. Đang chờ game xác nhận…';
      ok.click();
      return pending();
    }
    if (store.active === true && store.state.type === 2 && store.state.owner !== true && !store.failed) return end('Đã vào vận tiêu bang hội.', { done: true });
    if (prompted()) return end('Game hỏi thêm sau lời mời vận tiêu bang hội. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    if (Date.now() >= deadline) return end('Đã nhận lời mời nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  // Hand in: the end NPC's row, the reward, and one press.
  const handRow = `[Bang hội]${guild ? 'Vận tiêu bang hội' : 'Vận tiêu cá nhân'}(giao)`;
  const endId = store.state.endRef?.id;
  let pick = null;
  let had = 0;
  function handin() {
    if (phase === 'open') return pressRow(endId, handRow, 'npc-task-handin', () => { phase = 'prize'; after(5000); message = 'Đang mở Phần thưởng vận tiêu…'; });
    if (prompted()) return end('Game hiện hộp thoại khác. Chưa giao tiêu.');
    const boxes = prizeBox();
    if (phase === 'prize' || phase === 'picked') {
      if (boxes.length !== 1 || !store.reward) return Date.now() >= deadline ? end('Không mở được Phần thưởng vận tiêu.') : pending();
      const box = boxes[0];
      const cancel = shown(box, 'button.pt-btn2').find(button => text(button) === 'Hủy');
      const quit = reason => { cancel?.click(); return end(reason); };
      const goods = (store.reward.goods ?? []).filter(item => item?.name === reward);
      if (goods.length !== 1) return quit(`Phần thưởng không có ${reward}. Hãy tự chọn trong game.`);
      const slots = shown(box, '.pt-slot.is-pick').filter(slot => slot.dataset?.item === String(goods[0].id));
      if (slots.length !== 1) return quit(`Không thấy ${reward} trong Phần thưởng vận tiêu. Hãy tự chọn trong game.`);
      const buttons = shown(box, 'button.pt-btn2');
      const done = buttons.find(button => text(button) === 'Hoàn thành nhiệm vụ');
      if (JSON.stringify(buttons.map(text).sort()) !== JSON.stringify(['Hoàn thành nhiệm vụ', 'Hủy'])) return quit('Phần thưởng vận tiêu khác thường nên đã bấm Hủy.');
      if (phase === 'prize') {
        pick = goods[0];
        phase = 'picked';
        message = `Đang chọn ${reward}…`;
        slots[0].click();
        return pending();
      }
      const on = shown(box, '.pt-slot.is-pick.is-on');
      if (on.length !== 1 || on[0] !== slots[0] || done.disabled) return quit(`Không chọn được ${reward}.`);
      had = bag.countOf(pick.id);
      phase = 'sent';
      after(8000);
      message = `Đã chọn ${reward}. Đang chờ game xác nhận…`;
      done.click();
      return pending();
    }
    // Sent: the trip is over, and the reward is in the bag.
    const over = guild ? store.state.canReceive !== true && store.state.type === 0 : store.state.type === 0;
    if (over && !store.failed && bag.countOf(pick.id) > had) return end(`Đã giao tiêu, nhận ${reward}.`, { done: true });
    if (Date.now() >= deadline) return end('Đã bấm Hoàn thành nhiệm vụ nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true });
    return pending();
  }

  function poll() {
    renew();
    if (!tied()) { halt(); return end('Kết nối hoặc nhân vật đã thay đổi.'); }
    return { accept, lead, invite, follow, handin }[op]();
  }

  if (op === 'accept' || op === 'handin') {
    const id = op === 'accept' ? NPC : endId;
    if (!id || !near(id)) return report('Hãy đứng gần NPC trước.');
    if (dialog.isOpen === true && !ownDialog(id)) return report('Hộp thoại của NPC khác đang mở. Hãy đóng nó trước.');
    if (typeof game.interact !== 'function') return report('Phiên bản game này không cho nói chuyện với NPC.');
    if (op === 'accept' && (store.active || escortWin())) return report('Bảng Vận tiêu hoặc một chuyến tiêu đang mở.');
    if (op === 'handin' && prizeBox().length) return report('Phần thưởng vận tiêu đang mở. Hãy tự chọn trong game.');
    phase = 'open';
    after(5000);
    message = 'Đang nói chuyện với NPC…';
  } else if (op === 'invite') {
    phase = 'wait';
    after(wait);
    message = 'Đang chờ lời mời vận tiêu bang hội…';
  } else {
    if (moving()) return report('Hãy đứng yên trước.', { retry: true });
    map = scene.info?.id;
    message = op === 'lead' ? 'Đang dẫn Tiêu Xa…' : 'Đang theo Tiêu Xa của bang…';
  }
  window[key] = {
    id: runId, poll,
    stop() {
      halt();
      return end(phase === 'sent' ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
    },
  };
  renew();
  bus.on('travel:ended', onEnded);
  bus.on('travel:started', onStarted);
  if ((op === 'accept' || op === 'handin') && !ownDialog(op === 'accept' ? NPC : endId)) {
    try { game.interact(npcActor(op === 'accept' ? NPC : endId)); }
    catch { return end('Không nói chuyện được với NPC.'); }
  }
  return poll();
}
