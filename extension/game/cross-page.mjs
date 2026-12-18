// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Waits at an open gate, like the one to the next Doanh Trại floor, until the next map loads. Standing
// still next to an open gate, H5 itself sends the one request to go through; this page sends nothing and
// presses nothing. An unexpected dialog stops it. At the known paid Thiên Quan gate it can wait for
// the player to decide and resume only once the expected next floor loads.
export function crossPage(command, origin, characterId, runId, settings = {}) {
  const key = Symbol.for('auto-mct.cross-run');
  const now = () => performance.now();
  const report = (message, arrived = false) => ({ active: false, message, arrived });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const previous = window[key];
  if (command === 'stop' || command === 'status') {
    if (!previous || previous.runId !== runId) return report('Not waiting at a gate.');
    if (command === 'stop') previous.stop('Stopped. The game may still take you through the gate.');
    else previous.renew();
    return previous.status();
  }
  if (command !== 'start') return report('Unknown gate command.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for going through a gate.');
  }

  const { sceneId, mapName, gate, nextSceneId, nextName, manualGate = false } = settings ?? {};
  const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
  if (!Number.isSafeInteger(sceneId) || !tile(gate?.tx) || !tile(gate?.ty) || !Number.isSafeInteger(nextSceneId)
    || typeof mapName !== 'string' || typeof nextName !== 'string' || typeof manualGate !== 'boolean') {
    return report('Invalid gate settings.');
  }
  const client = window.vlcm;
  const { game, scene } = client ?? {};
  const player = scene?.main;
  if (!client || game?.self?.id !== characterId) return report('Enter the game and wait for the map to load.');
  if (manualGate && game.loading) return { ...report('Waiting for the next map to load…'), retry: true };
  if (!player || game.loading) return report('Enter the game and wait for the map to load.');
  if (previous?.status().active) return report('Already waiting at a gate.');
  if (scene.info?.id === nextSceneId) return report(`Already in ${nextName}.`, true);
  if (scene.info?.id !== sceneId) return report(`Not in ${mapName}.`);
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
  if (!atGate() && !(manualGate && atGate(2) && prompt() === paidPrompt)) return report(`Not at the gate of ${mapName}.`);
  // H5 marks each gate closed or open from the server's gate list.
  const entry = (Array.isArray(scene.info.trans) ? scene.info.trans : []).find(t => t?.x === gate.tx && t.y === gate.ty);
  if (entry?.closed !== false) return report(`The gate to ${nextName} isn't open.`);

  const crossMs = 10_000;
  const loadMs = 30_000;
  const decisionMs = 90_000;
  const dismissMs = 5000;
  const leaseMs = 2000;
  const began = now();
  let expires = began + leaseMs;
  let active = true;
  let arrived = false;
  let message = `Going through the gate to ${nextName}…`;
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
    if (at >= expires) return stop('Panel disconnected. Stopped.');
    if (window.vlcm !== client || game.self?.id !== characterId) return stop('The game or character changed. Stopped.');
    const here = client.scene?.info?.id;
    if (here === nextSceneId && !game.loading) {
      arrived = true;
      return stop(`Went through to ${nextName}.`);
    }
    if (Number.isSafeInteger(here) && here !== sceneId && here !== nextSceneId && !game.loading) {
      return stop(`Went through the gate, but not to ${nextName}.`);
    }
    if (client.scene !== scene || game.loading) {
      loadingAt ??= at;
      if (at - loadingAt >= loadMs) stop(`The next map still hadn't loaded after ${loadMs / 1000} s.`);
      return;
    }
    loadingAt = null;
    if (!atGate(manualGate ? 2 : 1)) return stop(`Moved away from the gate of ${mapName}.`);
    const asked = prompt();
    if (asked !== null) {
      if (!manualGate || asked !== paidPrompt) return stop(`The gate asked "${asked}". Not answering it, so you can decide.`);
      promptAt ??= at;
      dismissedAt = null;
      if (at - promptAt >= decisionMs) return stop('Timed out waiting for your gate confirmation. No Hoa Hồng was spent by Auto MCT.');
      message = `Click Xác nhận yourself to spend 1 Hoa Hồng. Clearing resumes when ${nextName} loads.`;
      return;
    }
    if (promptAt !== null) {
      dismissedAt ??= at;
      if (at - dismissedAt >= dismissMs) return stop(`The prompt closed without reaching ${nextName}. Stopped.`);
      message = `Waiting for ${nextName} to load…`;
      return;
    }
    if (!atGate()) return stop(`Moved away from the gate of ${mapName}.`);
    if (at - began >= crossMs) return stop(`Still in ${mapName} ${crossMs / 1000} s after reaching the open gate.`);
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
      catch { stop('Gate state changed. Stopped.'); }
    }, 200);
  }
  return status();
}
