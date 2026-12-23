// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Waits at an open gate, like the one to the next Doanh Trại floor, until the next map loads. Standing
// still next to an open gate, H5 itself sends the one request to go through; this page sends nothing.
// An unexpected dialog stops it. At a paid Thiên Quan gate, as the user approved, it presses Xác nhận
// once on the exact 1 Hoa Hồng prompt, then waits for the expected next stage. It never presses again.
// The game can move the character off that gate just before the prompt shows, so it waits a few seconds for it there.
// A Mê Cung gate (`maze`) can lead up, back, or to the secret room, so it waits for any map load after the one the
// runner saw (`fromSeq`, the client's load count) and reports `arrived`; the runner reads where. It answers no
// prompt there, and stops if the character dies.
// A character off the gate, with nothing asked or pressed, is reported `stuck`, so the runner may walk to it again.
// So is a Mê Cung gate that did nothing: the runner may try the other normal gate, or the secret room's one gate again.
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

  const { sceneId, mapName, gate, paidGate = false, maze = false, fromSeq } = settings ?? {};
  const { nextSceneId, nextName = maze ? 'bản đồ sau' : undefined } = settings ?? {};
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  if (!Number.isSafeInteger(sceneId) || !tile(gate?.tx) || !tile(gate?.ty) || typeof mapName !== 'string'
    || typeof nextName !== 'string' || typeof paidGate !== 'boolean' || typeof maze !== 'boolean'
    || (maze ? paidGate || nextSceneId !== undefined || !Number.isSafeInteger(fromSeq) : !Number.isSafeInteger(nextSceneId))) {
    return report('Cài đặt qua cổng không hợp lệ.');
  }
  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  if (!client || game?.self?.id !== characterId) return report('Hãy vào game và chờ bản đồ tải xong.');
  if (game.loading) return { ...report(`Đang chờ ${nextName} tải xong…`), retry: true };
  if (!player || game.loading) return report('Hãy vào game và chờ bản đồ tải xong.');
  if (previous?.status().active) return report('Đang chờ ở cổng rồi.');
  // A map loaded since the runner looked: the walk already took the character through.
  const loaded = () => maze && game.loadSeq !== fromSeq;
  if (loaded()) return report(`Đã qua cổng của ${mapName}.`, true);
  if (!maze && scene.info?.id === nextSceneId) return report(`Đã ở ${nextName} rồi.`, true);
  if (scene.info?.id !== sceneId) return report(`Không ở ${mapName}.`);
  if (maze && player.dead) return report('Nhân vật đã chết. Đã dừng.');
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

  // The paid prompt, and nothing else: a visible box whose whole text is the cost and its two buttons.
  // Returns its Xác nhận button.
  const paidPrompt = 'Vào bản đồ này cần tốn một Hoa Hồng';
  function paidConfirm() {
    for (const button of document.querySelectorAll('button, [role="button"]')) {
      if (squash(button.textContent) !== squash('Xác nhận') || !isVisible(button)) continue;
      let box = button.parentElement;
      for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
        const text = squash(box.textContent);
        if (!text.includes(squash(paidPrompt))) continue;
        const buttons = [...box.querySelectorAll('button, [role="button"]')].filter(isVisible).map(b => squash(b.textContent));
        const exact = text === squash(`${paidPrompt}Xác nhậnHủy bỏ`) && buttons.length === 2 && buttons.includes(squash('Hủy bỏ'));
        if (exact && isVisible(box)) return button;
        break;
      }
    }
    return null;
  }

  const unanswered = asked => `Cổng hỏi “${asked}”. Auto MCT không trả lời để bạn tự quyết.`;
  if (!atGate() && !paidGate) {
    const asked = prompt();
    return asked === null ? { ...report(`Không ở cổng của ${mapName}.`), stuck: true } : report(unanswered(asked));
  }
  // H5 marks each gate closed or open from the server's gate list. A Mê Cung gate is open unless that list
  // closes it, as Autonhalam reads it, since its floors open without a fight.
  const gateOpen = () => {
    const entry = (Array.isArray(scene.info.trans) ? scene.info.trans : []).find(t => t?.x === gate.tx && t.y === gate.ty);
    return maze ? !!entry && entry.closed !== true : entry?.closed === false;
  };
  if (!gateOpen()) return report(maze ? `Cổng ở (${gate.tx}, ${gate.ty}) của ${mapName} chưa mở.` : `Cổng sang ${nextName} chưa mở.`);

  const crossMs = 10_000;
  const awayMs = 3000;
  const loadMs = 30_000;
  const arriveMs = 15_000;
  const dismissMs = 5000;
  const leaseMs = 2000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  let message = maze ? `Đang qua cổng của ${mapName}…` : `Đang qua cổng sang ${nextName}…`;
  let confirmedAt = null;
  let loadingAt = null;
  let awayAt = null;
  let stuckAt = false;
  let timer;

  function stop(reason, gateStuck = false) {
    if (!active) return;
    active = false;
    message = reason;
    stuckAt = gateStuck;
    clearInterval(timer);
  }

  function tick() {
    const at = now();
    if (at >= expires) return stop('Bảng điều khiển đã ngắt. Đã dừng.');
    if (window.vlcm !== client || game.self?.id !== characterId) return stop('Game hoặc nhân vật đã thay đổi. Đã dừng.');
    const here = client.scene?.info?.id;
    if (maze && loaded() && !game.loading && Number.isSafeInteger(here)) {
      arrived = true;
      return stop(`Đã qua cổng của ${mapName}.`);
    }
    if (maze && !loaded() && client.scene?.main?.dead) return stop('Nhân vật đã chết. Đã dừng.');
    if (!maze && here === nextSceneId && !game.loading) {
      arrived = true;
      return stop(`Đã qua ${nextName}.`);
    }
    if (!maze && Number.isSafeInteger(here) && here !== sceneId && here !== nextSceneId && !game.loading) {
      return stop(`Đã qua cổng, nhưng không tới ${nextName}.`);
    }
    if (client.scene !== scene || game.loading || loaded()) {
      loadingAt ??= at;
      if (at - loadingAt >= loadMs) stop(`Bản đồ sau vẫn chưa tải xong sau ${loadMs / 1000} giây.`);
      return;
    }
    loadingAt = null;
    const asked = prompt();
    if (confirmedAt !== null) {
      // The prompt can take a moment to close. One that stays, or comes back, is left to the player.
      if (asked !== null && at - confirmedAt >= dismissMs) {
        return stop(`Cổng vẫn hỏi “${asked}” sau khi đã xác nhận. Không xác nhận lại.`);
      }
      if (at - confirmedAt >= arriveMs) {
        return stop(`Đã xác nhận dùng 1 Hoa Hồng, nhưng sau ${arriveMs / 1000} giây vẫn chưa tới ${nextName}. Không xác nhận lại.`);
      }
      message = `Đã dùng 1 Hoa Hồng. Đang chờ ${nextName} tải xong…`;
      return;
    }
    if (asked !== null && !(paidGate && asked === paidPrompt)) return stop(unanswered(asked));
    // The paid prompt is only answered within 2 tiles of the gate.
    if (asked !== null && atGate(2)) {
      const button = paidConfirm();
      if (!button) return stop(`Hộp thoại “${asked}” có nút lạ. Auto MCT không trả lời để bạn tự quyết.`);
      if (!gateOpen()) return stop(`Cổng sang ${nextName} không còn mở. Không xác nhận.`);
      confirmedAt = at;
      message = `Đã dùng 1 Hoa Hồng. Đang chờ ${nextName} tải xong…`;
      button.click();
      return;
    }
    if (!atGate()) {
      awayAt ??= at;
      if (!paidGate || at - awayAt >= awayMs) stop(`Không ở cổng của ${mapName}.`, true);
      return;
    }
    awayAt = null;
    if (at - began >= crossMs) return stop(`Vẫn ở ${mapName} ${crossMs / 1000} giây sau khi tới cổng đã mở.`, maze);
  }

  const status = () => ({ active, message, arrived, ...(stuckAt && { stuck: true }) });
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
