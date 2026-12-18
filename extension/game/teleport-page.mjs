// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
// Reads one destination from an NPC's teleport menu and, after approval, sends that teleport once.
// Talking uses the client's normal NPC click (`game.interact`). The client's `npc:menu-open` event is
// marked handled so the dialog stays closed. Its `go` callback is the client's own sender, the one
// the in-game Cổ Mộ Mật Thất panel calls after its đồng prompt. A sent teleport is never retried.
export async function teleportPage(command, origin, characterId, runId, settings = {}) {
  const report = message => ({ active: false, message });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  if (command !== 'quote' && command !== 'enter') return report('Unknown teleport command.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for NPC teleports.');
  }

  const { npcId, func, sceneId, cost: approved, runsHidden = false } = settings ?? {};
  const id = value => Number.isSafeInteger(value) && value > 0;
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (!id(npcId) || !id(func) || !id(sceneId) || (command === 'enter' && !count(approved))) return report('The teleport request is incomplete.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const player = scene?.main;
  const tiedToCharacter = () => Number.isSafeInteger(characterId) && characterId > 0 && game?.self?.id === characterId;
  if (!tiedToCharacter() || !player || typeof bus?.on !== 'function' || typeof bus.off !== 'function'
    || typeof game.interact !== 'function' || typeof scene.chars?.get !== 'function') {
    return report('NPC controls are unavailable. Enter the game and try again.');
  }
  // NPC characters are kind 2, keyed by 0xc0000000 + their NPC ID, like the client's own NPC lookups.
  const actor = scene.chars.get(0xc0000000 + npcId);
  const distance = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
  if (client.socket?.open !== true) return report('The game connection closed.');
  // A host that keeps hidden pages at full speed, like the desktop app, can teleport while the page is hidden.
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Keep the game tab visible.');
  if (game.loading || !Number.isSafeInteger(scene.info?.id)) return report('Wait until the map has loaded, then try again.');
  if (player.dead) return report('Revive first, then go back.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
    return report('Another Auto MCT routine is running in this tab.');
  }
  if (game.auto?.state?.isStart === true) return report('Turn off the game’s built-in Tự Đánh first.');
  if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return report('Stop the standalone automation first.');
  if (typeof game.travelActive === 'function' && game.travelActive()) return report('The game is auto-traveling. Cancel that trip first.');
  if (game.canAct !== true || player.moving || game.route || game.keyWalking) return report('Stop moving and finish the current action first.');
  if (actor?.kind !== 2 || actor.cfgId !== npcId || distance(player, actor) > 4) return report('Walk up to the teleport NPC first.');

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  // Talk once and capture the menu the server sends back.
  function readMenu() {
    return new Promise(resolve => {
      let captured = null;
      let settled = false;
      // Leave the client's emit loop before removing the listener, so its other listeners still run.
      const settle = () => setTimeout(() => {
        bus.off('npc:menu-open', onMenu);
        clearTimeout(timer);
        resolve(captured);
      }, 0);
      const onMenu = event => {
        if (settled || event?.npcId !== npcId) return;
        settled = true;
        event.handled = true;
        captured = event;
        settle();
      };
      const timer = setTimeout(() => { if (!settled) { settled = true; settle(); } }, 5000);
      bus.on('npc:menu-open', onMenu);
      try { game.interact(actor); }
      catch { settled = true; settle(); }
    });
  }
  const menu = await readMenu();
  if (!menu) return report('The NPC did not answer. Talk to it once yourself, then try again.');
  const rows = Array.isArray(menu.menu?.trans) ? menu.menu.trans.filter(row => row?.func === func) : [];
  const row = rows.find(entry => entry?.sceneId === sceneId);
  if (!row) return report('The NPC menu did not list that floor.');
  const quote = {
    sceneId, name: typeof row.name === 'string' ? row.name : '', cost: row.cost, levelMin: row.levelMin, levelMax: row.levelMax,
    open: row.open === true, copper: game.attr?.copper, level: game.attr?.level,
  };
  if (command === 'quote') return { active: false, message: '', quote };

  // Enter: the fresh menu must match what was approved.
  if (!count(quote.cost) || quote.cost !== approved) return report('The teleport cost changed. Nothing was sent.');
  if (!quote.open) return report(`${quote.name || 'That floor'} is not open right now. Nothing was sent.`);
  if (!count(quote.levelMin) || !count(quote.level) || quote.level < quote.levelMin) return report('Your level does not meet the floor’s requirement. Nothing was sent.');
  if (!count(quote.copper) || quote.copper < quote.cost) return report('Not enough đồng. Nothing was sent.');
  if (typeof menu.go !== 'function') return report('The client’s teleport sender is unavailable. Nothing was sent.');
  if (!tiedToCharacter() || client.socket?.open !== true || game.loading || scene.info?.id === sceneId) {
    return report('The game changed before the teleport. Nothing was sent.');
  }

  const before = quote.copper;
  let refusal = '';
  const onNotice = event => { if (event?.type === 1 && typeof event.text === 'string' && !refusal) refusal = event.text; };
  bus.on('notice', onNotice);
  try {
    menu.go(sceneId);
    for (let waited = 0; waited < 15000; waited += 100) {
      await wait(100);
      if (!game.loading && scene.info?.id === sceneId) {
        const after = game.attr?.copper;
        const spent = count(after) ? before - after : null;
        const paid = spent === quote.cost ? (quote.cost ? ` Paid ${quote.cost} đồng.` : ' No đồng spent.')
          : spent === null ? '' : ` Đồng changed by ${-spent}; other routines may also spend it.`;
        return { active: false, entered: true, message: `Teleported to ${quote.name || 'the floor'}.${paid}` };
      }
      if (refusal && !game.loading) return report(`The game refused the teleport: ${refusal}`);
      if (!tiedToCharacter() || client.socket?.open !== true) break;
    }
  } catch {
    return report('The teleport could not be confirmed. Check the game before trying again.');
  } finally {
    bus.off('notice', onNotice);
  }
  return report('The teleport was sent but not confirmed. Check the game before trying again.');
}
