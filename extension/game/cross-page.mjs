// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Waits at an open gate, like the one to the next Doanh Trại floor, until the next map loads. Standing
// still next to an open gate, H5 itself sends the one request to go through; this page sends nothing and
// presses nothing. An unexpected dialog stops it. At the known paid Thiên Quan gate it can wait for
// the player to decide and resume only once the expected next floor loads.
export function crossPage(command, origin, characterId, runId, settings = {}) {
  const key = Symbol.for('auto-mct.cross-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('Không có lượt chờ ở cổng nào.');
    if (command === 'stop') previous.stop('Đã dừng. Game có thể vẫn đưa bạn qua cổng.');
    else previous.renew();
    return previous.status();
  }
  if (command !== 'start') return report('Lệnh qua cổng không hợp lệ.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('Phiên bản game này chưa được kiểm tra với việc qua cổng.');
  }

  const { sceneId, mapName, gate, nextSceneId, nextName, manualGate = false } = settings ?? {};
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  if (!Number.isSafeInteger(sceneId) || !tile(gate?.tx) || !tile(gate?.ty) || !Number.isSafeInteger(nextSceneId)
    || typeof mapName !== 'string' || typeof nextName !== 'string' || typeof manualGate !== 'boolean') {
    return report('Cài đặt qua cổng không hợp lệ.');
  }
  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  if (!client || game?.self?.id !== characterId) return report('Hãy vào game và chờ bản đồ tải xong.');
  if (manualGate && game.loading) return { ...report('Đang chờ bản đồ sau tải xong…'), retry: true };
  if (!player || game.loading) return report('Hãy vào game và chờ bản đồ tải xong.');
  if (previous?.status().active) return report('Đang chờ ở cổng rồi.');
  if (scene.info?.id === nextSceneId) return report(`Đã ở ${nextName} rồi.`, true);
  if (scene.info?.id !== sceneId) return report(`Không ở ${mapName}.`);
  // H5 asks to go through within 1 tile. A paid Thiên Quan prompt was still visible 2 tiles away.
  const atGate = (range = 1) => Math.max(Math.abs(player.tx - gate.tx), Math.abs(player.ty - gate.ty)) <= range;

  const isVisible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const squash = text => String(text ?? '').normalize('NFC').replace(/\s+/g, '');
  const tidy = text => String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  // A visible confirm dialog, as H5's alert builds it: its text and a Xác nhận button. Returns the text.
  function prompt() {
    for (const button of document.querySelectorAll('button, [role="button"]')) {
      if (squash(button.textContent) !== squash('Xác nhận') || !isVisible(button)) continue;
      let box = button.parentElement;
      for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
        const buttons = [...box.querySelectorAll('button, [role="button"]')];
        if (squash(box.textContent) === buttons.map(b => squash(b.textContent)).join('')) continue;
        return tidy(buttons.reduce((text, b) => text.replace(tidy(b.textContent), ''), tidy(box.textContent)));
      }
      return 'Xác nhận';
    }
    return null;
  }

  const paidPrompt = 'Vào bản đồ này cần tốn một Hoa Hồng';
  if (!atGate() && !(manualGate && atGate(2) && prompt() === paidPrompt)) return report(`Không ở cổng của ${mapName}.`);
  // H5 marks each gate closed or open from the server's gate list.
  const entry = (Array.isArray(scene.info.trans) ? scene.info.trans : []).find(t => t?.x === gate.tx && t.y === gate.ty);
  if (entry?.closed !== false) return report(`Cổng sang ${nextName} chưa mở.`);

  const crossMs = 10_000;
  const loadMs = 30_000;
  const decisionMs = 90_000;
  const dismissMs = 5000;
  const leaseMs = 2000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  let message = `Đang qua cổng sang ${nextName}…`;
  let promptAt = null;
  let dismissedAt = null;
  let loadingAt = null;
  let timer;

  function stop(reason) {
    if (!active) return;
    active = false;
    message = reason;
    clearInterval(timer);
  }

  function tick() {
    const at = now();
    if (at >= expires) return stop('Bảng điều khiển đã ngắt. Đã dừng.');
    if (window.vlcm !== client || game.self?.id !== characterId) return stop('Game hoặc nhân vật đã thay đổi. Đã dừng.');
    const here = client.scene?.info?.id;
    if (here === nextSceneId && !game.loading) {
      arrived = true;
      return stop(`Đã qua ${nextName}.`);
    }
    if (Number.isSafeInteger(here) && here !== sceneId && here !== nextSceneId && !game.loading) {
      return stop(`Đã qua cổng, nhưng không tới ${nextName}.`);
    }
    if (client.scene !== scene || game.loading) {
      loadingAt ??= at;
      if (at - loadingAt >= loadMs) stop(`Bản đồ sau vẫn chưa tải xong sau ${loadMs / 1000} giây.`);
      return;
    }
    loadingAt = null;
    if (!atGate(manualGate ? 2 : 1)) return stop(`Đã rời khỏi cổng của ${mapName}.`);
    const asked = prompt();
    if (asked !== null) {
      if (!manualGate || asked !== paidPrompt) return stop(`Cổng hỏi “${asked}”. Auto MCT không trả lời để bạn tự quyết.`);
      promptAt ??= at;
      dismissedAt = null;
      if (at - promptAt >= decisionMs) return stop('Hết thời gian chờ bạn xác nhận ở cổng. Auto MCT không dùng Hoa Hồng nào.');
      message = `Hãy tự bấm Xác nhận để dùng 1 Hoa Hồng. Auto MCT sẽ dọn tiếp khi ${nextName} tải xong.`;
      return;
    }
    if (promptAt !== null) {
      dismissedAt ??= at;
      if (at - dismissedAt >= dismissMs) return stop(`Hộp thoại đã đóng mà chưa tới ${nextName}. Đã dừng.`);
      message = `Đang chờ ${nextName} tải xong…`;
      return;
    }
    if (!atGate()) return stop(`Đã rời khỏi cổng của ${mapName}.`);
    if (at - began >= crossMs) return stop(`Vẫn ở ${mapName} ${crossMs / 1000} giây sau khi tới cổng đã mở.`);
  }

  const status = () => ({ active, message, arrived });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      if (now() >= expires) stop('Bảng điều khiển đã ngắt. Đã dừng.');
      else expires = now() + leaseMs;
    },
  };
  tick();
  if (active) {
    timer = setInterval(() => {
      try { tick(); }
      catch { stop('Trạng thái cổng đã thay đổi. Đã dừng.'); }
    }, 200);
  }
  return status();
}
