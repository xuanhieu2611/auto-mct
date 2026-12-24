import { formatNumber, MARKET_ITEMS_MAX, marketProblem, normalizeMarketSettings } from '../routines/market.mjs';

const BLANK = Object.freeze({ name: '', id: null, currency: 'dong', maxPrice: 0, target: 0 });

// Shows a Mua ở gian hàng session (runner/market-session.mjs) on the Gian hàng tab: the player's list, limits, and Tự
// mua, each change saved to the session at once, and what the last pass found and bought. The choices lock while it
// runs. `show(session)` shows another account's session.
export function mountMarketPanel({ document, session }) {
  const byId = id => document.getElementById(id);
  const list = byId('market-items');
  const add = byId('market-add');
  const buy = byId('market-buy');
  const limits = byId('market-limits');
  const every = byId('market-every');
  const spent = byId('market-spent');
  const log = byId('market-log');
  const status = byId('market-status');
  const badge = byId('market-state');
  const start = byId('start-market');
  const startLabel = byId('market-start-label');
  const stop = byId('stop-market');
  const dockNote = byId('market-dock-note');
  const amounts = {
    cap: { dong: byId('market-cap-dong'), tpoint: byId('market-cap-tpoint') },
    floor: { dong: byId('market-floor-dong'), tpoint: byId('market-floor-tpoint') },
  };
  let detach = () => {};
  // One entry per card: its item as typed, which may still lack a name, and its controls.
  let cards = [];
  // The settings the controls show, as saved, so a snapshot that only brings news doesn't rewrite a field being typed in.
  let shown = '';

  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const number = input => (input.value === '' ? null : Number(input.value));
  function read() {
    return normalizeMarketSettings({
      items: cards.map(({ item, name, currency, price, target }) => ({
        ...item, name: name.value, currency: currency.value, maxPrice: number(price), target: number(target),
      })),
      buy: buy.checked,
      cap: { dong: number(amounts.cap.dong), tpoint: number(amounts.cap.tpoint) },
      floor: { dong: number(amounts.floor.dong), tpoint: number(amounts.floor.tpoint) },
      everyMinutes: number(every),
    });
  }
  const typed = ({ name }) => name.value.normalize('NFC').trim().replace(/\s+/g, ' ');
  const twice = () => cards.map(typed).find((name, at, names) => name && names.indexOf(name) !== at);
  const key = settings => JSON.stringify({ ...settings, items: settings.items.map(item => ({ ...item, id: null })) });

  function sync() {
    const busy = session.busy();
    const settings = read();
    for (const { name, currency, price, target, remove, limits: own } of cards) {
      for (const control of [name, currency, price, target, remove]) control.disabled = busy;
      for (const label of own) label.hidden = !buy.checked;
    }
    for (const control of [add, buy, every, ...Object.values(amounts.cap), ...Object.values(amounts.floor)]) control.disabled = busy;
    if (cards.length >= MARKET_ITEMS_MAX) add.disabled = true;
    limits.hidden = !buy.checked;
    const used = new Set(cards.map(({ currency }) => currency.value));
    for (const [currency, input] of [...Object.entries(amounts.cap), ...Object.entries(amounts.floor)]) {
      const label = input.closest('label');
      if (label) label.hidden = !used.has(currency);
    }
    startLabel.textContent = buy.checked ? 'Bắt đầu mua' : 'Bắt đầu xem giá';
    const again = twice();
    const problem = busy ? null : again ? `${again} có hai lần trong danh sách.` : marketProblem(settings);
    start.disabled = busy || problem !== null;
    start.hidden = busy;
    dockNote.textContent = problem ?? '';
    dockNote.hidden = !problem;
  }
  function save() {
    const settings = read();
    shown = key(settings);
    sync();
    void session.saveSettings(settings);
  }

  function field(label, input) {
    const wrap = make('label');
    wrap.append(make('span', { className: 'field-lbl', textContent: label }), input);
    return wrap;
  }
  function addCard(item) {
    const node = make('li', { className: 'mk' });
    const numeric = (value, max) => make('input', { className: 'input', type: 'number', min: '1', max: String(max), step: '1', inputMode: 'numeric', value: value ? String(value) : '' });
    const name = make('input', { className: 'input', type: 'text', maxLength: 60, value: item.name, placeholder: 'Tên đúng như trong game' });
    name.setAttribute('aria-label', 'Tên món');
    const currency = make('select', { className: 'input' });
    for (const [value, textContent] of [['dong', 'đồng'], ['tpoint', 'TPoint']]) currency.append(make('option', { value, textContent }));
    currency.value = item.currency;
    const price = numeric(item.maxPrice, 2_147_483_647);
    const target = numeric(item.target, 9999);
    const remove = make('button', { type: 'button', className: 'dq-remove', textContent: '×' });
    remove.setAttribute('aria-label', 'Bỏ món này');
    const head = make('div', { className: 'mk-head' });
    head.append(name, remove);
    const own = [field('Giá cao nhất mỗi cái', price), field('Số lượng muốn có', target)];
    const offers = make('ul', { className: 'mk-offers' });
    const note = make('p', { className: 'mk-note' });
    node.append(head, field('Mua bằng', currency), ...own, offers, note);
    const card = { item, node, name, currency, price, target, remove, limits: own, offers, note };
    for (const control of [name, currency, price, target]) {
      control.addEventListener('change', save);
      control.addEventListener('input', sync);
    }
    remove.addEventListener('click', () => {
      cards = cards.filter(other => other !== card);
      node.remove();
      save();
    });
    cards.push(card);
    list.append(node);
    return card;
  }

  function fill(settings) {
    cards = [];
    list.replaceChildren();
    for (const item of settings.items) addCard(item);
    if (!cards.length) addCard(BLANK);
    buy.checked = settings.buy;
    every.value = String(settings.everyMinutes);
    for (const [kind, inputs] of Object.entries(amounts)) {
      for (const [currency, input] of Object.entries(inputs)) input.value = settings[kind][currency] === null ? '' : String(settings[kind][currency]);
    }
  }

  function render(snap) {
    const wanted = key(snap.settings);
    if (wanted !== shown) {
      shown = wanted;
      fill(snap.settings);
    }
    const running = snap.phase !== 'off';
    status.textContent = snap.message;
    badge.hidden = !running;
    badge.dataset.mode = running ? 'on' : 'off';
    badge.textContent = running ? 'Đang chạy' : 'Tắt';
    stop.hidden = !running;
    stop.disabled = snap.phase !== 'on';
    for (const card of cards) {
      const { offers, note } = card;
      const row = snap.rows.find(entry => entry.name === typed(card));
      offers.replaceChildren(...(row?.offers ?? []).map(textContent => make('li', { textContent })));
      offers.hidden = !row?.offers.length;
      note.textContent = row?.note ?? '';
      note.hidden = !note.textContent;
    }
    log.replaceChildren(...snap.log.map(textContent => make('li', { textContent })));
    log.hidden = !snap.log.length;
    spent.textContent = `Hôm nay đã chi ${formatNumber(snap.spent.dong)} đồng, ${formatNumber(snap.spent.tpoint)} TPoint.`;
    sync();
  }

  for (const control of [buy, every, ...Object.values(amounts.cap), ...Object.values(amounts.floor)]) {
    control.addEventListener('change', save);
    control.addEventListener('input', sync);
  }
  add.addEventListener('click', () => {
    addCard(BLANK).name.focus();
    sync();
  });
  start.addEventListener('click', () => void session.start());
  stop.addEventListener('click', () => void session.stop());
  function show(next) {
    detach();
    session = next;
    shown = '';
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { show };
}
