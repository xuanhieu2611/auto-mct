import { serverDay } from './assassin.mjs';

// Mua ở gian hàng: what the player lists, and which stall lot to buy next. Pure.
// A lot is what a stall sells as one piece, whole: { owner, seller, slot, lot, id, count, copper, gold, plain }, with its
// whole price in đồng (`copper`) and TPoint (`gold`).
export const MARKET_ITEMS_MAX = 10;
// The client's own prices are 32-bit.
const PRICE_MAX = 2_147_483_647;
const COUNT_MAX = 9999;
// The game's search box holds 12 half-width characters, a letter past U+00FF counting two.
const KEY_WIDTH = 12;

export const CURRENCIES = Object.freeze({
  dong: { label: 'đồng', price: 'copper', other: 'gold' },
  tpoint: { label: 'TPoint', price: 'gold', other: 'copper' },
});

const clean = value => (typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : '');
const whole = (value, max) => (Number.isSafeInteger(value) && value > 0 && value <= max ? value : 0);
// A limit that may be empty: null until the player sets it, and 0 counts as set.
const limit = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// The saved settings, with only known fields. `id` is the item's exact ID once a pass has found it by name.
export function normalizeMarketSettings(saved) {
  const from = saved !== null && typeof saved === 'object' ? saved : {};
  const names = new Set();
  const items = [];
  for (const item of Array.isArray(from.items) ? from.items : []) {
    const name = clean(item?.name).slice(0, 60);
    if (!name || names.has(name) || items.length >= MARKET_ITEMS_MAX) continue;
    names.add(name);
    items.push({
      name, id: whole(item.id, PRICE_MAX) || null,
      currency: Object.hasOwn(CURRENCIES, item.currency ?? '') ? item.currency : 'dong',
      maxPrice: whole(item.maxPrice, PRICE_MAX), target: whole(item.target, COUNT_MAX),
    });
  }
  const both = value => ({ dong: limit(value?.dong), tpoint: limit(value?.tpoint) });
  const every = from.everyMinutes;
  return {
    items, buy: from.buy === true, cap: both(from.cap), floor: both(from.floor),
    everyMinutes: Number.isSafeInteger(every) && every >= 1 && every <= 120 ? every : 5,
  };
}

// Why these settings can't start, or null. Only looking at prices needs just names.
export function marketProblem({ items, buy, cap, floor }) {
  if (!items.length) return 'Thêm ít nhất một món.';
  if (!buy) return null;
  for (const { name, currency, maxPrice, target } of items) {
    if (!maxPrice) return `Nhập giá cao nhất mỗi cái cho ${name}.`;
    if (!target) return `Nhập số lượng muốn có của ${name}.`;
    const { label } = CURRENCIES[currency];
    if (!cap[currency]) return `Nhập mức chi tối đa mỗi ngày bằng ${label}.`;
    if (floor[currency] === null) return `Nhập số ${label} luôn giữ lại, 0 nếu không cần.`;
  }
  return null;
}

// What the game's search box would hold for this name. The server finds names that contain it.
export function searchKey(name) {
  let width = 0;
  let key = '';
  for (const letter of clean(name)) {
    width += letter.codePointAt(0) > 255 ? 2 : 1;
    if (width > KEY_WIDTH) break;
    key += letter;
  }
  return key.trim();
}

// A lot's price in one currency, or null when it asks for both, neither, or something unreadable.
export function lotPrice(lot, currency) {
  const { price, other } = CURRENCIES[currency];
  return whole(lot[price], PRICE_MAX) && lot[other] === 0 ? lot[price] : null;
}

// Cheaper per piece first; at the same price, the larger lot. Multiplying keeps it exact.
const cheaper = currency => (a, b) => lotPrice(a, currency) * b.count - lotPrice(b, currency) * a.count || b.count - a.count;

// The lots of one item that can be compared: its ID, plain, and priced in its currency only, cheapest first.
export function comparable(item, lots) {
  return lots
    .filter(lot => lot.plain === true && whole(lot.count, COUNT_MAX) && (item.id === null || lot.id === item.id) && lotPrice(lot, item.currency) !== null)
    .sort(cheaper(item.currency));
}

// The next lot to buy, as { lot, price }, or { reason } when none may be bought. `have` is how many are in the bag,
// `balance` what the character has of the item's currency, and `spent` what was spent of it today. Lots are sold
// whole, so one over the count still wanted or over what may be spent is passed over for the next cheapest.
export function nextLot(item, lots, { have, balance, spent, cap, floor }) {
  const wanted = item.target - have;
  if (wanted <= 0) return { reason: 'Đã đủ số lượng.' };
  const offers = comparable(item, lots);
  if (!offers.length) return { reason: 'Không có gian hàng nào bán.' };
  let reason = 'Giá đang bán cao hơn mức của bạn.';
  for (const lot of offers) {
    const price = lotPrice(lot, item.currency);
    if (price > item.maxPrice * lot.count) break;
    if (lot.count > wanted) reason = `Chỉ còn lô nhiều hơn ${wanted} cái đang cần.`;
    else if (price > cap - spent) reason = 'Đã tới mức chi hôm nay.';
    else if (price > balance - floor) reason = `Không đủ ${CURRENCIES[item.currency].label} ngoài phần giữ lại.`;
    else return { lot, price };
  }
  return { reason };
}

// Today's spending from the saved record { day, dong, tpoint }, starting over on the game's next day.
export function spentToday(record, now) {
  const day = serverDay(now);
  const amount = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  return record?.day === day ? { day, dong: amount(record.dong), tpoint: amount(record.tpoint) } : { day, dong: 0, tpoint: 0 };
}

export const formatNumber = value => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

// One offer for the player: "12,5 đồng/cái · 20 cái · 250 đồng · Người bán".
export function offerText(lot, currency) {
  const { label } = CURRENCIES[currency];
  const price = lotPrice(lot, currency);
  return `${formatNumber(price / lot.count)} ${label}/cái · ${formatNumber(lot.count)} cái · ${formatNumber(price)} ${label} · ${lot.seller}`;
}
