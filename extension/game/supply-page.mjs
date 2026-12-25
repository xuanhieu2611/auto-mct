// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Only status polls advance a spending operation. A stopped or unconfirmed action is never retried.
export function supplyPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, done: false, uncertain: false, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.supply-run');
  if (command === 'status' || command === 'stop') {
    const run = window[key];
    if (!run || run.id !== runId || run.characterId !== characterId) return report('Không còn chuyến phụ này.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  // The item was turned off in a run that goes on: its prompts no longer matter to that run.
  if (command === 'exp-off' || command === 'stone-off') {
    const run = window[Symbol.for('auto-mct.combat-run')];
    if (run?.runId === runId) {
      if (command === 'exp-off') run.expOff?.();
      else run.stonePending?.(false);
    }
    return report('');
  }
  const exp = command === 'exp-read' || command === 'exp-use';
  const stone = command === 'stone-read' || command === 'stone-use';
  const stoneId = 1018;
  const { op = command === 'read' ? 'read' : null, names = [], items, cap, runsHidden } = settings ?? {};
  if (!(exp || stone || command === 'start' || (command === 'read' && op === 'read'))) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const bag = game?.items?.store;
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  if (exp) {
    const run = window[Symbol.for('auto-mct.combat-run')];
    const state = run?.runId === runId ? run.expState?.() : null;
    if (!state || !tied()) return report('Tự Đánh hoặc nhân vật đã thay đổi.');
    if (state.prompted) return report('', { prompted: true });
    const buffs = game.buffStore;
    // EXP buff IDs are inferred from the corresponding item IDs and unverified live.
    const expPillBuffIds = [1101, 1216, 1217];
    const itemId = 1101;
    if (buffs?.selfId !== characterId || typeof buffs.holder !== 'function' || typeof bag?.countOf !== 'function'
      || typeof bag.slots?.values !== 'function' || typeof bag.cooldownLeft !== 'function') return report('Chưa đọc được túi hoặc hiệu ứng.');
    const list = buffs.holder(characterId)?.list ?? buffs.own;
    const count = bag.countOf(itemId);
    const cooldown = bag.cooldownLeft(itemId);
    if (!Array.isArray(list) || !Number.isSafeInteger(count) || count < 0 || !Number.isFinite(cooldown)) {
      return report('Chưa đọc được túi hoặc hiệu ứng.');
    }
    const buff = list.some(entry => entry?.id === itemId);
    const expBuff = list.some(entry => expPillBuffIds.includes(entry?.id));
    if (command === 'exp-read') {
      if (count === 0 && !settings.confirming) run.expEmpty();
      return report('', { done: true, count, buff, expBuff, cooldown, ready: state.ready });
    }
    // Recheck immediately before calling the store: a manual use may have happened since the read.
    if (!state.ready || count !== settings.count || count === 0 || cooldown !== 0 || expBuff) return report('');
    return useFromBag(itemId, 'Kinh Nghiệm Đơn x2', () => run.expState());
  }
  function useFromBag(itemId, name, state, beforeUse) {
    let slot = Infinity;
    for (const item of bag.slots.values()) {
      if (item.id === itemId && Number.isSafeInteger(item.slot) && item.slot >= 100) slot = Math.min(slot, item.slot);
    }
    if (!Number.isFinite(slot) || typeof bag.use !== 'function') return report(`Không dùng được ${name} trong túi.`, { unavailable: true });
    beforeUse?.();
    bag.use(slot, 1);
    return report('', { sent: true, prompted: state()?.prompted === true });
  }
  if (!tied() || !scene?.main || game.loading || typeof bag?.slots?.values !== 'function'
    || typeof bag.def !== 'function' || typeof bag.countOf !== 'function') {
    return report('Chưa đọc được hành trang và trang bị.');
  }
  const clean = value => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
  const validNames = list => Array.isArray(list) && list.length <= 5 && list.every(name => clean(name))
    && new Set(list.map(clean)).size === list.length;
  const money = n => Number.isSafeInteger(n) && n >= 0;
  const format = n => n.toLocaleString('vi-VN');
  function brokenGear() {
    const broken = [];
    for (const item of bag.slots.values()) {
      if (!(item.slot >= 1 && item.slot <= 14 && item.durMax > 0)) continue;
      const def = bag.def(item.id);
      if (!def || !Number.isFinite(item.dur)) return null;
      if (def.kind === 2 && item.dur <= 0) broken.push({ slot: item.slot, name: clean(def.name) });
    }
    return broken.sort((a, b) => a.slot - b.slot);
  }
  function bagCounts(list) {
    const counts = new Map(list.map(name => [clean(name), 0]));
    if (!counts.size) return counts;
    const checked = new Set();
    for (const { id } of bag.slots.values()) {
      if (checked.has(id)) continue;
      checked.add(id);
      const def = bag.def(id);
      const name = clean(def?.name);
      if (def && !counts.has(name)) continue;
      const count = bag.countOf(id); // The client's count excludes equipped slots.
      if (!money(count) || (!def && count > 0)) return null;
      if (counts.has(name)) counts.set(name, counts.get(name) + count);
    }
    return counts;
  }
  if (stone) {
    const run = window[Symbol.for('auto-mct.combat-run')];
    const state = run?.runId === runId ? run.stoneState?.() : null;
    if (!state) return report('Tự Đánh đã thay đổi.');
    const count = bag.countOf(stoneId);
    const broken = brokenGear();
    if (!money(count) || !broken) return report('Chưa đọc được Đá Mài hoặc độ bền trang bị.');
    if (state.prompted && (settings.confirmingCount !== undefined || (count > 0 && broken.length))) {
      return report('', { prompted: true });
    }
    if (command === 'stone-read') {
      if (count === settings.confirmingCount - 1 && !broken.length) run.stonePending(false);
      return report('', { done: true, count, broken, ready: state.ready });
    }
    // Recheck the bag and durability immediately before use.
    if (!state.ready || count !== settings.count || count === 0 || !broken.length) return report('');
    return useFromBag(stoneId, 'Đá Mài', () => run.stoneState(), () => run.stonePending(true));
  }
  if (op === 'read') {
    if (!validNames(names)) return report('Danh sách thuốc không hợp lệ.');
    const broken = brokenGear();
    const repairStoneCount = bag.countOf(stoneId);
    const counts = bagCounts(names);
    if (!broken || !counts || !money(bag.copper)) return report('Chưa đọc đủ thông tin hành trang và trang bị.');
    return report('', {
      done: true, broken, repairStoneCount: money(repairStoneCount) ? repairStoneCount : null, counts: Object.fromEntries(names.map(name => [name, counts.get(clean(name))])), copper: bag.copper,
      sceneId: scene.info?.id, dead: scene.main.dead === true,
      inDungeon: scene.info?.isFuben === true || [...document.querySelectorAll('.pb-hud')].some(visible),
    });
  }

  const repairing = op === 'repair';
  const buying = op === 'buy';
  if ((!repairing && !buying) || !money(cap) || cap === 0 || (repairing && cap > 500_000)
    || (buying && (!Array.isArray(items) || !items.length || !validNames(items.map(item => item?.name))
      || !items.every(({ count }) => Number.isSafeInteger(count) && count >= 1 && count <= 9999)))) {
    return report('Yêu cầu sửa đồ hoặc mua thuốc không hợp lệ.');
  }
  if (window[key]) return report('Một chuyến phụ đang chạy.');
  const town = 20002;
  const npcId = repairing ? 1638 : 1639;
  const player = scene.main;
  const actorKey = 0xc0000000 + npcId;
  const actor = scene.chars?.get?.(actorKey);
  const near = () => client.scene === scene && scene.info?.id === town && scene.main === player
    && actor?.kind === 2 && actor.cfgId === npcId && scene.chars.get(actorKey) === actor
    && Math.max(Math.abs(player.tx - actor.tx), Math.abs(player.ty - actor.ty)) <= 4;
  const ready = () => tied() && near() && !game.loading && game.canAct === true && !player.dead && !player.moving
    && !game.route && !game.keyWalking && game.travelActive?.() !== true && game.auto?.state?.isStart !== true
    && !window[Symbol.for('auto-mct.combat-run')]?.status?.().active
    && !window[Symbol.for('auto-mct.travel-run')]?.status?.().active
    && (runsHidden === true || document.visibilityState === 'visible');
  if (!near()) return report(`Hãy đứng gần NPC ${npcId} ở Tương Dương.`);
  if (!ready()) return report('Hãy đứng yên, dừng Tự Đánh và để tab game hiện trên màn hình.');

  const dialog = game.tasks?.dialog;
  const panel = game.equip?.repair;
  const store = panel?.store;
  if (typeof game.interact !== 'function' || typeof dialog?.close !== 'function' || typeof bag.closeShop !== 'function'
    || (repairing && (typeof panel?.close !== 'function' || typeof store?.onChange !== 'function' || typeof bus?.emit !== 'function'))
    || (buying && typeof bag.buy !== 'function')) return report('Chưa mở được chức năng của cửa hàng.');

  const shown = (root, selector) => [...(root?.querySelectorAll?.(selector) ?? [])].filter(visible);
  function visible(node) {
    return !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  }
  const text = node => clean(node?.textContent);
  const prompted = () => shown(document, '[aria-modal="true"], .it-prompt, .lt-tip, .lt-submit, .pb-alert, .pb-revive, .pt-alert, .modal, .confirm').length > 0
    || shown(document, 'button').some(button => ['Xác nhận', 'Đồng ý', 'Hủy', 'Hủy bỏ'].includes(text(button)));
  if (bag.shop || dialog.isOpen || panel?.visible || prompted()) {
    return report('Hãy đóng cửa hàng và các hộp thoại đang mở trước.', { prompted: prompted() });
  }

  const list = buying ? items.map(({ name, count }) => ({ name: clean(name), count })) : [];
  const wanted = list.map(({ name }) => name);
  const initial = repairing ? brokenGear() : bagCounts(wanted);
  if (repairing && bag.countOf(stoneId) !== 0) return report('Chưa xác nhận được túi không còn Đá Mài. Chưa sửa đồ.');
  if (!initial || !money(bag.copper)) return report('Chưa đọc đủ thông tin hành trang và trang bị.');
  if (repairing ? !initial.length : !wanted.some(name => initial.get(name) === 0)) {
    return report(repairing ? 'Không có trang bị bị hỏng.' : 'Chưa có thuốc nào hết.', { done: true, spent: 0 });
  }

  const ownedDialog = () => dialog.isOpen === true && dialog.npcId === npcId;
  const ownedPanel = () => panel?.visible === true && panel.npcId === npcId;
  const tax = base => {
    const rate = game.siege?.taxRate?.();
    const scaled = Math.round(rate * 10_000);
    return Number.isFinite(rate) && rate >= 0 && money(base * scaled) ? Math.floor((base * scaled) / 10_000) : null;
  };
  let phase = 'menu';
  let deadline = Date.now() + 5000;
  let lease;
  let message = `Đang mở cửa hàng của ${clean(actor.name) || `NPC ${npcId}`}…`;
  let spent = 0;
  let pressedPrice = null;
  let sent = null;
  let repairInfo = null;
  let repairDone = false;
  let quote = null;
  let shop = null;
  let relay = null;
  let openedRepair = false;
  let requestedShop = false;
  let index = 0;
  const notes = [];
  let unstocked = false;
  const result = () => ({ spent, pressedPrice, notes: [...notes], ...(unstocked && { unstocked }) });
  const pending = () => ({ active: true, message, ...result() });
  function end(reason, done = false, extra = {}) {
    clearTimeout(lease);
    if (relay) relay.receive = null;
    if (window[key]?.id === runId) delete window[key];
    if (tied()) {
      if (openedRepair && ownedPanel()) panel.close();
      if (requestedShop && bag.shop?.npcId === npcId) bag.closeShop();
      if (ownedDialog()) dialog.close();
    }
    return report(reason + (notes.length ? ` ${notes.join(' ')}` : ''), { done, uncertain: sent !== null, ...result(), ...extra });
  }
  const after = next => { phase = next; deadline = Date.now() + 5000; };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng chuyến phụ.'), 2000);
  };
  const blocked = () => prompted() || (dialog.isOpen === true && !ownedDialog()) || (panel?.visible && !ownedPanel());
  const promptStop = () => end(sent ? 'Game hiện hộp thoại sau khi gửi thao tác. Hãy kiểm tra trong game.' : 'Game đang mở một hộp thoại khác. Đã dừng chuyến phụ.', false, { prompted: true });
  function openRepair() {
    // The client has no unsubscribe. Keep just one inert relay per store, without retaining finished runs.
    const relayKey = Symbol.for('auto-mct.supply-repair-listeners');
    const relays = window[relayKey] ??= new WeakMap();
    relay = relays.get(store);
    if (!relay) {
      const entry = { receive: null };
      store.onChange((event, data) => entry.receive?.(event, data));
      relays.set(store, entry);
      relay = entry;
    }
    relay.receive = (event, data) => {
      if (event === 'repairInfo' && (phase === 'repair-price' || phase === 'repair-press')) repairInfo = data?.special;
      if (event === 'repairDone' && phase === 'repairing') repairDone = true;
    };
    after('repair-price');
    openedRepair = true;
    bus.emit('equip:repair-open', { npcId }); // The shop's own repair action.
  }
  function price() {
    const windows = shown(document, '.eq-repair');
    if (!ownedPanel() || windows.length !== 1 || !money(repairInfo) || repairInfo === 0) return null;
    const prices = shown(windows[0], '.eq-rp-special-price');
    const buttons = shown(windows[0], '.eq-rp-btn-special');
    const fee = tax(repairInfo);
    const total = fee === null ? null : repairInfo + fee;
    // The repair panel formats base and tax separately, e.g. "120.001+12.000".
    if (prices.length !== 1 || buttons.length !== 1 || buttons[0].disabled || !money(total)
      || text(prices[0]).replace(/\s/g, '') !== `${format(repairInfo)}+${format(fee)}`) return null;
    return { total, base: repairInfo, button: buttons[0] };
  }
  function spendRepair() {
    if (phase === 'repair-price' && repairInfo === null) return pending();
    if (phase === 'repair-price') {
      quote = price();
      if (!quote) return end('Không đọc được giá Sửa đặc biệt.');
      if (quote.total > cap) return end(`Sửa đặc biệt giá ${format(quote.total)} đồng, vượt mức ${format(cap)} đồng.`);
      after('repair-press');
      return pending();
    }
    const broken = brokenGear();
    if (!broken) return end('Chưa đọc đủ độ bền trang bị.');
    if (!broken.length) return end('Không còn trang bị bị hỏng.', true);
    if (bag.countOf(stoneId) !== 0) return end('Chưa xác nhận được túi không còn Đá Mài. Chưa sửa đồ.');
    const fresh = price();
    if (!fresh || fresh.total !== quote.total || fresh.base !== quote.base || fresh.button !== quote.button) {
      return end('Giá Sửa đặc biệt đã thay đổi. Chưa sửa đồ.');
    }
    if (!money(bag.copper) || bag.copper < fresh.total) return end('Không đủ đồng để Sửa đặc biệt.');
    pressedPrice = fresh.total;
    sent = { copper: bag.copper, total: pressedPrice };
    after('repairing');
    message = `Đang chờ xác nhận Sửa đặc biệt (${format(pressedPrice)} đồng)…`;
    fresh.button.click();
    return blocked() ? promptStop() : pending();
  }
  function spendBuy() {
    if (!Array.isArray(shop.items)) return end('Không đọc được danh sách hàng của cửa hàng.');
    // The client requests item definitions when it shows the shop. Do not mistake a loading name for a missing item.
    const entries = shop.items.map(entry => ({ entry, def: bag.def(entry.id) }));
    const counts = bagCounts(wanted);
    if (!counts || entries.some(({ def }) => !clean(def?.name))) return pending();
    while (index < list.length) {
      const { name, count } = list[index++];
      const have = counts.get(name);
      const need = count - have;
      if (need <= 0) continue;
      const matches = entries.filter(({ def }) => clean(def.name) === name);
      if (matches.length === 0) {
        notes.push(`Cửa hàng không bán ${name}.`);
        if (have === 0) unstocked = true;
        continue;
      }
      if (matches.length !== 1) return end(`Không xác định được mặt hàng ${name}.`);
      const { entry: { id, price: unit }, def } = matches[0];
      if (def.kind !== 3) return end(`${name} không phải thuốc. Đã dừng chuyến phụ.`);
      const base = unit * need;
      const fee = tax(base);
      const total = fee === null ? null : base + fee;
      if (!Number.isSafeInteger(id) || id <= 0 || !money(unit) || unit === 0 || !money(total)) return end(`Không đọc được giá ${name}.`);
      if (total > cap - spent) return end(`Mua thêm ${name} sẽ vượt mức ${format(cap)} đồng mỗi chuyến. Đã dừng.`);
      const copper = bag.copper;
      if (!money(copper) || copper < total) return end(`Không đủ đồng để mua ${name}.`);
      sent = { name, count, copper, total };
      after('buying');
      message = `Đang mua ${need} ${name}, ${format(total)} đồng…`;
      bag.buy(id, need);
      return blocked() ? promptStop() : pending();
    }
    return end(spent ? `Đã mua thuốc (${format(spent)} đồng).` : 'Không mua thêm thuốc.', true);
  }
  function confirm() {
    const broken = repairing ? brokenGear() : null;
    const count = repairing ? null : bagCounts([sent.name])?.get(sent.name);
    const received = repairing ? repairDone && broken?.length === 0 : count === sent.count;
    const delta = money(bag.copper) ? sent.copper - bag.copper : null;
    if (received && delta === sent.total) {
      spent += delta;
      sent = null;
      if (repairing) return end(`Đã sửa đồ (${format(spent)} đồng).`, true);
      after('buy-items');
      if (!ready()) return end('Nhân vật hoặc bản đồ đã thay đổi. Đã dừng chuyến phụ.');
      return spendBuy();
    }
    if ((received && delta !== null && delta !== 0) || (!repairing && count > sent.count)) {
      return end('Số lượng hoặc số đồng thay đổi khác dự kiến. Hãy kiểm tra trong game.');
    }
    return pending();
  }
  function poll() {
    renew();
    try {
      if (!tied() || !near() || game.loading || player.dead) return end('Kết nối, nhân vật hoặc bản đồ đã thay đổi.');
      if (blocked()) return promptStop();
      if (Date.now() >= deadline) return end(sent ? 'Chưa xác nhận được kết quả. Hãy kiểm tra trong game.' : 'Chờ cửa hàng hoặc thông tin mặt hàng quá lâu. Đã dừng.');
      if (sent) {
        if (bag.shop !== shop) return end('Cửa hàng đã thay đổi. Hãy kiểm tra trong game.');
        return confirm();
      }
      if (!ready()) return end('Nhân vật không còn sẵn sàng. Đã dừng chuyến phụ.');
      if (phase === 'menu') {
        if (!ownedDialog()) return pending();
        const rows = shown(dialog.listEl, '.npc-func').filter(row => text(row).replace(/^☞\s*/, '') === 'Giao dịch');
        if (rows.length !== 1 || rows[0].disabled) return end('Không tìm thấy đúng mục Giao dịch.');
        requestedShop = true;
        after('shop');
        rows[0].click();
      } else if (phase === 'shop') {
        if (!bag.shop) return pending();
        if (bag.shop.npcId !== npcId) return end('Mở nhầm cửa hàng. Đã dừng chuyến phụ.');
        shop = bag.shop;
        if (repairing) openRepair();
        else after('buy-items');
      } else {
        if (bag.shop !== shop) return end('Cửa hàng đã thay đổi. Đã dừng chuyến phụ.');
        return repairing ? spendRepair() : spendBuy();
      }
      return blocked() ? promptStop() : pending();
    } catch {
      return end(sent ? 'Không xác nhận được thao tác. Hãy kiểm tra trong game.' : 'Không thao tác được với cửa hàng.');
    }
  }
  window[key] = { id: runId, characterId, poll, stop: () => end('Đã dừng chuyến phụ.') };
  renew();
  try { game.interact(actor); }
  catch { return end('Không nói chuyện được với NPC.'); }
  return blocked() ? promptStop() : pending();
}
