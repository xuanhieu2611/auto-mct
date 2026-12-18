// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Leaves a cleared phó bản through its gate. Standing on the gate, the server asks "Đồng ý rời khỏi
// bản đồ?" in a Xác nhận / Hủy bỏ dialog, and the client's auto-travel gives up waiting to cross.
// This presses Xác nhận on that exact dialog once, only at the dungeon's gate and only once the HUD
// shows every monster dead, then waits for the next map. It never confirms twice or anything else.
export function leavePage(command, origin, characterId, runId, settings = {}) {
  const key = Symbol.for('auto-mct.leave-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('Not leaving the map.');
    if (command === 'stop') previous.stop('Stopped. A confirmed leave may still go through.');
    else previous.renew();
    return previous.status();
  }
  if (command !== 'start') return report('Unknown leave command.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for leaving a phó bản.');
  }

  const { sceneId, mapName, gate, exitSceneId, exitName } = settings ?? {};
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  if (!Number.isSafeInteger(sceneId) || !tile(gate?.tx) || !tile(gate?.ty) || !Number.isSafeInteger(exitSceneId)
    || typeof mapName !== 'string' || typeof exitName !== 'string') {
    return report('Invalid leave settings.');
  }
  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  if (!client || game?.self?.id !== characterId || !player || game.loading) return report('Enter the game and wait for the map to load.');
  if (previous?.status().active) return report('Already leaving the map.');
  if (scene.info?.id === exitSceneId) return report(`Already at ${exitName}.`, true);
  if (scene.info?.id !== sceneId) return report(`Not in ${mapName}. Nothing to leave.`);
  if (Math.max(Math.abs(player.tx - gate.tx), Math.abs(player.ty - gate.ty)) > 3) {
    return report(`Not at the gate of ${mapName}. Not leaving.`);
  }

  const isVisible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const squash = text => String(text ?? '').normalize('NFC').replace(/\s+/g, '');
  // The HUD's Đã hạ: the server's count of every monster killed here.
  function cleared() {
    for (const line of document.querySelectorAll('.pb-hud-line')) {
      if (!isVisible(line)) continue;
      const killed = /Đã hạ:\s*(\d+)\/(\d+)/.exec(String(line.textContent ?? '').normalize('NFC'));
      if (killed) return Number(killed[2]) > 0 && Number(killed[1]) >= Number(killed[2]);
    }
    return false;
  }
  if (!cleared()) return report(`The HUD doesn't show every monster in ${mapName} dead. Not leaving.`);

  // The leave dialog, and nothing else: a visible box whose whole text is the question and its two
  // buttons. Returns its Xác nhận button.
  const question = 'Đồng ý rời khỏi bản đồ?';
  function leavePrompt() {
    for (const button of document.querySelectorAll('button, [role="button"]')) {
      if (squash(button.textContent) !== squash('Xác nhận') || !isVisible(button)) continue;
      let box = button.parentElement;
      for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
        const text = squash(box.textContent);
        if (!text.includes(squash(question))) continue;
        const buttons = [...box.querySelectorAll('button, [role="button"]')].filter(isVisible).map(b => squash(b.textContent));
        const exact = text === squash(`${question}Xác nhậnHủy bỏ`) && buttons.length === 2 && buttons.includes(squash('Hủy bỏ'));
        if (exact && isVisible(box)) return button;
        break;
      }
    }
    return null;
  }

  // The dialog can show a moment after the walk to the gate ends.
  const promptMs = 5000;
  const arriveMs = 15_000;
  const leaseMs = 2000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  let confirmedAt = null;
  let message = 'Waiting for the leave prompt at the gate…';
  let timer;

  function stop(reason) {
    if (!active) return;
    active = false;
    message = reason;
    clearInterval(timer);
  }

  function tick() {
    const at = now();
    if (at >= expires) return stop('Panel disconnected. Stopped.');
    if (window.vlcm !== client || game.self?.id !== characterId) return stop('The game or character changed. Stopped.');
    if (confirmedAt !== null) {
      const here = client.scene?.info?.id;
      if (here === exitSceneId && !game.loading) {
        arrived = true;
        return stop(`Left through the gate to ${exitName}.`);
      }
      if (Number.isSafeInteger(here) && here !== sceneId && here !== exitSceneId && !game.loading) {
        return stop('Left the dungeon, but for an unexpected map.');
      }
      if (at - confirmedAt >= arriveMs) return stop(`Confirmed leaving, but still not in ${exitName} after ${arriveMs / 1000} s. Not confirming again.`);
      message = `Leaving for ${exitName}…`;
      return;
    }
    // A gate can also let the character out without asking.
    if (client.scene?.info?.id === exitSceneId && !game.loading) {
      arrived = true;
      return stop(`Left through the gate to ${exitName}.`);
    }
    if (client.scene !== scene || scene.info?.id !== sceneId) return stop('The map changed before the leave prompt.');
    const button = leavePrompt();
    if (!button) {
      if (at - began >= promptMs) stop(`No "${question}" prompt at the gate. Not leaving.`);
      return;
    }
    confirmedAt = at;
    message = `Leaving for ${exitName}…`;
    button.click();
  }

  const status = () => ({ active, message, arrived });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      if (now() >= expires) stop('Panel disconnected. Stopped.');
      else expires = now() + leaseMs;
    },
  };
  tick();
  if (active) {
    timer = setInterval(() => {
      try { tick(); }
      catch { stop('Leave state changed. Stopped.'); }
    }, 200);
  }
  return status();
}
