import {
  comparable, CURRENCIES, formatNumber, nextLot, normalizeMarketSettings, marketProblem, offerText, searchKey, spentToday,
} from '../routines/market.mjs';

// Where the player's choices and each character's spending today are saved, in the account's own `storage.local`.
const SETTINGS_KEY = 'marketSettings';
const SPENT_KEY = 'marketSpent';
// Overridable by tests. A failed pass, such as while the game reconnects, is tried again after `retry`.
const TIMING = Object.freeze({ poll: 300, retry: 30_000, wait: 1000, minute: 60_000, lease: 2000 });
// A step that only has to wait, such as while the player has a stall open, is asked again this many times, `wait` apart.
const STEP_TRIES = 60;
// One page lists 10 stalls. Past this many the rest of a name's stalls are left out, and the item's note says so.
const PAGES_MAX = 20;
const OFFERS_SHOWN = 3;
const LOG_MAX = 30;

// This pass can't go on, but the next one may.
class PassFailed extends Error {}
class Stopped extends Error {}

// One account's Mua ở gian hàng, apart from any panel. Each pass looks every listed item up in the other players'
// stalls, keeps the cheapest offers for the panel, and, with the player's Tự mua on, buys from the lowest price per
// piece up, one lot at a time, until the count is reached or a limit is. Then it waits and looks again, until Dừng.
// `staller` runs the stall page. The day's spending is saved before each purchase is sent. A purchase the game
// doesn't confirm ends the run for the player to look, and is never tried again.
// It doesn't move the character, so it runs beside Tự Đánh, Tự PK, and Phó bản. `holder()` names a routine
// that spends too, or null: it waits for that one, since both confirm spending by the same balances. `spending()`
// says whether any other action that spends still waits for the game.
// The snapshot has `phase`, `message`, `settings`, `rows` (per item: name, note, offers), `spent` today, `log` of what was
// bought, and `alert`, { id, message }, whose new ID is news for a player who looks elsewhere.
export function createMarketSession({ staller, storage, holder = () => null, spending = () => false, now = () => Date.now(), timing = {} }) {
  const T = { ...TIMING, ...timing };
  const listeners = new Set();
  let snap = {
    phase: 'off', message: '', settings: normalizeMarketSettings(null), rows: [], spent: { dong: 0, tpoint: 0 }, log: [], alert: null,
  };
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let saved = false;
  const loaded = Promise.resolve().then(() => storage.get(SETTINGS_KEY)).then(({ [SETTINGS_KEY]: settings }) => {
    if (!saved) notify({ settings: normalizeMarketSettings(settings) });
  }, () => {});
  let session = null;
  let alerts = 0;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function finish(s, message, alerting = false) {
    if (session !== s) return;
    session = null;
    notify({ phase: 'off', message, ...(alerting && { alert: { id: ++alerts, message } }) });
  }
  const say = (s, message) => { if (session === s && !s.stopping && message && message !== snap.message) notify({ message }); };

  // Waits in short steps, so Dừng ends it at once.
  async function nap(s, ms) {
    for (let left = ms; left > 0; left -= T.wait) {
      if (s.stopping) throw new Stopped();
      await pause(Math.min(left, T.wait));
    }
    if (s.stopping) throw new Stopped();
  }
  async function untilFree(s) {
    for (;;) {
      if (s.stopping) throw new Stopped();
      const name = holder();
      if (!name) return;
      say(s, `Chờ ${name} xong…`);
      await nap(s, T.wait);
    }
  }

  // One stall page step to its end. Dừng halts it, except while a purchase already sent waits for the game's answer.
  async function step(s, settings) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) throw new Stopped();
      let result = await staller.command(s.target, s.id, 'start', settings);
      let sent = false;
      while (result.active) {
        sent ||= result.sent === true;
        if (settings.op !== 'view') say(s, result.message);
        await pause(T.poll);
        if (s.stopping && !result.sent) {
          await staller.command(s.target, s.id, 'stop').catch(() => pause(T.lease));
          throw new Stopped();
        }
        try {
          result = await staller.command(s.target, s.id, 'status');
        } catch (error) {
          if (settings.op !== 'buy') throw error;
          // The page went away under a purchase: nothing says whether it was sent.
          return { done: false, uncertain: true, message: 'Mất liên lạc với game khi đang mua. Hãy kiểm tra hành trang trong game.' };
        }
      }
      // The page forgot a purchase it had sent, such as after this side fell silent for too long.
      if (sent && !result.done) return { ...result, uncertain: true };
      if (result.done || result.uncertain || !result.retry || tries >= STEP_TRIES) return result;
      if (result.message) say(s, result.message);
      // A purchase isn't sent again by itself: the lot is looked at afresh in the next pass.
      if (settings.op === 'buy') return result;
      await nap(s, result.message ? T.wait : T.poll);
    }
  }

  async function facts(s) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) throw new Stopped();
      const result = await staller.command(s.target, '', 'read', { names: s.settings.items.map(item => item.name) });
      if (result.facts) return result.facts;
      if (!result.retry || tries >= 20) throw new PassFailed(result.message);
      await nap(s, T.wait);
    }
  }

  // Every lot with the item's name in the stalls found by it.
  async function collect(s, item) {
    const lots = [];
    const seen = new Set();
    let pages = 1;
    let missed = 0;
    for (let page = 1; page <= Math.min(pages, PAGES_MAX); page++) {
      const found = await step(s, { op: 'search', key: searchKey(item.name), page });
      if (!found.done) throw new PassFailed(found.message);
      ({ pages } = found);
      for (const owner of found.stalls) {
        if (seen.has(owner)) continue;
        seen.add(owner);
        await untilFree(s);
        say(s, `${item.name}: đang xem gian hàng thứ ${seen.size}…`);
        const shop = await step(s, { op: 'view', owner, name: item.name });
        // A stall that closed meanwhile doesn't answer; the others still count.
        if (shop.done) lots.push(...shop.lots);
        else if (shop.retry) missed++;
        else throw new PassFailed(shop.message);
      }
    }
    if (seen.size && missed === seen.size) throw new PassFailed('Không gian hàng nào trả lời.');
    return { lots, more: pages > PAGES_MAX, missed };
  }

  const held = (known, item) => (known.bag[item.name] ?? []).filter(({ id }) => item.id === null || id === item.id)
    .reduce((sum, { count }) => sum + count, 0);

  // The day's spending is per character, since one browser can play several.
  async function readSpent(s) {
    const { [SPENT_KEY]: all } = await storage.get(SPENT_KEY);
    const spent = spentToday(all?.[s.characterId], now());
    notify({ spent });
    return spent;
  }
  async function addSpent(s, currency, amount) {
    const { [SPENT_KEY]: all } = await storage.get(SPENT_KEY);
    const spent = spentToday(all?.[s.characterId], now());
    spent[currency] = Math.max(0, spent[currency] + amount);
    await storage.set({ [SPENT_KEY]: { ...all, [s.characterId]: spent } });
    notify({ spent });
  }

  // Buys one item's lots from the cheapest up. Returns why it bought no more.
  async function buyFrom(s, item, lots) {
    let left = lots;
    for (;;) {
      await untilFree(s);
      for (let tries = 0; spending(); tries++) {
        if (tries >= 15) return 'Một chức năng khác đang chờ game xác nhận, lần sau mua tiếp.';
        await nap(s, T.wait);
      }
      const known = await facts(s);
      const { currency } = item;
      const { price: field, label } = CURRENCIES[currency];
      const balance = currency === 'tpoint' ? known.tpoint : known[field];
      if (balance === null) return `Chưa đọc được số ${label}.`;
      const spent = await readSpent(s);
      const next = nextLot(item, left, {
        have: held(known, item), balance, spent: spent[currency], cap: s.settings.cap[currency], floor: s.settings.floor[currency],
      });
      if (!next.lot) return next.reason;
      const { lot, price } = next;
      if (s.stopping) throw new Stopped();
      if (holder()) continue;
      left = left.filter(other => other !== lot);
      say(s, `Đang mua ${formatNumber(lot.count)} ${item.name}, ${formatNumber(price)} ${label}…`);
      await addSpent(s, currency, price);
      let result;
      try {
        result = await step(s, { op: 'buy', owner: lot.owner, name: item.name, lot, floor: s.settings.floor[currency] });
      } catch (error) {
        // `step` throws only before the purchase could have been sent.
        await addSpent(s, currency, -price);
        throw error;
      }
      if (result.done) {
        const line = `${new Date(now()).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} · ${item.name} · ${offerText(lot, currency)}`;
        notify({ log: [line, ...snap.log].slice(0, LOG_MAX) });
        continue;
      }
      // An uncertain purchase still counts against the day.
      if (result.uncertain) return { uncertain: `${item.name}: ${result.message} Đã dừng mua.` };
      await addSpent(s, currency, -price);
      if (result.gone) continue;
      return result.message;
    }
  }

  function showItem(index, patch) {
    notify({ rows: snap.rows.map((row, at) => (at === index ? { ...row, ...patch } : row)) });
  }

  async function pass(s) {
    const { target, message } = await staller.prepare();
    if (s.stopping) throw new Stopped();
    if (!target) throw new PassFailed(message);
    if (s.characterId !== null && target.characterId !== s.characterId) return { ended: 'Đã đổi nhân vật nên dừng.' };
    s.target = target;
    s.characterId = target.characterId;
    await readSpent(s);
    for (let index = 0; index < s.settings.items.length; index++) {
      await untilFree(s);
      let item = s.settings.items[index];
      const { buy } = s.settings;
      if (buy && held(await facts(s), item) >= item.target) {
        showItem(index, { note: 'Đã đủ số lượng.' });
        continue;
      }
      const { lots, more, missed } = await collect(s, item);
      const ids = new Set(lots.map(lot => lot.id));
      // The name's one item is remembered by its exact ID, so another with the same name is never bought for it.
      if (item.id === null && ids.size === 1) {
        item = { ...item, id: [...ids][0] };
        s.settings = { ...s.settings, items: s.settings.items.map((other, at) => (at === index ? item : other)) };
        notify({ settings: s.settings });
        await storage.set({ [SETTINGS_KEY]: s.settings });
      }
      const offers = comparable(item, lots);
      const notes = [];
      if (missed) notes.push(`${missed} gian hàng không trả lời.`);
      if (more) notes.push(`Chỉ xem ${PAGES_MAX} trang đầu.`);
      const show = note => showItem(index, {
        offers: offers.slice(0, OFFERS_SHOWN).map(lot => offerText(lot, item.currency)), note: [note, ...notes].filter(Boolean).join(' '),
      });
      if (!offers.length) {
        show(lots.length ? `Có bán nhưng không có lô nào chỉ tính bằng ${CURRENCIES[item.currency].label}.` : 'Không có gian hàng nào bán.');
        continue;
      }
      if (item.id === null) {
        show('Có nhiều loại cùng tên này nên không tự mua.');
        continue;
      }
      show(buy ? '' : `${offers.length} lô đang bán.`);
      if (!buy) continue;
      const outcome = await buyFrom(s, item, offers);
      if (outcome.uncertain) {
        show(outcome.uncertain);
        return { ended: outcome.uncertain, alerting: true };
      }
      show(outcome);
    }
    return {};
  }

  async function run(s) {
    for (;;) {
      let wait = s.settings.everyMinutes * T.minute;
      let news;
      try {
        const { ended, alerting } = await pass(s);
        if (ended) return finish(s, ended, alerting);
        news = `Đã xem xong. Xem lại sau ${s.settings.everyMinutes} phút.`;
      } catch (error) {
        if (error instanceof Stopped) throw error;
        // The connection, the page, or the game tab went away; the next pass finds them again.
        if (s.target) await staller.command(s.target, s.id, 'stop').catch(() => {});
        wait = T.retry;
        news = `${error instanceof PassFailed && error.message ? error.message : 'Chưa đọc được game.'} Sẽ thử lại sau 30 giây.`;
      }
      say(s, news);
      await nap(s, wait);
    }
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy: () => session !== null,
    // Saves the player's choices, except while a run uses them. A renamed item forgets the ID its old name had.
    async saveSettings(settings) {
      if (session) return;
      saved = true;
      const next = normalizeMarketSettings(settings);
      const ids = new Map(snap.settings.items.map(item => [item.name, item.id]));
      next.items = next.items.map(item => ({ ...item, id: ids.get(item.name) ?? null }));
      notify({ settings: next });
      await storage.set({ [SETTINGS_KEY]: next });
    },
    async start() {
      if (session) return;
      const s = { id: crypto.randomUUID(), stopping: false, target: null, characterId: null, settings: null };
      session = s;
      notify({ phase: 'on', message: 'Đang kiểm tra game…', rows: [] });
      await loaded;
      if (s.stopping) return finish(s, 'Đã dừng.');
      s.settings = snap.settings;
      const problem = marketProblem(s.settings);
      if (problem) return finish(s, problem);
      notify({ rows: s.settings.items.map(({ name }) => ({ name, note: '', offers: [] })) });
      try {
        await run(s);
      } catch {
        finish(s, 'Đã dừng.');
      }
    },
    // A purchase already sent still waits for the game's answer, at most 10 seconds.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      notify({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
