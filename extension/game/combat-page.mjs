// Allow for Chrome batching background timers about once a minute.
export const COMBAT_LEASE_MS = 75_000;

// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
export function combatPage(command, origin, characterId, runId, settings = {}) {
  const {
    targetMode = 'monsters', loot = null, range = 20, playerRange = range, revive = false, oneShot = false, elites = true,
    jumpToPlayers = false, spare = 'none', leaseMs = 2000, map = null, runsHidden = false, townOnDeath = false,
    wholeMap = false,
  } = settings ?? {};
  const key = Symbol.for('auto-mct.combat-run');
  const now = () => performance.now();
  const report = (message, casts = 0) => ({ active: false, message, casts });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('The game page changed.');
  const previous = window[key];
  if (command !== 'start') {
    if (!previous || previous.runId !== runId) return report('Training is not running.');
    if (command === 'stop') previous.stop('Stopped. A queued cast may still finish.');
    if (command === 'status') previous.renew();
    return previous.status();
  }
  if (!['monsters', 'all', 'players', 'playersOnly'].includes(targetMode)) return report('Choose a training target mode.');
  // Map clearing (a phó bản): the whole map is the area for targets and drops, and each phase fights
  // normal monsters or bosses. A map given its next gate reports whether the server has opened it.
  if (map !== null && (targetMode !== 'monsters' || jumpToPlayers
    || !Number.isSafeInteger(map?.sceneId) || typeof map.name !== 'string' || !map.name
    || typeof map.normals !== 'boolean' || typeof map.elites !== 'boolean' || !(map.normals || map.elites)
    || !['sweep', 'rally'].includes(map.idle) || !Array.isArray(map.bossNames)
    || !map.bossNames.every(name => typeof name === 'string' && name)
    || (map.bossesLast !== undefined && (typeof map.bossesLast !== 'boolean' || map.elites))
    || (map.gate !== undefined && !(Number.isSafeInteger(map.gate?.tx) && map.gate.tx >= 0 && Number.isSafeInteger(map.gate.ty) && map.gate.ty >= 0)))) {
    return report('Invalid map clearing settings.');
  }
  // Whole map: Tự Đánh with the current map as its area, like map clearing, in any target mode.
  if (typeof wholeMap !== 'boolean' || (map && wholeMap)) return report('Invalid whole map setting.');
  const anywhere = !!map || wholeMap;
  // The game's own Tự Đánh range box (afkRangeCount) stops at 99.
  if (!anywhere && (!Number.isSafeInteger(range) || range < 1 || range > 100)) return report('Choose a training range from 1 to 100 tiles.');
  const monstersOnly = targetMode === 'monsters';
  const playersFirst = targetMode === 'players';
  // Players only never targets or fights back a monster. Area attacks can still hit them.
  const playersOnly = targetMode === 'playersOnly';
  if (playersFirst && !anywhere && (!Number.isSafeInteger(playerRange) || playerRange < range || playerRange > 100)) {
    return report('Choose a player range from the training range to 100 tiles.');
  }
  if (typeof oneShot !== 'boolean') return report('Invalid One-shot farming setting.');
  if (playersOnly && oneShot) return report('One-shot farming is for monsters. Turn it off to fight only players.');
  if (typeof elites !== 'boolean') return report('Invalid Tinh Anh setting.');
  if (typeof jumpToPlayers !== 'boolean') return report('Invalid jump setting.');
  if (!['none', 'guild', 'party'].includes(spare)) return report('Invalid player sparing setting.');
  const sparesGuild = !monstersOnly && spare === 'guild';
  const sparesParty = !monstersOnly && spare === 'party';
  const targetLabel = monstersOnly ? 'monster' : playersOnly ? 'player' : 'target';
  if (previous?.status().active) return report('Training is already running in this tab.');
  if (origin === 'https://h5.mongchiton.vn') {
    const main = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
    const recognized = [...document.scripts].some(script => script.src === main)
      || performance.getEntriesByName(main, 'resource').some(entry => entry.initiatorType === 'script');
    if (!recognized) return report('This game build has not been checked for Tự Đánh.');
  }

  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const hasInputEvents = typeof bus?.on === 'function' && typeof bus.off === 'function';
  const player = scene?.main;
  const hotbar = game?.skillBar;
  const sceneId = game?.sceneId;
  const model = game?.skills?.model;
  const buffs = game?.buffStore;
  const ground = game?.items?.ground;
  const store = game?.items?.store;
  const guilds = game?.guild?.store;
  const { tx: anchorX, ty: anchorY } = player ?? {};
  const grid = scene?.grid;
  const radius = anywhere ? Infinity : range;
  // Players first can leave the training area to reach a player within this range, then walks back.
  const huntRadius = playersFirst && !anywhere ? playerRange : radius;
  // The offline server scatters a kill's drops up to 3 tiles from the corpse, nearest free tile first.
  const pickupRadius = radius + 3;
  // A loot trip gives up after this much walking without getting closer to the drop. Time spent
  // standing to fire doesn't count. Each tile takes about 170 ms on the offline server.
  const pickupStallMs = 3000;
  // H5 sends one Pickup the moment the character reaches the drop's tile, and the server can refuse
  // it, for example before it has recorded that last step. Like pressing Space again, a drop still
  // on the ground after the server received its pickup gets this many sends in all.
  const pickupSends = 3;
  // The server checks that a jump starts on the tile it last recorded, so a jump after a walk waits
  // until the character has stood still this long. After a landing, the next jump goes on the same
  // frame, like holding Shift+click: the server's copy of the flight started one network delay
  // later, and the next jump arrives one network delay after the client lands.
  const jumpSettleMs = 300;
  // H5 flies every jump for at least 500 ms, so one that ends sooner was refused by the server.
  const minFlightMs = 400;
  // A chained jump can arrive just before the server lands the last one, so a refused jump is tried
  // again once the character has settled. After this many refusals in a row, another would most
  // likely be refused too, so jumping pauses: a player out of reach is walked to, and one in reach
  // is fought from the ground.
  const leapRefusalLimit = 3;
  const jumpRetryMs = 3000;
  // A 20-tile jump takes about 2 s at normal speed. One still in the air after this is waited out,
  // and jumping pauses for a while after it lands.
  const leapLimitMs = 5000;
  const jumpPauseMs = 60_000;
  // A walk back into the area that found no route tries again after this long.
  const returnRetryMs = 2000;
  // A tick that throws is retried. Only errors that last this long end the session.
  const errorLimitMs = 30_000;
  // The player's own input pauses training, and training takes back control once the input has
  // stopped this long. Only Stop ends the session.
  const handBackMs = 1500;
  // How long after sending a shot H5 casts it again if the server can't find the target.
  const castRetryMs = 2500;
  // A player in Trạng thái hòa bình, which the user reports lasts about 30 minutes after a revive,
  // can't be hit, and the server answers each attack with this notice. It names no one, so it's
  // blamed on the one player shot within the last few seconds, who is then skipped for that long.
  // The skips outlast the session, so a restart on this page doesn't try them again.
  const peaceNotice = /^Trạng thái h(?:òa|oà) bình, không thể tấn công\.?$/;
  const peaceBlameMs = 5000;
  const peaceSkipMs = 30 * 60_000;
  const peaceKey = Symbol.for('auto-mct.peace-skips');
  const peaceSkips = window[peaceKey] instanceof Map ? window[peaceKey] : (window[peaceKey] = new Map());
  const finite = (value, min = 0) => Number.isFinite(value) && value >= min;
  const isVisible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const visible = selector => [...document.querySelectorAll(selector)].some(isVisible);
  const distance = (x, y, a) => Math.max(Math.abs(a.tx - x), Math.abs(a.ty - y));
  const inArea = (x, y, limit = radius) => Math.max(Math.abs(x - anchorX), Math.abs(y - anchorY)) <= limit;
  // Live H5's grid returns Int16Array paths; compatible clients can use plain arrays.
  const isTileRoute = route => Array.isArray(route)
    || (ArrayBuffer.isView(route) && Object.prototype.toString.call(route) === '[object Int16Array]');
  function routeInArea(route, limit = radius) {
    if (route.length % 2) return false;
    for (let i = 0; i < route.length; i += 2) if (!inArea(route[i], route[i + 1], limit)) return false;
    return true;
  }
  // Same reach test as H5's queued cast: world units (25 per tile) against the skill's range.
  const worldX = actor => Number.isFinite(actor.px) ? actor.px : actor.tx * 25;
  const worldY = actor => Number.isFinite(actor.py) ? actor.py : actor.ty * 25;
  const tiedToCharacter = () => Number.isSafeInteger(characterId) && characterId > 0 && game?.self?.id === characterId;
  if (!tiedToCharacter() || !player || !Number.isSafeInteger(sceneId) || !finite(anchorX) || !finite(anchorY)
    || !Array.isArray(hotbar?.bar) || typeof hotbar.cast !== 'function' || typeof hotbar.pending !== 'function'
    || !Array.isArray(scene.list) || typeof scene.chars?.get !== 'function'
    || typeof game.setTarget !== 'function' || typeof game.canAttack !== 'function'
    || typeof game.findRoute !== 'function' || typeof game.startRoute !== 'function' || typeof game.haltHere !== 'function'
    || typeof scene.grid?.nearestWalkable !== 'function'
    || typeof game.canAct !== 'boolean' || typeof game.auto?.state?.isStart !== 'boolean'
    || !Array.isArray(buffs?.own) || buffs.selfId !== characterId) {
    return report('Combat controls are unavailable. Enter the game and try again.');
  }
  const partyReadable = () => Array.isArray(scene.pins?.get?.('team'));
  const guildReadable = () => guilds?.known === true && typeof scene.guildTags?.get === 'function';
  if (sparesParty && !partyReadable()) return report('Your party list is unavailable. Enter the game and try again.');
  if (sparesGuild && !guildReadable()) return report('Your guild list is unavailable. Enter the game and try again.');
  if (map && sceneId !== map.sceneId) return report(`Enter ${map.name} first.`);
  if (anywhere && (!Number.isSafeInteger(grid.w) || grid.w < 1 || !Number.isSafeInteger(grid.h) || grid.h < 1)) {
    return report('The map size is unavailable.');
  }
  // H5's Khinh công plugin (game.jump), the same calls its jump button and treo máy use.
  // Monster-only training never targets a player, so it never jumps.
  const jumps = jumpToPlayers && !monstersOnly;
  const leaper = game.jump;
  if (jumps && (typeof leaper?.tryJump !== 'function' || typeof leaper.preview !== 'function'
    || typeof leaper.isFlying !== 'function')) {
    return report('Jumping is unavailable in this game build.');
  }

  // Ground add carries item ID and quality, but not the server's drop category or owner.
  const categories = ['money', 'equip', 'task', 'drug', 'material', 'other'];
  if (loot !== null && (!Array.isArray(loot?.categories) || !loot.categories.length
    || !loot.categories.every(category => categories.includes(category))
    || !Number.isSafeInteger(loot.minLevel) || loot.minLevel < 0 || loot.minLevel > 65535
    || ![0, 2, 3, 4].includes(loot.minQuality) || typeof loot.ownSect !== 'boolean')) {
    return report('Choose at least one valid loot category and check the equipment filters.');
  }
  const wanted = new Set(loot?.categories);
  const filterEquip = wanted.has('equip') && (loot.minLevel > 0 || loot.minQuality > 0 || loot.ownSect);
  const wantsItems = [...wanted].some(category => category !== 'money');
  const needsDefs = wantsItems && (wanted.size !== categories.length || filterEquip);
  if (loot && (!Number.isSafeInteger(ground?.want) || !finite(ground.sentAt) || !finite(ground.sentId)
    || typeof ground.items?.values !== 'function'
    || typeof ground.items.get !== 'function' || typeof ground.goPick !== 'function'
    || typeof ground.waitLeft !== 'function' || typeof ground.justSent !== 'function'
    || (needsDefs && typeof store?.def !== 'function') || (filterEquip && loot.ownSect && !finite(store?.party)))) {
    return report('Pickup controls or item filters are unavailable in this game tab.');
  }

  const attackSkill = def => def?.mode === 1 || (def?.mode === 0 && (def.flags & 4) !== 0);
  // A self buff's ID matches its skill ID (live check of 52008 and 52009). Heals leave no buff,
  // so they're cast by HP instead of recast on cooldown. Support skills cast on self, not the target.
  const buffSkills = new Set([52008, 52009, 58001, 58002]);
  const healSkills = new Set([52006, 52007]);
  const buffLeadMs = 5000;
  // The server can drop a skill cast too soon after the previous one, so a buff waits for this gap
  // after the last cast, then this long to show up. One that doesn't is tried again later, backing
  // off, instead of paid for on every cooldown.
  const buffGapMs = 1000;
  const buffConfirmMs = 5000;
  const buffRetryMs = [10_000, 60_000, 600_000];
  const healBelow = 0.8;
  const motionKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const typing = element => !!element?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable=false])');

  function equipped() {
    const result = [];
    for (let i = 0; i < 10; i++) {
      const known = hotbar.bar[i]?.known;
      const def = known?.def;
      const kind = attackSkill(def) ? 'attack' : buffSkills.has(def?.id) ? 'buff' : healSkills.has(def?.id) ? 'heal' : '';
      if (!kind || !Number.isSafeInteger(def.id) || def.id <= 0 || (kind === 'attack' && !finite(def.range))
        || !finite(known.mpCost) || !finite(known.cdEnd) || !Number.isFinite(known.sentAt)) continue;
      result.push({ slot: i, known, kind });
    }
    return result;
  }
  const skills = () => equipped().filter(entry => entry.kind === 'attack');
  const ready = ({ known }) => known.cdEnd <= game.nowMs && game.nowMs - known.sentAt >= 300;

  function buffLeft(id, at) {
    const entry = buffs.own.find(buff => buff?.id === id);
    if (!entry) return 0;
    return entry.endAt > 0 ? entry.endAt - at : Infinity;
  }

  const validHealth = () => finite(player.maxHp, 1) && finite(player.hp, 1);

  const blockingDialog = () => visible('[aria-modal="true"], .it-prompt, .npc-dialog, .modal, .confirm');

  // Reasons to end the session: the player's own choice, or a game that is no longer the one it started in.
  const gameChanged = 'The game or map changed.';
  function guard() {
    if (window.vlcm !== client || !tiedToCharacter() || scene !== client.scene || player !== scene.main
      || hotbar !== game.skillBar || model !== game.skills?.model || buffs !== game.buffStore || buffs.selfId !== characterId
      || game.sceneId !== sceneId || game.loading) return gameChanged;
    if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return 'The game page changed.';
    if (game.auto.state.isStart !== false || visible('.af-tip')) return 'Turn off the game’s built-in Tự Đánh first.';
    if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return 'Stop the standalone automation first.';
    if (loot && (ground !== game.items?.ground || (needsDefs && store !== game.items?.store))) return 'Pickup state changed.';
    return '';
  }

  // H5's Trợ Chiến settings can jump the character toward the mouse pointer by themselves: Tự động nhảy
  // (F4) all the time, and Tự nhảy trong Doanh Trại after any walk on a Doanh Trại floor (scenes
  // 20060–20069 and 20110–20119). Training can't run through those jumps. Returns the setting's name.
  const assist = game.trochien?.general;
  const doanhTrai = (sceneId >= 20060 && sceneId <= 20069) || (sceneId >= 20110 && sceneId <= 20119);
  function autoJump() {
    if (typeof assist?.on !== 'function') return '';
    if (assist.on(1)) return 'Tự động nhảy (F4)';
    return doanhTrai && assist.on(2) ? 'Tự nhảy trong Doanh Trại' : '';
  }

  // Conditions that can clear on their own. A running session waits them out.
  function unsettled() {
    if (client.socket?.open !== true) return 'The game connection closed.';
    if (!finite(player.tx) || !finite(player.ty) || !finite(model?.mp) || !finite(game.nowMs)) return 'Combat state is unavailable.';
    return '';
  }

  // A host that keeps hidden pages at full speed, like the desktop app, can start a session on a hidden page.
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Open the game tab to start training.');
  const initial = guard() || unsettled();
  if (initial) return report(initial);
  // A running trainer does not interact with unrelated dialogs. Check them when starting or reviving.
  if (blockingDialog()) return report('Close the game dialog first.');
  if (autoJump()) return report(`Turn off the game’s ${autoJump()} first.`);
  if (player.dead) return report('Revive your character before starting training.');
  if (!validHealth()) return report('Character health is unavailable.');
  if (!skills().length) return report('Put an attack skill on keys 1–0 first.');
  if (hotbar.pending() || player.moving || player.jumping || game.autoAttack || game.keyWalking || game.stickHeld || game.route
    || (loot && ground.want !== 0)) {
    // A runner switching phases can try again once the last walk or cast finishes.
    return { ...report('Stop moving and finish the current action first.'), retry: true };
  }

  let expires = now() + leaseMs;
  let active = true;
  let message = `Looking for ${targetLabel}s…`;
  let casts = 0;
  // Session metrics: the net change in đồng, and EXP gained as a percentage of a level. Each
  // stays null if its counter can't be read at start.
  const stats = { startedAt: now(), endedAt: null, copper: null, exp: null };
  let lastExp = readExp(game.attr);
  let lastCopper = finite(game.attr?.copper) ? game.attr.copper : null;
  if (lastExp) stats.exp = 0;
  if (lastCopper !== null) stats.copper = 0;
  let target = null;
  let queued = null;
  let casting = false;
  let movingSince = null;
  let lastX = player.tx;
  let lastY = player.ty;
  let retryAt = 0;
  let rejected = 0;
  let pickup = null;
  let lootExcursion = false;
  let lootAfter = 0;
  // Wanted drops still to try, refreshed each tick. Until they're done, Tự Đánh stays with them
  // between pickups: no patrol, approach, or walk back from the margin, only shots from here.
  let dropsLeft = false;
  let confirming = null;
  // Buff ID -> failed tries in a row and when to try again.
  const buffSkips = new Map();
  let lastSentAt = -Infinity;
  let healAfter = 0;
  let aggressor = null;
  // Outside the training area to reach a player, or walking back from there.
  let huntOut = false;
  // How far out something else left the character, such as a knockback, a server correction, or a
  // walk that ran past the edge between slow background ticks. Zero once it is back inside.
  let strayLimit = 0;
  let returnAfter = 0;
  let returnStalls = 0;
  let errorSince = null;
  let approach = null;
  // A jump Tự Đánh sent toward a player, until the character lands or the client drops the flight.
  let leap = null;
  let leaping = false;
  let jumpAfter = 0;
  let hopAfter = 0;
  let leapRefusals = 0;
  let stillSince = now();
  // A walk Tự Đánh started itself (a patrol leg, a loot walk, or the walk back from the pickup
  // margin). A ready shot can cut it short, and the walk then resumes.
  let leg = null;
  // The monster a one-shot leg on a map being cleared walks toward, skipped for a while if the leg stalls.
  let legToward = null;
  let patrolIndex = 0;
  let patrolRetryAt = 0;
  const patrolPoints = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const patrolSteps = 6;
  const nextPatrolPoint = () => {
    if (anywhere) nextWaypoint();
    else patrolIndex = (patrolIndex + 1) % patrolPoints.length;
  };
  const shotGraceMs = 1500;
  // When each attack skill was last tried, so the rotation can favor the one that waited longest.
  const lastTried = new WeakMap();
  let shotUntil = new WeakMap();
  let legStopping = false;
  let recheckShot = false;
  let shotFrame = null;
  let walking = false;
  // The last attack sent, which H5 may cast again by itself, and when a pause for input ends.
  let lastShot = null;
  let pausedUntil = 0;
  let pausedFor = '';
  let death = null;
  // Set when the session ends because a death took the character to another map.
  let sentToTown = false;
  const attempted = new WeakSet();
  const refusals = new WeakMap();
  // Targets we can't reach without leaving the area, skipped until the time stored here.
  const blocked = new WeakMap();
  const requested = new Set();
  let timer;
  let lastTick = now();
  let ticks = 0;

  // Map clearing and Whole map. With nothing in sight, the sweep walks a snake of waypoints over the whole map,
  // starting from the nearest one. A full lap that sees no target counts as an empty sweep.
  // The rally waits where a boss was last seen, or at the middle of the map.
  // Standing still next to an open gate, H5 asks the server to go through, so no waypoint is that close.
  const sweepGap = 16;
  const sweepSteps = 12;
  const gateGap = 2;
  const waypoints = [];
  if (anywhere) {
    const gates = (Array.isArray(scene.info?.trans) ? scene.info.trans : [])
      .filter(gate => Number.isSafeInteger(gate?.x) && Number.isSafeInteger(gate.y));
    const byGate = ([x, y]) => gates.some(gate => Math.max(Math.abs(gate.x - x), Math.abs(gate.y - y)) <= gateGap);
    const half = Math.floor(sweepGap / 2);
    for (let y = half, row = 0; y < grid.h + half; y += sweepGap, row++) {
      const xs = [];
      for (let x = half; x < grid.w + half; x += sweepGap) xs.push(Math.min(x, grid.w - 1));
      if (row % 2) xs.reverse();
      for (const x of xs) {
        const end = grid.nearestWalkable(x, Math.min(y, grid.h - 1));
        if (Array.isArray(end) && !byGate(end) && !waypoints.some(([wx, wy]) => wx === end[0] && wy === end[1])) waypoints.push(end);
      }
    }
  }
  let waypoint = waypoints.reduce((best, [x, y], i) =>
    distance(x, y, player) < distance(waypoints[best][0], waypoints[best][1], player) ? i : best, 0);
  const lapStart = waypoint;
  let lapClean = true;
  // A lap only counts once it has stood on a waypoint, not after skipping unreachable ones.
  let lapReached = false;
  let emptySweeps = 0;
  const middle = map ? grid.nearestWalkable(Math.floor(grid.w / 2), Math.floor(grid.h / 2)) : null;
  let bossSpot = null;
  // Kills this session: a monster seen alive, then dead. Corpses from before the start don't count.
  const kills = { normals: 0, elites: 0 };
  const seenAlive = new WeakSet();
  const counted = new WeakSet();
  let lastSeenAt = now();
  const bossNames = new Set(map?.bossNames);

  function nextWaypoint() {
    waypoint = (waypoint + 1) % waypoints.length;
    if (waypoint !== lapStart) return;
    if (lapClean && lapReached) emptySweeps++;
    lapClean = true;
    lapReached = false;
  }
  if (anywhere && (!waypoints.length || (map && !Array.isArray(middle)))) return report('No walkable tiles found on this map.');

  // Recoveries and other notable moments for the panel's log, oldest first. A repeat of the last
  // entry counts up instead of adding a line. The start and end of a session are marked, so the
  // panel can tell a quiet session from one with something to report.
  const events = [];
  function note(text, session = false) {
    const at = Date.now();
    const last = events.at(-1);
    if (last?.text === text) {
      last.count++;
      last.at = at;
      return;
    }
    events.push({ at, text, count: 1, session });
    if (events.length > 30) events.shift();
  }

  function releasePickup() {
    // goPick queues the drop ID for H5's arrival handler. Release only our own queued pick;
    // don't interrupt the player's movement or touch a pickup already submitted to the game.
    if (pickup && ground.want === pickup.drop.id) ground.want = 0;
    pickup = null;
  }

  // H5 replaces game.attr on every SelfAttr packet and emits it as self:attr. EXP restarts at a
  // level-up, and expNeed is the whole level's requirement, so a level-up adds what was left of the
  // old level and the progress into the new one.
  function readExp(attr) {
    return Number.isSafeInteger(attr?.level) && finite(attr.exp) && finite(attr.expNeed, 1)
      ? { level: attr.level, exp: attr.exp, need: attr.expNeed } : null;
  }
  function onAttr(payload) {
    if (!active) return;
    const next = readExp(payload);
    if (next && lastExp) {
      if (next.level === lastExp.level) stats.exp += (next.exp - lastExp.exp) / next.need * 100;
      else if (next.level === lastExp.level + 1) {
        stats.exp += (lastExp.need - lastExp.exp) / lastExp.need * 100 + next.exp / next.need * 100;
      }
      lastExp = next;
    }
    if (lastCopper !== null && finite(payload?.copper)) {
      stats.copper += payload.copper - lastCopper;
      lastCopper = payload.copper;
    }
  }

  function stop(reason) {
    if (!active) return;
    active = false;
    stats.endedAt = now();
    releasePickup();
    message = reason;
    note(reason, true);
    clearInterval(timer);
    if (shotFrame !== null) cancelAnimationFrame(shotFrame);
    window.removeEventListener('click', manualClick, true);
    window.removeEventListener('keydown', manualKey, true);
    if (hasInputEvents) {
      bus.off('self:walk', onWalk);
      bus.off('self:jump', onJump);
      bus.off('pad:act', onPad);
      bus.off('combat:swing', onAttacked);
      bus.off('combat:hit', onAttacked);
      bus.off('self:attr', onAttr);
      bus.off('notice', onNotice);
    }
    window.removeEventListener('pagehide', pageHidden);
  }
  // Something other than Tự Đánh moved the character or attacked: the player, or the game on its own.
  // Training pauses and lets it be. Each new input from the player pushes the end of the pause back;
  // what the game does on its own only starts one.
  function pause(reason, input = true) {
    if (!active || (pausedUntil && !input)) return;
    if (!pausedUntil || reason !== pausedFor) note(`Paused: ${reason}.`);
    if (!pausedUntil) {
      releasePickup();
      target = aggressor = queued = approach = leg = leap = lastShot = null;
      legStopping = recheckShot = false;
      movingSince = null;
    }
    pausedFor = reason;
    pausedUntil = Math.max(pausedUntil, now() + handBackMs);
    message = `Paused: ${reason}. Resuming…`;
  }
  const isAttackSlot = i => attackSkill(hotbar.bar[i]?.known?.def);
  function manualKey(event) {
    if (!event.isTrusted || event.altKey || event.metaKey || event.ctrlKey
      || typing(event.target) || typing(document.activeElement)) return;
    if (motionKeys.has(event.code)) pause('manual movement');
    else if (/^Digit[0-9]$/.test(event.code) && isAttackSlot((Number(event.code.slice(-1)) + 9) % 10)) pause('manual attack');
  }
  function manualClick(event) {
    if (!event.isTrusted || event.button !== 0) return;
    if (player.dead && event.target?.closest?.('.pk-revive, .pb-revive')) {
      // The player chose town, so no automatic revive follows. The session ends once the game moves the character.
      if (death && event.target.closest('.pk-rv-town, .pb-revive-town')) {
        death.town = true;
        message = 'Returning to town…';
      }
      return;
    }
    const slot = Number(event.target?.closest?.('.skill-slot[data-slot]')?.dataset?.slot);
    if (Number.isInteger(slot) && slot >= 1 && slot <= 10 && isAttackSlot(slot - 1)) pause('manual attack');
  }
  // The client labels click-to-move and keyboard movement as `tay`; our walks, queued
  // casts, and pickups emit this event too, but don't set that manual flag.
  function onWalk(event) {
    if (event?.tay === true) pause('manual movement');
    else if (!casting && !queued && !pickup && !walking && !adoptRetry()) pause('a walk Tự Đánh did not start', false);
  }
  // H5 marks a jump `tay` only while the player holds Shift+click.
  function onJump(event) {
    if (leaping) return;
    if (event?.tay === true) pause('manual jump');
    else pause('a jump Tự Đánh did not send', false);
  }
  function onPad(event) {
    if (event?.kind === 'attack' || event?.kind === 'skill') pause('manual attack');
    else if (event?.kind === 'jump') pause('manual jump');
  }

  // Ends a pause once the input has stopped long enough and any jump has landed. Then it takes back
  // what the input left going: H5 keeps walking a clicked route and attacking a clicked target.
  // Returns true while paused, and for the tick that takes over, so the client can settle first.
  function paused(at) {
    if (!pausedUntil) return false;
    if (at < pausedUntil) {
      message = `Paused: ${pausedFor}. Resuming in ${((pausedUntil - at) / 1000).toFixed(1)} s…`;
      return true;
    }
    if (player.jumping || (typeof leaper?.isFlying === 'function' && leaper.isFlying(player))) {
      message = `Paused: ${pausedFor}. Resuming once the jump lands…`;
      return true;
    }
    pausedUntil = 0;
    if (game.autoAttack) game.setTarget(null);
    if (player.moving || game.route) game.haltHere();
    note('Resumed.');
    message = `Looking for ${targetLabel}s…`;
    return true;
  }
  const pageHidden = () => stop('The game page was closed or navigated away from.');
  const isMonster = actor => actor.kind === 3;
  const isPlayer = actor => actor.kind === 1;
  const hunted = actor => playersFirst && isPlayer(actor);
  // A map that fixes PK to Toàn thể, such as Cổ Mộ Mật Thất 5, lets game.canAttack pass party members
  // and guildmates, so the chosen ones are spared here. H5 pins party member IDs on the scene from
  // team:state, and compares guild tags for its own Bang hội mode. If the list is unreadable, every
  // player is spared.
  const spared = actor => {
    if (sparesParty) return !partyReadable() || scene.pins.get('team').includes(actor.id);
    if (!sparesGuild) return false;
    if (!guildReadable()) return true;
    const guild = guilds.self;
    return !!guild?.id && scene.guildTags.get(actor.id) === `[Bang hội]${guild.name}`;
  };
  const peaceful = actor => {
    const until = peaceSkips.get(actor.id);
    if (until === undefined) return false;
    if (until > now()) return true;
    peaceSkips.delete(actor.id);
    return false;
  };
  const attackable = actor => !!actor && actor !== player && Number.isSafeInteger(actor.id)
    && actor.id > 0 && actor.id !== characterId && !(isPlayer(actor) && (spared(actor) || peaceful(actor)))
    && !actor.dead && !actor.noHit && (finite(actor.hp, 1) || downed(actor))
    && finite(actor.tx) && finite(actor.ty) && scene.chars.get(actor.id) === actor
    && distance(anchorX, anchorY, actor) <= (hunted(actor) ? huntRadius : radius) && game.canAttack(actor);
  // A killed boss can stay at 0 HP, alive and attackable in the client, during a countdown before it
  // goes. Live in Liên Trảm, it lasted about 10 seconds, and the user reports that hits on it then
  // drop more items. On a map being cleared, it stays a target for up to this long.
  const downedHitMs = 30_000;
  const downedSince = new WeakMap();
  function downed(actor) {
    if (!map || actor.hp !== 0 || !isElite(actor)) return false;
    const at = now();
    if (!downedSince.has(actor)) downedSince.set(actor, at);
    return at - downedSince.get(actor) < downedHitMs;
  }
  // Tinh Anh and named bosses: monsters with far more HP than normal ones (mobType 0). A map can name
  // its bosses too, in case the client doesn't mark them.
  const isElite = actor => isMonster(actor) && (actor.mobType === 2 || bossNames.has(actor.name));
  // On a map being cleared, every other monster counts as normal, whatever its mobType.
  const targeted = actor => playersOnly ? isPlayer(actor)
    : isElite(actor) ? (map ? map.elites : elites)
    : map ? map.normals && isMonster(actor)
    : !monstersOnly || (isMonster(actor) && actor.mobType === 0);
  const valid = actor => attackable(actor) && targeted(actor);
  // Outside monster mode, players who attack us take priority. game.canAttack still applies the PK rules.
  const eligible = actor => actor === aggressor ? attackable(actor) : valid(actor);

  // H5 emits combat:swing when an attack starts and combat:hit when it lands; both name the attacker.
  // Clearing a map, a monster the phase skips, such as a boss while clearing, is fought back instead.
  // A map whose bosses must wait for their own phase, like Chủ Lưỡng Nghi before the last round is
  // cleared, stops rather than fight one back.
  // A player who opens PK leaves Trạng thái hòa bình, so a skipped player who attacks us can be fought back.
  function onAttacked(event) {
    if (event?.targetId !== characterId || event.attackerId === characterId) return;
    const actor = scene.chars.get(event.attackerId);
    if (actor && isPlayer(actor)) peaceSkips.delete(actor.id);
    if ((monstersOnly && !map) || attackable(aggressor)) return;
    if (map?.bossesLast && actor && isElite(actor)) {
      stop(`${actor.name || 'A boss'} attacked before its turn. Training stopped.`);
      return;
    }
    if (actor?.kind === (map ? 3 : 1) && attackable(actor)) {
      aggressor = actor;
      reactNow();
    }
  }

  // The hit arrives with a server message, which Chrome doesn't delay in a hidden tab the way it
  // delays the tick timer. Fight back right after the client's handler instead of on the next tick.
  let reacting = false;
  function reactNow() {
    if (reacting) return;
    reacting = true;
    const since = ticks;
    Promise.resolve().then(() => {
      reacting = false;
      if (active && ticks === since) runTick();
    });
  }

  // Players shot recently, by when, to blame a Trạng thái hòa bình refusal on. With more than one,
  // the next refusal, once the others have aged out, decides.
  const playerShots = new Map();
  function onNotice(event) {
    if (!active || !event?.srv || !peaceNotice.test(String(event.text ?? '').normalize('NFC').trim())) return;
    const at = now();
    for (const [actor, shotAt] of playerShots) if (at - shotAt > peaceBlameMs) playerShots.delete(actor);
    if (playerShots.size !== 1) {
      if (playerShots.size) note('A player is in Trạng thái hòa bình, but more than one was just shot. Skipping none yet.');
      return;
    }
    const [actor] = playerShots.keys();
    playerShots.clear();
    if (peaceful(actor)) return;
    peaceSkips.set(actor.id, at + peaceSkipMs);
    note(`${actor.name || 'A player'} is in Trạng thái hòa bình. Skipping them for 30 minutes.`);
    reactNow();
  }

  // A targeted monster in sight keeps the sweep from counting as empty.
  // A boss at 0 HP counts as killed, though it can still be hit until it goes.
  function tally(at) {
    for (const actor of scene.list) {
      if (!isMonster(actor)) continue;
      if (!actor.dead && !(isElite(actor) && actor.hp === 0)) {
        seenAlive.add(actor);
        if (isElite(actor) && finite(actor.tx) && finite(actor.ty)) bossSpot = [actor.tx, actor.ty];
      } else if (seenAlive.has(actor) && !counted.has(actor)) {
        counted.add(actor);
        kills[isElite(actor) ? 'elites' : 'normals']++;
      }
      if (valid(actor)) {
        lastSeenAt = at;
        lapClean = false;
      }
    }
  }

  function search(at, moving) {
    if (map?.idle === 'rally') {
      const end = grid.nearestWalkable(...(bossSpot ?? middle)) ?? middle;
      if (distance(end[0], end[1], player) <= 2) {
        message = 'Waiting for the next boss…';
        return;
      }
      message = 'Walking to the boss spot…';
      if (moving || at < patrolRetryAt) return;
      if (!walkToward(end)) {
        patrolRetryAt = at + 1000;
        message = 'No route to the boss spot…';
      }
      return;
    }
    message = `Searching the map for ${targetLabel}s…`;
    if (moving || at < patrolRetryAt) return;
    for (let tries = 0; tries < waypoints.length; tries++) {
      const end = waypoints[waypoint];
      const here = distance(end[0], end[1], player) <= 2;
      if (here) lapReached = true;
      else if (walkToward(end)) return;
      // Reached, or no route there. An empty lap is for the runner to judge.
      const empty = emptySweeps;
      nextWaypoint();
      if (emptySweeps !== empty) return;
    }
    stop('No route to search the rest of the map.');
  }

  // Short legs, so a stopped session doesn't keep walking far. A ready shot cuts a leg short.
  function walkToward([tx, ty]) {
    const path = game.findRoute(tx, ty);
    if (!isTileRoute(path) || path.length < 4 || path.length % 2) return false;
    if (startWalk(path.slice(0, (sweepSteps + 1) * 2))) followLeg();
    return true;
  }

  // Picking up a drop or walking back into the area. Like a patrol, a loot trip only takes shots
  // it can fire from where it is; it never approaches or chases.
  const looting = () => !!pickup || lootExcursion || dropsLeft;
  // With jumping on, a fight with a player stays in the air to dodge their skills, so drops wait
  // until it is over. A pickup already under way still finishes.
  const dueling = () => jumps && !!target && isPlayer(target) && valid(target);
  // How far from the starting tile the character may stand right now.
  const outerLimit = () => Math.max(huntOut ? huntRadius : radius, lootExcursion ? pickupRadius : radius, strayLimit);
  // H5 walks a queued shot toward its target. Toward a player Tự Đánh would hunt, that walk is a hunt too.
  const huntChase = () => !!queued?.aim && hotbar.pending() && hunted(queued.aim) && valid(queued.aim);
  const reach = (x, y) => Math.max(Math.abs(x - anchorX), Math.abs(y - anchorY));

  function pick(at, readyAttacks) {
    const canHitNow = actor => readyAttacks.some(({ known }) => inReach(known.def, actor));
    if (aggressor && (!looting() || canHitNow(aggressor))) return aggressor;
    if (oneShot && monstersOnly && !readyAttacks.length) return null;
    const reachable = actor => !(blocked.get(actor) > at || shotUntil.get(actor) > at);
    // Outside the training area, only a hunted player is approached; anything else waits for the walk back.
    const outside = !inArea(player.tx, player.ty);
    const canChase = actor => !looting() && (hunted(actor) || (!outside && (!oneShot || !isMonster(actor))));
    const current = valid(target) && reachable(target) ? target : null;
    // Players first: any player within the player range outranks every monster, Tinh Anh included.
    // Keep the current one, then take the nearest a ready attack can hit, then the nearest to approach.
    if (playersFirst) {
      if (current && isPlayer(current) && (canHitNow(current) || canChase(current))) return current;
      let rival = null;
      let closestRival = Infinity;
      let rivalInRange = null;
      let closestRivalInRange = Infinity;
      for (const actor of scene.list) {
        if (actor === current || !isPlayer(actor) || !valid(actor) || !reachable(actor)) continue;
        const d = distance(player.tx, player.ty, actor);
        if (d < closestRival && canChase(actor)) { rival = actor; closestRival = d; }
        if (d < closestRivalInRange && canHitNow(actor)) { rivalInRange = actor; closestRivalInRange = d; }
      }
      if (rivalInRange || rival) return rivalInRange ?? rival;
    }
    // A Tinh Anh that a ready attack can hit takes over from normal monsters and keeps every shot until
    // it dies or leaves reach, so its large HP pool isn't left half-done. A player target is kept.
    if (current && (isElite(current) || !isMonster(current)) && canHitNow(current)) return current;
    let nearest = null;
    let closest = Infinity;
    let nearestInRange = null;
    let closestInRange = Infinity;
    let nearestElite = null;
    let closestElite = Infinity;
    for (const actor of scene.list) {
      if (actor === current || !valid(actor) || !reachable(actor)) continue;
      const d = distance(player.tx, player.ty, actor);
      if (d < closest && canChase(actor)) { nearest = actor; closest = d; }
      if (d < closestInRange && canHitNow(actor)) { nearestInRange = actor; closestInRange = d; }
      if (d < closestElite && isElite(actor) && canHitNow(actor)) { nearestElite = actor; closestElite = d; }
    }
    if (nearestElite) return nearestElite;
    if (current && (canHitNow(current) || (!readyAttacks.length && canChase(current)))) return current;
    return nearestInRange ?? (current && canChase(current) ? current : nearest);
  }

  function lootCategory(def) {
    if (def.kind === 2) return 'equip';
    if (def.kind === 13) return 'task';
    if (def.kind === 29 || [16, 17, 18, 52].includes(def.drugType)) return 'drug';
    if ([6, 9, 23, 27, 39].includes(def.kind)) return 'material';
    return 'other';
  }

  function pickDrop() {
    let nearest = null;
    let closest = Infinity;
    const missing = [];
    for (const drop of ground.items.values()) {
      if (!drop || !Number.isSafeInteger(drop.id) || drop.id <= 0 || ground.items.get(drop.id) !== drop
        || attempted.has(drop) || !finite(drop.tx) || !finite(drop.ty)
        || !inArea(drop.tx, drop.ty, pickupRadius)) continue;
      const d = distance(player.tx, player.ty, drop);
      if (d >= closest || ground.waitLeft(drop.id) !== 0 || ground.justSent(drop.id)) continue;
      if (drop.item === -1) {
        if (!wanted.has('money')) continue;
      } else {
        if (!wantsItems || !Number.isSafeInteger(drop.item) || drop.item <= 0) continue;
        if (needsDefs) {
          const def = store.def(drop.item);
          if (!Number.isSafeInteger(def?.kind) || def.kind <= 0) {
            if (!def && missing.length < 8 && !requested.has(drop.item) && typeof store.askDefs === 'function') {
              requested.add(drop.item);
              missing.push(drop.item);
            }
            continue;
          }
          const category = lootCategory(def);
          if (!wanted.has(category)) continue;
          if (category === 'equip' && filterEquip && (
            (loot.minLevel && (!finite(def.limitGrade) || def.limitGrade < loot.minLevel))
            || (loot.minQuality && (!finite(drop.quality) || drop.quality < loot.minQuality))
            || (loot.ownSect && (!finite(def.party) || (def.party !== 0 && def.party !== store.party))))) continue;
        }
      }
      nearest = drop;
      closest = d;
    }
    if (missing.length) store.askDefs(missing);
    return nearest;
  }

  function pickupBusy(at) {
    if (!pickup) return false;
    const { drop, sentAt } = pickup;
    const sent = ground.sentId === drop.id && ground.sentAt !== sentAt;
    if (sent && !pickup.sent) {
      pickup.sent = true;
      pickup.until = at + 900;
    }
    const left = distance(player.tx, player.ty, drop);
    if (!pickup.sent && left < pickup.left) {
      pickup.left = left;
      pickup.stalledMs = 0;
    } else if (!pickup.sent && (player.moving || game.route || pickup.stuck)) {
      pickup.stalledMs += at - pickup.checkedAt;
    }
    pickup.checkedAt = at;
    const present = ground.items.get(drop.id) === drop;
    if (!present || ground.waitLeft(drop.id) > 0 || at >= pickup.until || pickup.stalledMs >= pickupStallMs
      || (!pickup.sent && ground.want !== drop.id)) {
      if (lootExcursion && player.moving) game.haltHere();
      if (present && pickup.sent) refused(drop);
      releasePickup();
      // Removal isn't proof we received it; a timed-out or denied drop should not stall combat.
      lootAfter = at + (present ? 1500 : 300);
      return false;
    }
    message = `Picking up ${drop.label || 'loot'}…`;
    return true;
  }

  // A protected drop waits out its notice in pickDrop before the next send.
  function refused(drop) {
    const sends = (refusals.get(drop) ?? 0) + 1;
    refusals.set(drop, sends);
    if (sends < pickupSends) attempted.delete(drop);
    else note(`${drop.label || 'A drop'} was refused ${sends} times. Leaving it.`);
  }

  function startPickup(at) {
    if (!loot || pickup || at < lootAfter || ground.want !== 0 || dueling()) return false;
    const drop = pickDrop();
    if (!drop) return false;
    attempted.add(drop);
    approach = null;
    pickup = {
      drop, sentAt: ground.sentAt, until: Infinity, sent: false,
      left: distance(player.tx, player.ty, drop), stalledMs: 0, checkedAt: at,
    };
    walkToDrop();
    return keepInArea(at) || pickupBusy(at) || lootExcursion || player.moving || !!game.route;
  }

  // H5 keeps the drop queued (ground.want) until we step onto its tile, from any walk. A shot
  // can cut the loot walk short without dropping the pick, so walk on, then back into the area.
  // If H5 didn't start a walk, wait out the stall limit instead of asking again.
  function continueTrip(at) {
    if (pickup) {
      message = `Picking up ${pickup.drop.label || 'loot'}…`;
      if (pickup.sent || pickup.stuck || ground.want !== pickup.drop.id || player.moving || game.route
        || hotbar.pending()) return true;
      walkToDrop();
      return true;
    }
    if (inArea(player.tx, player.ty) || !(huntOut || strayLimit || (lootExcursion && !dropsLeft))) return false;
    returnToArea(at);
    return true;
  }

  function walkToDrop() {
    ground.goPick(pickup.drop.id);
    pickup.stuck = !game.route;
    followLeg();
  }

  function followLeg() {
    leg = isTileRoute(game.route) ? game.route : null;
    legToward = null;
    if (leg) watchShotFrame();
  }

  function support(at) {
    const hurt = player.hp / player.maxHp < healBelow && at >= healAfter;
    const due = ({ kind, known }) => kind === 'heal' ? hurt
      : kind === 'buff' && confirming?.id !== known.def.id && !(buffSkips.get(known.def.id)?.until > at)
        && buffLeft(known.def.id, at) < buffLeadMs;
    const usable = equipped().filter(entry => entry.known.mpCost <= model.mp && ready(entry) && due(entry));
    return usable.find(entry => entry.kind === 'heal') ?? usable[0];
  }

  // aim is the target H5 casts an attack at, whether or not one-shot farming tracks it as actor.
  function sent(entry, at, actor, aim = null) {
    const { kind, known } = entry;
    casts++;
    rejected = 0;
    lastSentAt = at;
    if (kind === 'attack') lastShot = { entry, actor, aim };
    if (aim && isPlayer(aim)) playerShots.set(aim, at);
    // One shot won't kill a Tinh Anh, so it isn't skipped like a normal monster.
    if (actor && !isElite(actor)) shotUntil.set(actor, at + shotGraceMs);
    if (kind === 'buff') confirming = { id: known.def.id, name: known.def.name || 'The buff', until: at + buffConfirmMs };
    if (kind === 'heal') healAfter = at + 1000;
  }

  function cast(entry, at, actor = null, walk = null) {
    const { known } = entry;
    const sentAt = known.sentAt;
    lastTried.set(known, at);
    const aim = entry.kind === 'attack' ? scene.target : null;
    // Same skill routine as the hotbar, without selecting a new default attack or using quick items.
    casting = true;
    try { hotbar.cast(known); }
    finally { casting = false; }
    if (known.sentAt > sentAt) {
      sent(entry, at, actor, aim);
      if (actor || loot) {
        // Keep a ready follow-up shot ahead of movement. Otherwise use the gap to walk.
        if (active && game.canAct && !aggressor && !game.autoAttack && !game.keyWalking && !game.stickHeld
          && !player.dead && !player.jumping && !player.moving && !game.route && !hotbar.pending()
          && !shotReady(at)) walkGap(at, actor);
        recheckShot = true;
        watchShotFrame();
      }
    } else if (hotbar.pending()) {
      queued = { entry, sentAt, actor, walk, aim };
      if (stopRedirectedShot()) return;
      if (actor || walk) watchShotFrame();
    } else rejectedCast(at, 'The client did not accept the skills.');
  }

  // A stun or another client state can refuse casts for a while. Back off, then try again.
  function rejectedCast(at, reason) {
    if (++rejected < 6) {
      retryAt = at + 200;
      return;
    }
    rejected = 0;
    retryAt = at + 3000;
    note(`${reason} Trying again in 3 s.`);
  }

  // Like a Moonwalk patrol, walk only in the gap after a shot. A loot trip or a wanted drop
  // takes the gap before a patrol leg; without One-shot farming, there is no patrol.
  function walkGap(at, actor) {
    if (continueTrip(at) || startPickup(at) || !actor || dropsLeft) return;
    patrol(at, 2);
  }

  const inReach = (def, actor) => (worldX(actor) - worldX(player)) ** 2 + (worldY(actor) - worldY(player)) ** 2
    <= (def.range * 25) ** 2;

  function shotReady(at) {
    const readyAttacks = skills().filter(entry => entry.known.mpCost <= model.mp && ready(entry));
    const next = readyAttacks.length && pick(at, readyAttacks);
    return !!next && readyAttacks.some(({ known }) => inReach(known.def, next));
  }

  // H5 can trim a walk for a queued cast if the next waypoint is already in range.
  // Use its shorter retry range conservatively, so a shot near the edge can't start a chase.
  function canQueueOnLeg(def, actor) {
    if (!player.moving || player.path !== leg || !Number.isInteger(player.pi) || player.pi < 0) return false;
    const i = Math.min(player.pi * 2, leg.length - 2);
    const x = worldX(actor), y = worldY(actor);
    const reach = (Math.max(def.range - 2, 1) * 25) ** 2;
    return (x - worldX(player)) ** 2 + (y - worldY(player)) ** 2 <= reach
      && (x - leg[i] * 25) ** 2 + (y - leg[i + 1] * 25) ** 2 <= reach;
  }

  // Like H5's own skill approach, walk until a tile inside the skill's range, but only on a
  // route that stays in the area. The offline Tự Đánh also walks only to targets inside it.
  function routeTo(actor, def, limit = radius) {
    const end = scene.grid.nearestWalkable(actor.tx, actor.ty);
    const path = end && game.findRoute(end[0], end[1]);
    if (!isTileRoute(path) || path.length < 2 || path.length % 2) return null;
    const stand = Math.max(def.range - 1, 1);
    let last = path.length / 2 - 1;
    for (let i = 0; i <= last; i++) {
      if ((path[i * 2] - actor.tx) ** 2 + (path[i * 2 + 1] - actor.ty) ** 2 <= stand ** 2) { last = i; break; }
    }
    const route = path.slice(0, (last + 1) * 2);
    return routeInArea(route, limit) ? route : null;
  }

  function approachTo(actor, def, at) {
    if (jumpTo(actor, def, at)) return;
    message = `Approaching ${actor.name || targetLabel}…`;
    if (approach?.actor === actor && player.moving
      && (at < approach.at + 400 || (approach.tx === actor.tx && approach.ty === actor.ty))) return;
    const route = routeTo(actor, def, hunted(actor) ? huntRadius : radius);
    if (route && route.length < 4 && player.moving) return;
    if (!route || route.length < 4) {
      blocked.set(actor, at + 3000);
      approach = null;
      if (player.moving) game.haltHere();
      return;
    }
    if (!startWalk(route)) {
      blocked.set(actor, at + 3000);
      return;
    }
    approach = { actor, tx: actor.tx, ty: actor.ty, at, out: !routeInArea(route) };
    if (approach.out) huntOut = true;
  }

  // Khinh công to a tile inside the skill's reach of a player, within the same limit as walking
  // there. The character can't cast in the air, and the offline server doesn't let players hit it.
  // Even a player a tile out of reach is jumped to, so a fight stays in the air. Returns false to
  // walk instead: no Thể lực, a map without jumping, a landing outside the area, or nothing gained.
  function jumpTo(actor, def, at) {
    if (!jumps || !isPlayer(actor) || looting() || leg || at < jumpAfter) return false;
    const dx = actor.tx - player.tx;
    const dy = actor.ty - player.ty;
    const gap = Math.hypot(dx, dy);
    const stand = Math.max(def.range - 1, 1);
    if (gap <= stand) return false;
    const scale = (gap - stand) / gap;
    // H5 shortens a jump past its 20-tile limit or onto a wall, and reports whether it can go now.
    const landing = leaper.preview(player.tx + Math.round(dx * scale), player.ty + Math.round(dy * scale), {});
    if (!landing?.ok || !Number.isSafeInteger(landing.x) || !Number.isSafeInteger(landing.y)
      || !inArea(landing.x, landing.y, hunted(actor) ? huntRadius : radius)
      || Math.hypot(actor.tx - landing.x, actor.ty - landing.y) > gap - 0.5) return false;
    message = `Jumping to ${actor.name || targetLabel}…`;
    if (player.moving || game.route) {
      game.haltHere();
      approach = null;
      return true;
    }
    if (stillSince === null || at - stillSince < jumpSettleMs) return true;
    if (!inArea(landing.x, landing.y)) huntOut = true;
    leaping = true;
    let sent = false;
    try { sent = leaper.tryJump(landing.x, landing.y) === true; }
    finally { leaping = false; }
    if (!active) return true;
    if (!sent) {
      jumpAfter = at + jumpRetryMs;
      return false;
    }
    approach = null;
    leap = { actor, x: landing.x, y: landing.y, at };
    watchShotFrame();
    return true;
  }

  // Keep jumping on the spot while fighting a player in reach, like H5's own jump button. Skills
  // still fire in the air, and a ready one goes first. A jump dodges the player's skills, so it
  // spends Thể lực down to the last jump.
  function hop(actor, at) {
    if (!jumps || !isPlayer(actor) || looting() || leg || leap || player.moving || game.route || hotbar.pending()
      || game.canAct !== true || at < hopAfter || stillSince === null || at - stillSince < jumpSettleMs) return;
    const { state } = leaper;
    const cost = finite(leaper.cost, 1) ? leaper.cost : 20;
    if (state?.permit !== true || (state.free !== true && !(state.pp >= cost))) return;
    leaping = true;
    let sent = false;
    try { sent = leaper.tryJump(player.tx, player.ty) === true; }
    finally { leaping = false; }
    if (!active) return;
    if (!sent) {
      hopAfter = at + jumpRetryMs;
      return;
    }
    leap = { actor, x: player.tx, y: player.ty, at, hop: true };
    watchShotFrame();
  }

  // Movement waits for the landing; casts at targets in reach don't. The client ends the flight at
  // once if the server refuses it, short of the landing tile and the 500 ms minimum.
  function inFlight(at) {
    if (player.jumping || leaper.isFlying(player)) {
      if (at - leap.at >= leapLimitMs && !leap.late) {
        // A hidden tab can hold the client's flight. Wait for the landing, then walk for a while.
        leap.late = true;
        jumpAfter = hopAfter = at + jumpPauseMs;
        note('A jump has not landed after 5 s. Waiting for it, then walking instead of jumping for a minute.');
      }
      if (leap.late) message = 'Waiting for the jump to land…';
      return true;
    }
    const refused = at - leap.at < minFlightMs || distance(leap.x, leap.y, player) > 1;
    leapRefusals = refused ? leapRefusals + 1 : 0;
    if (leapRefusals >= leapRefusalLimit) {
      leapRefusals = 0;
      if (leap.hop) hopAfter = at + jumpRetryMs;
      else jumpAfter = at + jumpRetryMs;
    }
    leap = null;
    stillSince = refused ? at : -Infinity;
    return false;
  }

  function startWalk(route) {
    walking = true;
    try { game.startRoute(route); }
    finally { walking = false; }
    if (game.route === route) return true;
    // Each caller picks another walk or waits before asking again.
    patrolRetryAt = Math.max(patrolRetryAt, now() + 1000);
    note('The client did not start a walk. Trying again.');
    return false;
  }

  function startPatrolLeg(end, steps) {
    if (!end || !inArea(end[0], end[1]) || (end[0] === player.tx && end[1] === player.ty)) return false;
    const path = game.findRoute(end[0], end[1]);
    if (!isTileRoute(path) || path.length < 4 || !routeInArea(path)) return false;
    // Short legs keep a walk from continuing far if the session ends mid-route.
    message = 'Patrolling the training area…';
    if (startWalk(path.slice(0, (steps + 1) * 2))) followLeg();
    return true;
  }

  function patrol(at, steps = patrolSteps) {
    if (anywhere) return huntLeg(at, steps);
    const afterShot = steps < patrolSteps;
    message = 'Waiting for a route inside the training area…';
    if (at >= patrolRetryAt) {
      for (let i = 0; i < patrolPoints.length; i++, nextPatrolPoint()) {
        const [dx, dy] = patrolPoints[patrolIndex];
        const end = scene.grid.nearestWalkable(Math.max(0, anchorX + dx * radius), Math.max(0, anchorY + dy * radius));
        if (startPatrolLeg(end, steps)) return true;
      }
    }
    if (afterShot && at >= patrolRetryAt) {
      // A wall can block the outward waypoints without blocking every adjacent tile.
      for (let i = 0; i < patrolPoints.length; i++) {
        const [dx, dy] = patrolPoints[(patrolIndex + i) % patrolPoints.length];
        const tx = player.tx + dx, ty = player.ty + dy;
        if (tx < 0 || ty < 0 || !inArea(tx, ty)) continue;
        const end = scene.grid.nearestWalkable(tx, ty);
        if (end?.[0] === tx && end[1] === ty && startPatrolLeg(end, steps)) return true;
      }
    }
    if (at >= patrolRetryAt) patrolRetryAt = at + 1000;
    return false;
  }

  // One-shot farming over a whole map: instead of a patrol loop, a short leg toward the nearest target not
  // just shot, or any target if all were. A ready shot cuts it short. With none in sight, the sweep.
  // A monster with no route is skipped for 3 s, like a failed approach.
  function huntLeg(at, steps) {
    let nearest = null;
    let closest = Infinity;
    let fresh = null;
    let closestFresh = Infinity;
    for (const actor of scene.list) {
      if (!valid(actor) || blocked.get(actor) > at) continue;
      const d = distance(player.tx, player.ty, actor);
      if (d < closest) { nearest = actor; closest = d; }
      if (d < closestFresh && !(shotUntil.get(actor) > at)) { fresh = actor; closestFresh = d; }
    }
    const actor = fresh ?? nearest;
    if (!actor) return search(at, false);
    // Already beside it: the next ready skill goes there.
    if (closestFresh < 2 || (!fresh && closest < 2)) {
      message = `Waiting for a skill for ${actor.name || `the next ${targetLabel}`}…`;
      return;
    }
    message = `Moving to the next ${targetLabel}…`;
    if (at < patrolRetryAt) return;
    const path = game.findRoute(actor.tx, actor.ty);
    if (!isTileRoute(path) || path.length < 4 || path.length % 2) {
      blocked.set(actor, at + 3000);
      return;
    }
    if (startWalk(path.slice(0, (steps + 1) * 2))) {
      followLeg();
      legToward = actor;
    }
  }

  // Check for interruptions and cast-to-walk handoffs on visible frames. The normal
  // timer still handles hidden tabs, other actions, and stalled routes.
  function watchShotFrame() {
    if (!active || shotFrame !== null || document.visibilityState !== 'visible'
      || typeof requestAnimationFrame !== 'function') return;
    shotFrame = requestAnimationFrame(() => {
      shotFrame = null;
      if (!active || document.visibilityState !== 'visible') return;
      const at = now();
      const sent = (queued?.actor || queued?.walk) && queued.entry.known.sentAt > queued.sentAt;
      const redirected = queued?.walk && game.route && !legPrefix(game.route, queued.walk);
      const arrived = (leg || legStopping) && !player.moving && !game.route;
      const landed = leap && !player.jumping && !leaper.isFlying(player);
      if (recheckShot || sent || redirected || arrived || landed
        || (leg && !hotbar.pending() && game.canAct && at >= retryAt && shotReady(at))) runTick();
      if (active && (leg || legStopping || leap || queued?.actor || queued?.walk || recheckShot)) watchShotFrame();
    });
  }

  function haltLeg() {
    if (!leg) return;
    game.haltHere();
    leg = null;
    legStopping = !!(player.moving || game.route);
    if (legStopping) watchShotFrame();
  }

  function legPrefix(route, walk) {
    if (!isTileRoute(route) || route.length > walk.length || route.length % 2) return false;
    return route.every((tile, i) => tile === walk[i]);
  }

  // When the server refuses a shot because it can't find the target, H5 casts it again once, for up
  // to 2.5 s after sending it, and walks closer first if it has to. That walk and cast are ours.
  function adoptRetry() {
    if (!lastShot || !hotbar.pending() || game.nowMs - lastShot.entry.known.sentAt > castRetryMs) return false;
    const { entry, actor, aim } = lastShot;
    queued = { entry, sentAt: entry.known.sentAt, actor, walk: null, aim };
    lastShot = null;
    note('The server refused a shot, so the game walked closer to cast it again.');
    if (actor) watchShotFrame();
    return true;
  }

  // H5 can turn a queued shot into a chase. Halt it each time; the cast fires from here or the client drops it.
  function stopRedirectedShot() {
    if (!queued?.walk || !hotbar.pending() || !game.route || legPrefix(game.route, queued.walk)) return false;
    game.haltHere();
    note('The client tried to chase a queued shot. Halted the chase.');
    return true;
  }

  function returnToArea(at) {
    message = 'Returning to the training area…';
    if (player.moving || game.route || at < returnAfter) return;
    const clamp = (value, anchor) => Math.min(anchor + radius, Math.max(anchor - radius, value));
    const edge = scene.grid.nearestWalkable(clamp(player.tx, anchorX), clamp(player.ty, anchorY));
    // Try the nearby edge first, then toward the anchor, and the other way round after a stalled
    // walk back. Stop at the first tile back inside. A route that stays where the character may
    // stand goes first; otherwise take the way around.
    const ends = returnStalls % 2 ? [[anchorX, anchorY], edge] : [edge, [anchorX, anchorY]];
    let detour = null;
    for (const end of ends) {
      const path = end && game.findRoute(end[0], end[1]);
      if (!isTileRoute(path) || path.length < 4 || path.length % 2) continue;
      let wide = false;
      for (let i = 0; i < path.length; i += 2) {
        if (!inArea(path[i], path[i + 1], outerLimit())) wide = true;
        if (!inArea(path[i], path[i + 1])) continue;
        const route = path.slice(0, i + 2);
        if (!wide) return walkBack(route, at);
        detour ??= route;
        break;
      }
    }
    if (detour) {
      for (let i = 0; i < detour.length; i += 2) strayLimit = Math.max(strayLimit, reach(detour[i], detour[i + 1]));
      note('Walking back into the training area the long way around.');
      return walkBack(detour, at);
    }
    returnAfter = at + returnRetryMs;
    message = 'No route back into the training area yet. Trying again…';
    note('No route back into the training area. Trying again.');
  }

  function walkBack(route, at) {
    movingSince = null;
    if (startWalk(route)) followLeg();
    else returnAfter = at + returnRetryMs;
  }

  // H5 walks a queued shot toward its target until it is in reach, dead, or out of sight, and walks again
  // every 400 ms however often it is halted, which held the character at the edge. Walking a route of
  // our own drops the shot: a step toward the starting tile, or the chase's own first step from there.
  function dropChase() {
    const home = game.findRoute(anchorX, anchorY);
    const route = isTileRoute(home) && home.length >= 4 && home.length % 2 === 0 ? home : game.route;
    if (queued) queued.dropped = true;
    if (isTileRoute(route) && route.length >= 4 && startWalk(route.slice(0, 4))) followLeg();
    else game.haltHere();
  }

  // Something else left the character outside where it may stand. Walk back instead of stopping.
  function strayed(at) {
    strayLimit = reach(player.tx, player.ty);
    note(`Ended up outside the training area at ${player.tx}, ${player.ty}. Walking back.`);
    if (hotbar.pending()) dropChase();
    else if (player.moving || game.route) game.haltHere();
    releasePickup();
    approach = leg = target = null;
    returnAfter = Math.min(returnAfter, at);
  }

  // Only pickup walks, player hunts, and their return may leave the area. H5 halts at the current tile.
  function keepInArea(at) {
    if (!player.moving || !isTileRoute(game.route)) return false;
    if (routeInArea(game.route) || (huntOut && routeInArea(game.route, huntRadius))
      || (strayLimit && routeInArea(game.route, strayLimit))) return false;
    const limit = Math.max(huntOut ? huntRadius : radius,
      pickup || (lootExcursion && !inArea(player.tx, player.ty)) ? pickupRadius : radius);
    if (limit === pickupRadius && routeInArea(game.route, limit)) {
      lootExcursion = true;
      return false;
    }
    if (hotbar.pending()) {
      dropChase();
      note('The game chased a shot past the training area. Dropped it.');
    } else {
      game.haltHere();
      // If H5 kept walking, the next tick halts it again, and a step past the edge is walked back.
      if (isTileRoute(game.route) && !routeInArea(game.route, limit)) {
        message = 'Stopping at the training area boundary…';
        note('The client kept walking past the training area boundary. Halting it.');
      }
    }
    approach = null;
    if (leg) {
      leg = null;
      nextPatrolPoint();
    }
    if (pickup) {
      releasePickup();
      lootAfter = at + 1500;
    }
    return true;
  }

  // Dying pauses training. Reviving on the same map inside the training area resumes it with the
  // same settings, wherever the game stands the character up and whoever chose Hồi sinh.
  function handleDeath() {
    if (!death) {
      note('Character died.');
      releasePickup();
      death = { requested: false, manual: false, town: false };
      target = aggressor = queued = confirming = approach = leg = leap = null;
      legStopping = recheckShot = false;
      shotUntil = new WeakMap();
      movingSince = null;
      rejected = 0;
    }
    if (death.requested || death.manual || death.town) return;
    const rose = revive === true;
    if (!rose && townOnDeath !== true) return waitForRevive('Character died.');
    if (blockingDialog()) {
      message = `Close the game dialog to ${rose ? 'revive' : 'return to town'} automatically…`;
      return;
    }
    // Normal field revive: the client enables this button only if a rose is available
    // or the server marks the revive free. Other modes can use different items or rules.
    const prompts = [...document.querySelectorAll('.pk-revive, .pb-revive')].filter(isVisible);
    if (!prompts.length) {
      message = 'Waiting for the Hồi sinh prompt…';
      return;
    }
    if (prompts.length !== 1 || !prompts[0].matches('.pk-revive:not(.is-cisha)')) {
      return waitForRevive(`This mode does not support ${rose ? 'automatic Hoa Hồng revival' : 'returning to town automatically'}.`);
    }
    let reason = 'Character died.';
    if (rose) {
      const here = prompts[0].querySelector('button.pk-rv-here');
      reason = !here || !isVisible(here) ? 'The in-place revive button is unavailable.'
        : here.disabled || here.classList.contains('is-off') ? 'No Hoa Hồng available.' : '';
      if (!reason) {
        // One request per death. If it doesn't take, the game's own choices and countdown stay in charge.
        death.requested = true;
        message = 'Reviving with Hoa Hồng…';
        here.click();
        return;
      }
    }
    // The player asked to walk back after a death in town, so skip the countdown: press Về thành once.
    // The session then ends as a trip to town once the game moves the character.
    if (townOnDeath !== true) return waitForRevive(reason);
    const town = prompts[0].querySelector('button.pk-rv-town');
    if (!town || !isVisible(town) || town.disabled || town.textContent?.trim() !== 'Về thành') {
      return waitForRevive(rose ? reason : 'The Về thành button is unavailable.');
    }
    death.town = true;
    message = `${rose ? `${reason} ` : ''}Returning to town…`;
    town.click();
  }

  function waitForRevive(reason) {
    death.manual = true;
    message = `${reason} Revive here to keep training…`;
  }

  function tick() {
    recheckShot = false;
    const at = now();
    if (at >= expires) return stop('Panel disconnected. Training stopped.');
    const reason = guard();
    // While dead, only the game's own return to town, after its countdown or Về thành, moves the character
    // to a new map. The session waits out the load, then ends.
    if (reason === gameChanged && death && window.vlcm === client && tiedToCharacter()) {
      if (game.loading) {
        message = 'Loading the map…';
        return;
      }
      sentToTown = true;
      return stop('Sent to town after dying. Training stopped.');
    }
    if (reason) return stop(reason);
    const waiting = unsettled();
    if (waiting) {
      message = `${waiting} Waiting for it to recover…`;
      note(waiting);
      return;
    }
    const jumper = autoJump();
    if (jumper) {
      message = `Turn off the game’s ${jumper} to keep training…`;
      note(`The game’s ${jumper} is on.`);
      return;
    }
    if (player.dead) return handleDeath();
    if (death) {
      if (!validHealth() || game.canAct !== true) return;
      death = null;
      note('Revived.');
      message = `Revived. Looking for ${targetLabel}s…`;
    }
    if (!validHealth()) {
      message = 'Character health is unavailable. Waiting for it to recover…';
      note('Character health is unavailable.');
      return;
    }
    if (map) tally(at);
    if (game.autoAttack) pause('an attack Tự Đánh did not start', false);
    else if (!queued && hotbar.pending() && !adoptRetry()) pause('a skill Tự Đánh did not cast', false);
    else if (game.keyWalking) pause('manual movement', false);
    const airborne = !!leap && inFlight(at);
    if (!active) return;
    if (!leap && (player.jumping || (jumps && leaper.isFlying(player)))) pause('a jump Tự Đánh did not send', false);
    if (paused(at)) return;
    if (huntChase()) huntOut = true;
    if (!airborne && !inArea(player.tx, player.ty, outerLimit())) strayed(at);
    const moving = player.moving || game.route;
    if (moving || airborne) stillSince = null;
    else stillSince ??= at;
    if (!moving) legStopping = false;
    if (!moving || game.route !== leg) leg = null;
    if (stopRedirectedShot()) return;
    if (moving || hotbar.pending()) {
      if (movingSince === null || player.tx !== lastX || player.ty !== lastY) movingSince = at;
      if (at - movingSince >= 8000) {
        // A stalled route is a failed approach, not a failed session. Do not submit
        // another action while the client still owns a queued cast.
        if (hotbar.pending()) {
          message = 'Waiting for the queued cast…';
          return;
        }
        if (approach) blocked.set(approach.actor, at + 3000);
        game.haltHere();
        if (!inArea(player.tx, player.ty) && ((lootExcursion && !pickup) || (huntOut && !approach) || strayLimit)) {
          // The next walk back starts from the other end.
          returnStalls++;
          returnAfter = at + 1000;
          note('The walk back into the training area stalled. Trying another way.');
        }
        approach = null;
        if (leg) {
          // A stalled leg toward a monster skips that monster. Any other skips its waypoint.
          if (legToward) blocked.set(legToward, at + 3000);
          else nextPatrolPoint();
          leg = null;
        }
        releasePickup();
        movingSince = at;
        message = 'Route stalled. Looking for another target…';
        return;
      }
    } else movingSince = null;
    lastX = player.tx;
    lastY = player.ty;

    // A submitted cast advances sentAt; damage, hit animations, and HP deltas are not gates.
    if (queued && queued.entry.known.sentAt > queued.sentAt) {
      sent(queued.entry, at, queued.actor, queued.aim);
      queued = null;
    }
    // A sent buff that never shows up is an ambiguous outcome; don't keep paying MP for it on every
    // cooldown. Try it again later, waiting longer after each miss.
    if (confirming && buffLeft(confirming.id, at) >= buffLeadMs) {
      buffSkips.delete(confirming.id);
      confirming = null;
    } else if (confirming && at >= confirming.until) {
      const fails = buffSkips.get(confirming.id)?.fails ?? 0;
      const wait = buffRetryMs[Math.min(fails, buffRetryMs.length - 1)];
      buffSkips.set(confirming.id, { fails: fails + 1, until: at + wait });
      note(`${confirming.name} did not apply. Trying it again in ${wait / 1000} s.`);
      confirming = null;
    }
    keepInArea(at);
    if (!active) return;
    pickupBusy(at);
    dropsLeft = !!loot && !pickup && ground.want === 0 && !dueling() && !!pickDrop();
    if (lootExcursion && !pickup && inArea(player.tx, player.ty)) lootExcursion = false;
    if (huntOut && inArea(player.tx, player.ty) && !approach?.out && !leap && !huntChase()) huntOut = false;
    if (inArea(player.tx, player.ty)) strayLimit = returnStalls = 0;
    if (hotbar.pending() || (moving && !approach && !leg)) {
      if (hotbar.pending() || !looting()) {
        message = moving && !hotbar.pending() ? 'Moving…' : `Approaching ${target?.name || 'target'}…`;
      }
      return;
    }
    if (queued) {
      if (!queued.dropped) rejectedCast(at, 'The client could not cast the queued skill.');
      queued = null;
    }
    if (game.canAct !== true || at < retryAt) return;
    if (!moving || leg) {
      const boost = support(at);
      if (boost) {
        // Attacks hold for the rest of the gap, so a due buff isn't crowded out.
        if (boost.kind === 'buff' && at - lastSentAt < buffGapMs) {
          message = `Waiting to cast ${boost.known.def.name || 'support skill'}…`;
          return;
        }
        haltLeg();
        if (player.moving) return;
        message = `Casting ${boost.known.def.name || 'support skill'}…`;
        return cast(boost, at);
      }
    }
    // Standing still never patrols, so a wanted drop goes first. The walk still fires like a leg.
    if (!oneShot && !moving && !airborne && startPickup(at)) return;

    const equipped = skills();
    if (aggressor && (!attackable(aggressor) || blocked.get(aggressor) > at)) aggressor = null;
    if (!equipped.length) {
      message = 'No attack skills on the hotbar. Put one on keys 1–0 to keep training…';
      note('No attack skills on the hotbar.');
      return;
    }
    const affordable = equipped.filter(({ known }) => known.mpCost <= model.mp);
    const readyAttacks = affordable.filter(ready);
    target = pick(at, readyAttacks);
    if (!target && airborne) return;
    if (!target) {
      if (approach && player.moving) game.haltHere();
      approach = null;
      if (continueTrip(at) || (!moving && startPickup(at))) return;
      if (dropsLeft) {
        message = 'Picking up loot…';
        // A patrol leg gives way to a drop that can be picked up now.
        if (at >= lootAfter) haltLeg();
        return;
      }
      if (anywhere && !oneShot) {
        if (leg) return;
        return search(at, moving);
      }
      if (!oneShot) {
        message = `Waiting for ${targetLabel}s…`;
        return;
      }
      if (leg) {
        if (!anywhere) message = 'Patrolling the training area…';
        return;
      }
      if (!moving) patrol(at);
      return;
    }
    message = target === aggressor ? `Fighting back ${target.name || 'attacker'}` : `Fighting ${target.name || targetLabel}`;
    if (scene.target !== target) game.setTarget(target);
    if (scene.target !== target || !eligible(target)) {
      note(`Could not select ${target.name || `the ${targetLabel}`}. Skipping it for 3 s.`);
      blocked.set(target, at + 3000);
      if (target === aggressor) aggressor = null;
      target = null;
      return;
    }

    if (!affordable.length) {
      if (target === aggressor) haltLeg();
      if (approach && moving) game.haltHere();
      approach = null;
      message = 'Waiting for MP to recover…';
      return;
    }
    // Of the attacks that can fire, the one tried longest ago goes next, so a skill passed over
    // for cooldown or reach isn't sent to the back of the hotbar order. Untried skills go by slot.
    const waited = ({ known }) => lastTried.get(known) ?? -Infinity;
    const nextInRotation = entries => entries.reduce((next, entry) => !next || waited(entry) < waited(next) ? entry : next, null);
    const action = nextInRotation(readyAttacks.filter(({ known }) => inReach(known.def, target)));
    if (!action) {
      if (airborne) {
        if (!leap.hop) message = `Jumping to ${leap.actor.name || targetLabel}…`;
        return;
      }
      // A gap with no immediate shot goes to a wanted drop before any approach.
      if (!moving && startPickup(at)) return;
      // Otherwise keep the existing approach and cooldown behavior.
      const { def } = nextInRotation(readyAttacks.length ? readyAttacks : affordable).known;
      if (!inReach(def, target)) approachTo(target, def, at);
      else {
        if (target === aggressor) haltLeg();
        hop(target, at);
      }
      return;
    }
    const monster = oneShot && isMonster(target) ? target : null;
    // Only one-shot farming patrols, so without it the only legs are loot walks.
    if (leg && isMonster(target) && canQueueOnLeg(action.known.def, target)) {
      return cast(action, at, monster, leg);
    }
    if (leg) {
      haltLeg();
      // H5 can finish its current step after halting. Recheck range from the stopped tile.
      if (player.moving || !inReach(action.known.def, target)) return;
    }
    if (approach && moving) game.haltHere();
    approach = null;
    cast(action, at, monster);
    // Like a Moonwalk step, the jump follows the cast at once.
    if (active && !queued) hop(target, at);
  }

  function runTick() {
    ticks++;
    lastTick = now();
    try {
      tick();
      errorSince = null;
    } catch (error) {
      // The client can be mid-update for a moment. Only an error that keeps coming back ends the session.
      errorSince ??= lastTick;
      note(`Skipped a tick after an error: ${error?.message ?? error}`);
      if (lastTick - errorSince >= errorLimitMs) stop('Combat state changed. Training stopped.');
    }
  }

  // The phó bản HUD, from the server's dungeon state. Đã hạ counts every kill on the map, bosses
  // included. The wave is labeled BOSS, Tầng, or Lượt, and is the current wave, not a kill count.
  // A dungeon can show either part alone: Lưỡng Nghi shows only `Lượt: n/5`, then `BOSS: 5/5`.
  // Null without the HUD.
  function readHud() {
    for (const line of document.querySelectorAll('.pb-hud-line')) {
      if (!isVisible(line)) continue;
      const text = String(line.textContent ?? '').normalize('NFC');
      const killed = /Đã hạ:\s*(\d+)\/(\d+)/.exec(text);
      const wave = /(BOSS|Tầng|Lượt):\s*(\d+)\/(\d+)/.exec(text);
      if (!killed && !wave) continue;
      const hud = {
        killed: killed ? Number(killed[1]) : null, total: killed ? Number(killed[2]) : null,
        stage: wave ? wave[1] : null, round: wave ? Number(wave[2]) : null, rounds: wave ? Number(wave[3]) : null,
      };
      if (killed && !(Number.isSafeInteger(hud.total) && hud.total > 0 && hud.killed <= hud.total)) return null;
      if (wave && !(Number.isSafeInteger(hud.rounds) && hud.rounds > 0 && hud.round <= hud.rounds)) return null;
      return hud;
    }
    return null;
  }

  // A gate the server opens once the map is cleared, like the way to the next Doanh Trại floor. H5 marks
  // each of the map's gates closed or open from the server's gate list. Null until it has.
  function gateOpen() {
    const trans = Array.isArray(scene.info?.trans) ? scene.info.trans : [];
    const gate = trans.find(entry => entry?.x === map.gate.tx && entry.y === map.gate.ty);
    return typeof gate?.closed === 'boolean' ? !gate.closed : null;
  }

  const status = () => ({
    active, message, casts, sentToTown, events: events.map(event => ({ ...event })),
    stats: {
      ms: (stats.endedAt ?? now()) - stats.startedAt, copper: stats.copper, exp: stats.exp,
    },
    // looting: wanted drops are still in sight, and bossDown: a boss at 0 HP can still be hit. Either
    // way, the runner lets a finished phase go on.
    ...(map && {
      progress: {
        ...kills, emptySweeps, idleMs: Math.max(0, now() - lastSeenAt), looting: active && looting(),
        bossDown: active && scene.list.some(actor => actor?.hp === 0 && valid(actor)), hud: readHud(),
        ...(map.gate && { gateOpen: gateOpen() }),
      },
    }),
  });
  window[key] = {
    runId, stop, status,
    renew() {
      if (!active) return;
      const at = now();
      if (at >= expires) return stop('Panel disconnected. Training stopped.');
      expires = at + leaseMs;
      // A panel check can advance training if Chrome delayed the hidden game's timer.
      if (document.visibilityState === 'hidden' && at - lastTick >= 400) runTick();
    },
  };
  window.addEventListener('click', manualClick, true);
  window.addEventListener('keydown', manualKey, true);
  if (hasInputEvents) {
    bus.on('self:walk', onWalk);
    bus.on('self:jump', onJump);
    bus.on('pad:act', onPad);
    bus.on('combat:swing', onAttacked);
    bus.on('combat:hit', onAttacked);
    bus.on('self:attr', onAttr);
    bus.on('notice', onNotice);
  }
  window.addEventListener('pagehide', pageHidden);
  note(`Started at ${anchorX}, ${anchorY}.`, true);
  timer = setInterval(runTick, 80);
  // The panel can remember the training spot to walk back to.
  const info = scene.info;
  const spot = info?.id === sceneId && Number.isSafeInteger(anchorX) && Number.isSafeInteger(anchorY)
    ? { sceneId, sceneName: typeof info.name === 'string' ? info.name : '', tx: anchorX, ty: anchorY }
    : null;
  return { ...status(), spot };
}
