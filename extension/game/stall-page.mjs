// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Other players' stalls through the client's own stall code (game.stall). `read` reports the bag and the balances.
// `start` runs one step, advancing only on polls:
// - search: asks for one page of the stall list by item name, as the search box does, without opening the list.
// - view: asks for one stall's goods, as opening it does, without the window, and reports the lots with that item name.
// - buy: opens that stall's window again and, only if the very same lot is there at the very same price, presses the
//   window's own buy action and its prompt's "Mua" once, in one go, so the prompt never waits on screen. Confirmed by
//   the bag gaining the lot and its price leaving the balance: TPoint by exactly the price; đồng by exactly the price
//   in one change, or by no more than it when other đồng came in along the way.
// Nothing is retried. A purchase that isn't confirmed ends the step as `uncertain`. `retry` marks a step that only has
// to wait, such as while the player has a stall window open. Buying never waits for or answers any other dialog.
export function stallPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, done: false, uncertain: false, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.stall-run');
  if (command === 'status' || command === 'stop') {
    const run = window[key];
    if (!run || run.id !== runId || run.characterId !== characterId) return report('Không còn lượt xem gian hàng này.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (command !== 'read' && command !== 'start') return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, socket } = client ?? {};
  const bag = game?.items?.store;
  const stall = game?.stall;
  const { market, other, mine, showPrompt, buyPrompt } = stall?.panels ?? {};
  const tied = () => window.vlcm === client && game?.self?.id === characterId && socket?.open === true;
  if (!tied() || game.loading || !scene?.main) return report('Chờ nhân vật vào game.', { retry: true });
  if (!bag?.slots || typeof bag.countOf !== 'function' || typeof bag.askDefs !== 'function' || typeof bag.onChange !== 'function'
    || !stall.book || typeof stall.view !== 'function' || typeof market?.hooks?.ask !== 'function'
    || typeof other?.hooks?.askBuy !== 'function' || !buyPrompt?.root || typeof socket.send !== 'function') {
    return report('Phiên bản game này chưa hỗ trợ xem gian hàng.');
  }
  const clean = value => (typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : '');
  const whole = value => Number.isSafeInteger(value) && value >= 0;
  function wallet() {
    const own = game.mall?.store?.wallet;
    return own?.known === true && whole(own.gold) && whole(own.locked) ? { gold: own.gold, total: own.gold + own.locked } : null;
  }

  if (command === 'read') {
    const names = new Map((Array.isArray(settings.names) ? settings.names : []).map(name => [clean(name), []]));
    const unknown = [];
    for (const id of new Set([...bag.slots.values()].map(item => item.id))) {
      const count = bag.countOf(id); // The client's count excludes equipped slots.
      const def = bag.def(id);
      if (!def) unknown.push(id);
      else names.get(clean(def.name))?.push({ id, count });
    }
    if (unknown.length) {
      bag.askDefs(unknown);
      return report('Đang đọc hành trang…', { retry: true });
    }
    if (!whole(bag.copper)) return report('Chưa đọc được số đồng.', { retry: true });
    return report('', { done: true, facts: { bag: Object.fromEntries(names), copper: bag.copper, tpoint: wallet()?.gold ?? null } });
  }

  if (window[key]) return report('Đang xem một gian hàng khác.', { retry: true });
  const { op } = settings;
  const openStall = () => [market, other, mine, showPrompt, buyPrompt].some(panel => panel?.visible === true);
  if (openStall()) return report('Chờ bạn đóng cửa sổ gian hàng trong game.', { retry: true });
  const { book } = stall;
  const itemName = clean(settings.name);
  // Goods where one piece is like any other: no gear (kind 2), and nothing bound, timed, or worked on.
  const plain = (item, def) => def.kind !== 2 && item.bind !== true && item.timed !== true && item.chienhon !== true
    && !item.amulet && !(item.stars?.length) && !(item.opts?.length) && !(item.gems?.length);
  const lotOf = (shop, row) => {
    const def = bag.def(row.item.id);
    return {
      owner: shop.owner, seller: clean(shop.ownerName), slot: row.item.slot, lot: row.lot, id: row.item.id,
      count: row.item.count, copper: row.copper, gold: row.gold, plain: plain(row.item, def),
    };
  };
  let before;
  let sent = null;
  let opened = false;
  let relay = null;
  let lease;
  let message = '';
  let deadline = Date.now() + 10_000;
  const pending = () => ({ active: true, message, done: false, uncertain: false, sent: sent !== null });
  function end(reason, extra = {}) {
    clearTimeout(lease);
    if (relay) relay.receive = null;
    if (window[key]?.id === runId) delete window[key];
    if (opened && other.visible) other.close(); // Its own close also drops the stall it showed.
    else if (op === 'view' && !other.visible) book.dropShop?.();
    return report(reason, { uncertain: sent !== null, ...extra });
  }
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
  };

  function pollSearch() {
    const list = book.market;
    if (list === before || !Array.isArray(list?.rows)) return pending();
    if (list.rows.length && list.page !== settings.page) return pending();
    return end('', {
      done: true, pages: whole(list.pages) ? list.pages : 0,
      stalls: list.rows.filter(row => row.id > 0 && row.id !== characterId && row.items > 0).map(row => row.id),
    });
  }

  // The answer to a view asked for here, with every item's definition in hand.
  function freshShop() {
    const { shop } = book;
    if (!shop || shop === before || shop.owner !== settings.owner || !Array.isArray(shop.rows)) return null;
    const missing = shop.rows.filter(row => !bag.def(row.item.id)).map(row => row.item.id);
    if (!missing.length) return shop;
    bag.askDefs(missing);
    return null;
  }

  function pollView() {
    const shop = freshShop();
    if (!shop) return pending();
    return end('', {
      done: true, lots: shop.rows.filter(row => clean(bag.def(row.item.id).name) === itemName).map(row => lotOf(shop, row)),
    });
  }

  const digits = node => clean(node?.textContent).replace(/\D/g, '');
  function press(row) {
    const { lot, floor } = settings;
    const tpoint = lot.gold > 0;
    const price = tpoint ? lot.gold : lot.copper;
    const purse = wallet();
    const balance = tpoint ? purse?.gold : bag.copper;
    if (!whole(balance)) return end(`Chưa đọc được số ${tpoint ? 'TPoint' : 'đồng'}.`);
    if (!whole(floor) || balance - floor < price) return end('Không đủ tiền ngoài phần giữ lại.');
    if (!(bag.freeSlots?.() > 0)) return end('Hành trang đầy, chưa mua.', { full: true });
    if (scene.main.dead === true) return end('Nhân vật đang chết, chưa mua.', { retry: true });

    // The client has no unsubscribe, so one inert relay stays per bag.
    const relayKey = Symbol.for('auto-mct.stall-bag-listeners');
    const relays = window[relayKey] ??= new WeakMap();
    relay = relays.get(bag);
    if (!relay) {
      relay = { receive: null };
      const own = relay;
      bag.onChange(event => own.receive?.(event));
      relays.set(bag, relay);
    }
    other.hooks.askBuy(row);
    const { root } = buyPrompt;
    const buttons = [...root.querySelectorAll('.st-p-ok')];
    if (buyPrompt.visible !== true || buttons.length !== 1 || digits(root.querySelector('.st-p-count')) !== String(lot.count)
      || digits(root.querySelector('.st-p-price.st-p-copper')) !== String(lot.copper)
      || digits(root.querySelector('.st-p-price.st-p-gold')) !== String(lot.gold)) {
      buyPrompt.hide?.();
      return end('Bảng mua của game khác thường. Chưa mua.', { odd: true });
    }
    const start = { count: bag.countOf(lot.id), copper: bag.copper, total: purse?.total ?? null };
    let last = { ...start };
    sent = { ...start, tpoint, price, received: false, paid: false, receivedAt: null };
    const mark = sent;
    // Each change alone, so a potion drunk or đồng picked up meanwhile doesn't blur the purchase.
    relay.receive = () => {
      const count = bag.countOf(lot.id);
      if (count - last.count === lot.count || count >= start.count + lot.count) mark.received = true;
      if (!tpoint && last.copper - bag.copper === price) mark.paid = true;
      last = { count, copper: bag.copper };
    };
    deadline = Date.now() + 10_000;
    message = 'Đã bấm mua, chờ game xác nhận…';
    buttons[0].click();
    return pending();
  }

  function confirm() {
    relay.receive();
    if (sent.tpoint) {
      const total = wallet()?.total;
      const paid = whole(total) && whole(sent.total) ? sent.total - total : 0;
      if (paid > sent.price) return end('TPoint giảm nhiều hơn giá. Hãy kiểm tra trong game.');
      sent.paid = paid === sent.price;
    }
    if (!sent.received) return pending();
    sent.receivedAt ??= Date.now();
    // Đồng picked up in the same change hides the exact price; after a moment, no more than the price gone is enough.
    if (!sent.paid && !sent.tpoint && Date.now() - sent.receivedAt >= 2000) {
      if (sent.copper - bag.copper > sent.price) return end('Đồng giảm nhiều hơn giá. Hãy kiểm tra trong game.');
      sent.paid = true;
    }
    if (!sent.paid) return pending();
    sent = null;
    return end('', { done: true });
  }

  function pollBuy() {
    if (sent) return confirm();
    if (other.visible !== true) return end('Cửa sổ gian hàng đã đóng. Chưa mua.', { retry: true });
    const shop = freshShop();
    if (!shop) return pending();
    const { lot } = settings;
    const rows = shop.rows.filter(row => row.lot === lot.lot && row.item.slot === lot.slot);
    const found = rows.length === 1 && clean(bag.def(rows[0].item.id).name) === itemName ? lotOf(shop, rows[0]) : null;
    if (!found?.plain || ['id', 'count', 'copper', 'gold'].some(field => found[field] !== lot[field])) {
      return end('Món này đã được bán hoặc đổi giá.', { gone: true });
    }
    return press(rows[0]);
  }

  const step = { search: pollSearch, view: pollView, buy: pollBuy }[op];
  function poll() {
    renew();
    try {
      if (!tied()) return end('Mất kết nối hoặc nhân vật đã thay đổi.');
      if (Date.now() >= deadline) {
        return end(sent ? 'Game chưa xác nhận đã mua. Hãy kiểm tra hành trang trong game.' : 'Gian hàng không trả lời.', { retry: !sent });
      }
      return step();
    } catch {
      return end(sent ? 'Không xác nhận được đã mua. Hãy kiểm tra hành trang trong game.' : 'Không đọc được gian hàng.');
    }
  }

  const id32 = value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff;
  if (op === 'search') {
    if (typeof settings.key !== 'string' || !settings.key || !id32(settings.page) || settings.page > 0x7fff) return report('Yêu cầu tìm không hợp lệ.');
    before = book.market;
    message = `Đang tìm “${settings.key}”, trang ${settings.page}…`;
    market.hooks.ask(settings.page, 1, settings.key); // 1: by item name. The client spaces these itself.
  } else if (op === 'view') {
    if (!id32(settings.owner) || !itemName) return report('Yêu cầu xem không hợp lệ.');
    // No faster than the client opens stalls.
    const lastKey = Symbol.for('auto-mct.stall-viewed-at');
    if (performance.now() - (window[lastKey] ?? -Infinity) < 320) return report('', { retry: true });
    window[lastKey] = performance.now();
    before = book.shop;
    message = 'Đang xem gian hàng…';
    socket.send(2123, writer => { writer.i32(settings.owner); }); // The client's own C.StallView.
  } else if (op === 'buy') {
    const { lot } = settings;
    const priced = (lot?.copper > 0) !== (lot?.gold > 0) && whole(lot?.copper) && whole(lot?.gold);
    if (!priced || lot.owner !== settings.owner || !id32(lot.owner) || !id32(lot.id) || !id32(lot.count) || !whole(lot.slot) || !whole(lot.lot)
      || !itemName || lot.owner === characterId) return report('Yêu cầu mua không hợp lệ.');
    message = 'Đang mở lại gian hàng để mua…';
    opened = true;
    before = book.shop;
    stall.view(lot.owner);
  } else return report('Lệnh không hợp lệ.');
  window[key] = { id: runId, characterId, poll, stop: () => end('Đã dừng.') };
  renew();
  return pending();
}
