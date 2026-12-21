// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Leaves a cleared phó bản through its gate. Standing on the gate, the server asks "Đồng ý rời khỏi
// bản đồ?" in a Xác nhận / Hủy bỏ dialog, and the client's auto-travel gives up waiting to cross.
// This presses Xác nhận on that exact dialog once, only at the dungeon's gate and only once the HUD
// shows every monster dead, then waits for the next map. It never confirms twice or anything else.
// A dungeon in rounds, like Lưỡng Nghi, has no kill count on its HUD. It counts as cleared once the
// HUD shows the boss wave after the last round and none of its named bosses is alive in sight.
// Any dungeon also counts as cleared once the clearing page of this same run saw the server's
// "Phần thưởng phó bản đã gửi vào thư" notice on this map, as on Thiên Quan 13, whose HUD has no count.
// A chain's last floor without a kill count (`emptyMap`) counts as cleared with no monster alive in
// sight, as the user chose: the runner only walks there after searching the floor and finding none.
// Mê Cung's floor 16 (`reached`) has nothing to clear: reaching it is the whole run, so its prompt is confirmed
// there without a clear check, as the user approved on 2026-12-20.
export function leavePage(command, origin, characterId, runId, settings = {}) {
  const key = Symbol.for('auto-mct.leave-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('Không có lượt rời bản đồ nào.');
    if (command === 'stop') previous.stop('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
    else previous.renew();
    return previous.status();
  }
  if (command !== 'start') return report('Lệnh rời bản đồ không hợp lệ.');

  const { sceneId, mapName, gate, exitSceneId, exitName, rounds, bossNames, emptyMap = false, reached = false, searchedEmpty = false } = settings ?? {};
  const vanThu = sceneId === 20195;
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  if (!Number.isSafeInteger(sceneId) || !tile(gate?.tx) || !tile(gate?.ty) || !Number.isSafeInteger(exitSceneId)
    || typeof mapName !== 'string' || typeof exitName !== 'string'
    || (rounds !== undefined && !(Number.isSafeInteger(rounds) && rounds > 0 && Array.isArray(bossNames) && bossNames.length
      && bossNames.every(name => typeof name === 'string' && name)))
    || typeof emptyMap !== 'boolean' || (emptyMap && rounds !== undefined)
    || typeof reached !== 'boolean' || (reached && (emptyMap || rounds !== undefined))
    || typeof searchedEmpty !== 'boolean' || (searchedEmpty && !vanThu)
    || (vanThu && (gate.tx !== 42 || gate.ty !== 30 || exitSceneId !== 20002 || reached || emptyMap || rounds !== undefined))) {
    return report('Cài đặt rời bản đồ không hợp lệ.');
  }
  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  if (!client || game?.self?.id !== characterId || !player || game.loading) return report('Hãy vào game và chờ bản đồ tải xong.');
  if (previous?.status().active) return report('Đang rời bản đồ rồi.');
  if (scene.info?.id === exitSceneId) return report(`Đã ở ${exitName} rồi.`, true);
  if (scene.info?.id !== sceneId) return report(`Không ở ${mapName}. Không có gì để rời.`);
  const notAtGate = `Không ở cổng của ${mapName}. Không rời.`;
  const atGate = () => scene.main === player && tile(player.tx) && tile(player.ty)
    && Math.max(Math.abs(player.tx - gate.tx), Math.abs(player.ty - gate.ty)) <= (vanThu ? 0 : 3)
    && (!vanThu || !player.dead);
  const ordered = sceneId === 20175;
  const correctGate = () => !ordered || (exitSceneId === 20002 && Array.isArray(scene.info?.trans)
    && scene.info.trans.some(entry => entry?.target === exitSceneId && entry.x === gate.tx && entry.y === gate.ty));
  if (!atGate() || !correctGate()) return report(notAtGate);

  const isVisible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const squash = text => String(text ?? '').normalize('NFC').replace(/\s+/g, '');
  // The HUD's Đã hạ: the server's count of every monster killed here. In a dungeon in rounds, its
  // BOSS wave after the last round, with no named boss alive. On a last floor with neither, no monster
  // alive in sight. A monster at 0 HP is in its death countdown.
  const alive = actor => actor?.kind === 3 && !actor.dead && actor.hp !== 0;
  const noneAlive = names => Array.isArray(scene.list) && !scene.list.some(actor => alive(actor) && (!names || names.includes(actor.name)));
  const killedLine = /Đã hạ:\s*(\d+)\/(\d+)/;
  function hudMatch(pattern) {
    for (const line of document.querySelectorAll('.pb-hud-line')) {
      if (!isVisible(line)) continue;
      const found = pattern.exec(String(line.textContent ?? '').normalize('NFC'));
      if (found) return found;
    }
    return null;
  }
  const reward = window[Symbol.for('auto-mct.dungeon-reward')];
  const rewarded = () => reward?.runId === runId && reward.sceneId === sceneId && scene.info?.id === sceneId;
  function cleared() {
    if (ordered) return rewarded();
    if (reached || rewarded()) return true;
    if (rounds) {
      const wave = hudMatch(/BOSS:\s*(\d+)\/(\d+)/);
      return !!wave && Number(wave[1]) === rounds && Number(wave[2]) === rounds && noneAlive(bossNames);
    }
    const killed = hudMatch(killedLine);
    if (killed && Number(killed[2]) > 0 && Number(killed[1]) >= Number(killed[2])) return true;
    if (vanThu) return searchedEmpty && noneAlive();
    if (killed) return false;
    return emptyMap && noneAlive();
  }
  const notCleared = () => (vanThu && searchedEmpty
    ? `Không xác nhận được không còn quái sống trong ${mapName}. Không rời.` : rounds
    ? `Bảng phó bản chưa cho thấy lượt cuối của ${mapName} đã xong và boss đã chết. Không rời.`
    : emptyMap && !hudMatch(killedLine) ? `Vẫn thấy quái còn sống trong ${mapName}. Không rời.`
      : `Bảng phó bản chưa cho thấy mọi quái trong ${mapName} đã chết. Không rời.`);

  // The leave dialog, and nothing else: a visible box whose whole text is the question and its two
  // buttons. Returns its Xác nhận button.
  const question = 'Đồng ý rời khỏi bản đồ?';
  function leavePrompt() {
    let confirm = null;
    for (const button of document.querySelectorAll('button, [role="button"]')) {
      if (squash(button.textContent) !== squash('Xác nhận') || !isVisible(button)) continue;
      let box = button.parentElement;
      for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
        const text = squash(box.textContent);
        if (!text.includes(squash(question))) continue;
        const buttons = [...box.querySelectorAll('button, [role="button"]')].filter(isVisible).map(b => squash(b.textContent));
        const exact = text === squash(`${question}Xác nhậnHủy bỏ`) && buttons.length === 2 && buttons.includes(squash('Hủy bỏ'));
        if (exact && isVisible(box)) {
          if (!vanThu) return button;
          const words = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
          const labels = [...box.querySelectorAll('button, [role="button"]')].filter(isVisible).map(b => words(b.textContent));
          if (confirm || button.disabled || button.getAttribute?.('aria-disabled') === 'true'
            || !/^Đồng ý rời khỏi bản đồ\?\s*Xác nhận\s*Hủy bỏ$/.test(words(box.textContent))
            || words(button.textContent) !== 'Xác nhận' || !labels.includes('Hủy bỏ')) return null;
          confirm = button;
        }
        break;
      }
    }
    return confirm;
  }

  if (!cleared()) return report(!rounds && leavePrompt()
    ? `${notCleared()} Hãy tự kiểm tra rồi bấm Xác nhận nếu muốn rời.` : notCleared());

  // The dialog can show a moment after the walk to the gate ends.
  const promptMs = 5000;
  const arriveMs = 15_000;
  const leaseMs = 2000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  let confirmedAt = null;
  let message = 'Đang chờ hộp thoại rời bản đồ ở cổng…';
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
    if (confirmedAt !== null) {
      const here = client.scene?.info?.id;
      if (here === exitSceneId && !game.loading) {
        arrived = true;
        return stop(`Đã qua cổng ra ${exitName}.`);
      }
      if (Number.isSafeInteger(here) && here !== sceneId && here !== exitSceneId && !game.loading) {
        return stop('Đã rời phó bản, nhưng tới một bản đồ không mong đợi.');
      }
      if (at - confirmedAt >= arriveMs) return stop(`Đã xác nhận rời, nhưng sau ${arriveMs / 1000} giây vẫn chưa ở ${exitName}. Không xác nhận lại.`);
      message = `Đang ra ${exitName}…`;
      return;
    }
    // A gate can also let the character out without asking.
    if (client.scene?.info?.id === exitSceneId && !game.loading) {
      arrived = true;
      return stop(`Đã qua cổng ra ${exitName}.`);
    }
    if (client.scene !== scene || scene.info?.id !== sceneId) return stop('Bản đồ đã đổi trước khi có hộp thoại rời.');
    const button = leavePrompt();
    if (vanThu) {
      const prompts = [...document.querySelectorAll('.pb-alert, .pb-ask, .pb-lenh, dialog[open], [role="dialog"][aria-modal="true"]')]
        .filter(isVisible);
      if (prompts.length && (prompts.length !== 1 || !button || !prompts[0].contains(button))) {
        return stop('Game đang hiện hộp thoại không mong đợi. Không rời.');
      }
    }
    if (!button) {
      if (at - began >= promptMs) stop(`Không có hộp thoại “${question}” ở cổng. Không rời.`);
      return;
    }
    // The prompt can arrive after the player moved or the client updated its dungeon state.
    if (game.loading) return stop('Bản đồ bắt đầu tải trước khi xác nhận rời. Không xác nhận.');
    if (!atGate() || !correctGate()) return stop(notAtGate);
    if (!cleared()) return stop(notCleared());
    confirmedAt = at;
    message = `Đang ra ${exitName}…`;
    button.click();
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
      catch { stop('Trạng thái rời bản đồ đã thay đổi. Đã dừng.'); }
    }, 200);
  }
  return status();
}
