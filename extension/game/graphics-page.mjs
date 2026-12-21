// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Đồ họa nhẹ through the game's own settings store (`game.settings`, its `settings` plugin). Each value is set with
// `set(name, value, true)`, whose third argument skips the settings packet, so it holds in this game window only and
// a reload brings back the player's own values from the server. See docs/findings/game-client.md#low-graphics.
// - apply: sets each low value the store has and allows, remembering the value it replaced, and reports what it set
//   (`applied`) and what it left (`skipped`, each { name, reason }). It runs again harmlessly. While held, a value the
//   server pushes, such as after a reconnect, becomes the new original and the low value goes back on; a value the
//   player changes themselves is theirs, and apply leaves it until the page reloads or the switch goes off and on.
// - restore: puts back each remembered original whose low value is still there, and lets go of everything.
// Độ nét hình ảnh (`renderScale`) is never set: changing it makes the game save its Trợ chiến Hiển thị quality to the
// server. Nothing here sends anything, presses anything, or touches sound.
export function graphicsPage(command, origin, characterId) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  if (!['apply', 'restore'].includes(command)) return report('Lệnh không hợp lệ.');
  const key = Symbol.for('auto-mct.low-graphics');
  const LOW = [['fpsCap', 30], ['effects', 0], ['hidePlayers', 1], ['hideNames', 1], ['hideMonsterNames', 1], ['noShake', 1]];
  const LABELS = {
    fpsCap: 'Giới hạn khung hình', effects: 'Hiệu ứng chiêu thức', hidePlayers: 'Ẩn hình ảnh người chơi khác',
    hideNames: 'Ẩn tên của người chơi khác', hideMonsterNames: 'Ẩn tên quái', noShake: 'Tắt rung màn hình',
    renderScale: 'Độ nét hình ảnh',
  };
  const REASONS = {
    server: 'game sẽ lưu lên máy chủ', unknown: 'game không có', value: 'game không cho giá trị này',
    player: 'bạn đã tự đổi', failed: 'game không nhận',
  };

  function release(state) {
    state.bus.off('settings:changed', state.onChange);
    if (window[key] === state) delete window[key];
  }

  if (command === 'restore') {
    const state = window[key];
    if (!state) return report('Không có cài đặt đồ họa nào cần trả lại.', { restored: [] });
    const restored = [];
    for (const [name, { original, low }] of state.held) {
      if (state.store.get(name) !== low || original === low) continue;
      state.writing = true;
      try {
        if (state.store.set(name, original, true) === true) restored.push(name);
      } finally {
        state.writing = false;
      }
    }
    release(state);
    return report('Đã trả lại cài đặt đồ họa cũ.', { restored });
  }

  const client = window.vlcm;
  const { game, bus } = client ?? {};
  const store = game?.settings;
  if (!client || game?.self?.id !== characterId) return report('Hãy vào game rồi thử lại.');
  if (typeof store?.get !== 'function' || typeof store.set !== 'function' || typeof store.byName?.get !== 'function'
    || typeof bus?.on !== 'function' || typeof bus.off !== 'function') {
    return report('Phiên bản game này không cho đổi đồ họa.');
  }

  let state = window[key];
  if (state && state.store !== store) {
    release(state);
    state = null;
  }
  if (!state) {
    state = { store, bus, held: new Map(), released: new Set(), writing: false, onChange: null };
    const own = state;
    const write = (name, value) => {
      own.writing = true;
      try {
        return own.store.set(name, value, true) === true && own.store.get(name) === value;
      } finally {
        own.writing = false;
      }
    };
    own.write = write;
    own.onChange = (change) => {
      const entry = own.held.get(change?.key);
      if (own.writing || !entry || window[key] !== own) return;
      if (!change.server) {
        own.held.delete(change.key);
        own.released.add(change.key);
        return;
      }
      entry.original = change.value;
      // After the game's other listeners have heard the server's value, so none of them hears it out of order.
      if (change.value !== entry.low) {
        setTimeout(() => {
          if (window[key] === own && own.held.get(change.key) === entry && own.store.get(change.key) !== entry.low) write(change.key, entry.low);
        }, 0);
      }
    };
    bus.on('settings:changed', own.onChange);
    window[key] = own;
  }

  const applied = [];
  const skipped = [{ name: 'renderScale', reason: 'server' }];
  for (const [name, low] of LOW) {
    if (state.released.has(name)) {
      skipped.push({ name, reason: 'player' });
      continue;
    }
    const config = store.byName.get(name);
    if (!config) {
      skipped.push({ name, reason: 'unknown' });
      continue;
    }
    if (config.locked || !Array.isArray(config.values) || !config.values.includes(low)) {
      skipped.push({ name, reason: 'value' });
      continue;
    }
    const current = store.get(name);
    const entry = state.held.get(name);
    if (current !== low && !state.write(name, low)) {
      skipped.push({ name, reason: 'failed' });
      continue;
    }
    if (!entry) state.held.set(name, { original: current, low });
    applied.push(name);
  }
  const left = skipped.map(({ name, reason }) => `${LABELS[name] ?? name} (${REASONS[reason]})`).join(', ');
  return report(`Đồ họa nhẹ đang bật. Không đổi: ${left}.`, { applied, skipped });
}
