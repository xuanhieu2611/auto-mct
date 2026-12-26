// Allow for Chrome batching background timers about once a minute.
export const COMBAT_LEASE_MS = 75_000;

// Runs in the existing game's main world. Keep this function self-contained for Chrome scripting.
export function combatPage(command, origin, characterId, runId, settings = {}) {
  const {
    targetMode = 'monsters', loot = null, range = 20, playerRange = range, revive = false, oneShot: requestedOneShot = false, elites = true,
    jumpToPlayers = false, pkJumpStyle = 'around', interceptName = '', spare = 'none', leaseMs = 2000, map = null, runsHidden = false, townOnDeath = false,
    moneyFirst = false, wholeMap = false, bossSpacing = false, quarry = null, prey = null, bossFirst = false, tenthKill = false, singleTarget = false, expPill = false, repairStone = false,
    oneShotWalk = 'loop', lootAside = null, home = null, mouseMove = false, enemies = null, switchTargets = false, showStatus = false,
  } = settings ?? {};
  const key = Symbol.for('auto-mct.combat-run');
  const now = () => performance.now();
  const report = (message, casts = 0) => ({ active: false, message, casts });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const previous = window[key];
  if (command !== 'start') {
    if (!previous || previous.runId !== runId) return report('Tự Đánh không chạy.');
    if (command === 'stop') previous.stop('Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
    if (command === 'status') previous.renew();
    return previous.status();
  }
  if (!['monsters', 'all', 'players', 'playersOnly'].includes(targetMode)) return report('Hãy chọn mục tiêu.');
  const normalizeName = name => name.normalize('NFC').toLowerCase()
    .replace(/\([^()]*\)|\[[^\[\]]*\]|\{[^{}]*\}|【[^【】]*】/g, ' ').replace(/\s+/g, ' ').trim();
  // Map clearing (a phó bản): the whole map is the area for targets and drops, and each phase fights
  // normal monsters or bosses. A map given its next gate reports whether the server has opened it.
  // Guarding (Vạn Thú) instead holds one tile: the area is the training range around that tile, and the
  // character walks back onto it whenever nothing in range is left to fight.
  // A money floor: its money monsters drop a lot, so it is one kill, then its drops, then the next.
  if (typeof moneyFirst !== 'boolean' || (moneyFirst && !map)) return report('Cài đặt tầng nhặt tiền không hợp lệ.');
  if (typeof singleTarget !== 'boolean') return report('Cài đặt dọn bản đồ không hợp lệ.');
  if (map !== null && (targetMode !== 'monsters' || jumpToPlayers
    || !Number.isSafeInteger(map?.sceneId) || typeof map.name !== 'string' || !map.name
    || typeof map.normals !== 'boolean' || typeof map.elites !== 'boolean' || !(map.normals || map.elites)
    || !['sweep', 'rally', 'guard'].includes(map.idle) || !Array.isArray(map.bossNames)
    || (map.idle === 'guard' && (map.order !== undefined || map.gate !== undefined
      || !Number.isSafeInteger(map.spot?.tx) || map.spot.tx < 0 || !Number.isSafeInteger(map.spot.ty) || map.spot.ty < 0))
    || !map.bossNames.every(name => typeof name === 'string' && name)
    || (map.bossesLast !== undefined && (typeof map.bossesLast !== 'boolean' || map.elites))
    || (map.watchEmpty !== undefined && typeof map.watchEmpty !== 'boolean')
    || (map.order !== undefined && (!Array.isArray(map.order)
      || !Array.from(map.order).every(name => typeof name === 'string' && /[\p{L}\p{N}]/u.test(normalizeName(name)))))
    || (map.gate !== undefined && !(Number.isSafeInteger(map.gate?.tx) && map.gate.tx >= 0 && Number.isSafeInteger(map.gate.ty) && map.gate.ty >= 0)))) {
    return report('Cài đặt dọn bản đồ không hợp lệ.');
  }
  // Unicode word boundaries keep "khôi" from matching "Khôibạch". Escape names before use in regexes.
  const order = map?.order?.map(name => new RegExp(
    `(?:^|[^\\p{L}\\p{M}\\p{N}_])${normalizeName(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}_])`, 'u'));
  let orderIndex = 0;
  let orderTarget = null;
  const orderDone = () => orderIndex === order?.length;
  // Whole map: Tự Đánh with the current map as its area, like map clearing, in any target mode.
  if (typeof wholeMap !== 'boolean' || (map && wholeMap)) return report('Cài đặt Toàn bản đồ không hợp lệ.');
  const guarding = map?.idle === 'guard';
  const anywhere = (!!map && !guarding) || wholeMap;
  // The game's own Tự Đánh range box (afkRangeCount) stops at 99.
  if (!anywhere && (!Number.isSafeInteger(range) || range < 1 || range > 100)) return report('Hãy chọn phạm vi từ 1 đến 100 ô.');
  const monstersOnly = targetMode === 'monsters';
  if (typeof interceptName !== 'string') return report('Tên nhân vật cần chặn không hợp lệ.');
  const watchedNames = new Set(interceptName.normalize('NFC').split(/[,\r\n]+/).map(name => name.trim()).filter(Boolean));
  const watchesPlayers = watchedNames.size > 0;
  if (watchesPlayers && (map || prey || bossFirst)) return report('Tên nhân vật cần chặn không hợp lệ.');
  const playersFirst = targetMode === 'players';
  // Players only never targets or fights back a monster. Area attacks can still hit them.
  const playersOnly = targetMode === 'playersOnly';
  if (playersFirst && !anywhere && (!Number.isSafeInteger(playerRange) || playerRange < range || playerRange > 100)) {
    return report('Hãy chọn phạm vi người chơi từ phạm vi luyện đến 100 ô.');
  }
  // A quarry, for a mission: only monsters of that one kind, whatever their mobType.
  if (quarry !== null && (targetMode !== 'monsters' || map || wholeMap || !Number.isSafeInteger(quarry?.cfgId) || quarry.cfgId <= 0
    || typeof quarry.name !== 'string' || !quarry.name || (quarry.id !== undefined && (!Number.isSafeInteger(quarry.id) || quarry.id <= 0)))) {
    return report('Cài đặt quái nhiệm vụ không hợp lệ.');
  }
  // A prey, for Thích Khách: only that one player, by ID. No one else is fought, not even back.
  if (prey !== null && (targetMode !== 'playersOnly' || map || wholeMap || !Number.isSafeInteger(prey?.id) || prey.id <= 0
    || typeof prey.name !== 'string' || !prey.name)) {
    return report('Cài đặt mục tiêu Thích Khách không hợp lệ.');
  }
  // Boss first, for Liên Đấu 3vs3: on the whole map, players and also bosses (mobType 3), a boss before any player.
  if (typeof bossFirst !== 'boolean' || (bossFirst && (targetMode !== 'playersOnly' || !wholeMap || prey))) {
    return report('Cài đặt Ưu tiên đánh Boss không hợp lệ.');
  }
  // Loot aside, for Liên Đấu 3vs3: drops within `reach` tiles of the character that it can walk to come before any
  // fight. It walks to them without jumping or chasing, and between steps fires at whoever a ready attack reaches.
  if (lootAside !== null && (!loot || !playersOnly || !wholeMap
    || !(Number.isSafeInteger(lootAside?.reach) && lootAside.reach > 0))) {
    return report('Cài đặt nhặt đồ trong trận không hợp lệ.');
  }
  if (typeof bossSpacing !== 'boolean') return report('Cài đặt Giữ khoảng cách với boss không hợp lệ.');
  if (bossSpacing && !map) return report('Giữ khoảng cách với boss chỉ dùng trong phó bản.');
  if (typeof requestedOneShot !== 'boolean') return report('Cài đặt Một chiêu một quái không hợp lệ.');
  // An ordered fight stays on one monster until it dies, even if one-shot farming was requested.
  const oneShot = requestedOneShot && !order;
  if (playersOnly && oneShot) return report('Một chiêu một quái chỉ dành cho quái. Hãy tắt nó để chỉ đánh người chơi.');
  // Where one-shot farming walks inside a training area: around the loop, or, experimental, toward the nearest
  // monster not just shot ('nearest'), as on a whole map. With 'nearest', a ready area skill that reaches the
  // target monster also goes before the rest of the rotation.
  if (!['loop', 'nearest'].includes(oneShotWalk)) return report('Cài đặt Cách đi giữa các chiêu không hợp lệ.');
  const seeks = oneShotWalk === 'nearest' && oneShot && !anywhere && !map;
  if (typeof tenthKill !== 'boolean') return report('Cài đặt Liên trảm thứ 10 không hợp lệ.');
  if (playersOnly && tenthKill) return report('Liên trảm thứ 10 chỉ dành cho quái. Hãy tắt nó để chỉ đánh người chơi.');
  if (typeof elites !== 'boolean') return report('Cài đặt Tinh Anh không hợp lệ.');
  if (typeof jumpToPlayers !== 'boolean' || !['around', 'retreat'].includes(pkJumpStyle)) {
    return report('Cài đặt nhảy không hợp lệ.');
  }
  // Di chuyển bằng chuột, for Tự PK: the player moves the character, and Tự PK only picks and casts (see steered).
  if (typeof mouseMove !== 'boolean' || (mouseMove && (!playersOnly || !wholeMap || prey || bossFirst || map || loot
    || jumpToPlayers || watchesPlayers || home !== null))) {
    return report('Cài đặt Di chuyển bằng chuột không hợp lệ.');
  }
  // Kẻ thù, for Tự PK: players fought before anyone else, by exact character or guild name (see isEnemy).
  const nameSet = names => new Set(names.map(name => name.normalize('NFC').trim()).filter(Boolean));
  if (enemies !== null && (typeof enemies !== 'object' || Object.keys(enemies).some(key => !['names', 'guilds'].includes(key))
    || ![enemies.names, enemies.guilds].every(names => Array.isArray(names) && names.every(name => typeof name === 'string')))) {
    return report('Danh sách kẻ thù không hợp lệ.');
  }
  const enemyNames = nameSet(enemies?.names ?? []);
  const enemyGuilds = nameSet(enemies?.guilds ?? []);
  const hasEnemies = enemyNames.size > 0 || enemyGuilds.size > 0;
  if (hasEnemies && (!playersOnly || prey || bossFirst)) return report('Danh sách kẻ thù chỉ dùng cho Tự PK.');
  // Đổi mục tiêu liên tục, for Tự PK: each attack goes to a different player in reach (see pkRound).
  if (typeof switchTargets !== 'boolean') return report('Cài đặt Đổi mục tiêu liên tục không hợp lệ.');
  if (switchTargets && (!playersOnly || prey || bossFirst)) return report('Đổi mục tiêu liên tục chỉ dùng cho Tự PK.');
  // A small line over the game with the status, for a player who looks at the game and not at the panel.
  if (typeof showStatus !== 'boolean') return report('Cài đặt hiện trạng thái không hợp lệ.');
  // Older callers (including the arena) can still send a single rule.
  const spareRules = spare === 'none' ? {} : spare === 'guild' || spare === 'party' ? { [spare]: true } : spare;
  if (!spareRules || typeof spareRules !== 'object' || Array.isArray(spareRules)
    || Object.entries(spareRules).some(([key, value]) => key === 'names'
      ? !Array.isArray(value) || value.some(name => typeof name !== 'string')
      : !['guild', 'party', 'spouse'].includes(key) || typeof value !== 'boolean')) {
    return report('Cài đặt chừa người chơi không hợp lệ.');
  }
  const canTargetPlayers = !monstersOnly || watchesPlayers;
  const sparesGuild = canTargetPlayers && spareRules.guild === true;
  const sparesParty = canTargetPlayers && spareRules.party === true;
  const sparesSpouse = canTargetPlayers && spareRules.spouse === true;
  const sparedNames = new Set(canTargetPlayers ? (spareRules.names ?? []).map(name => name.trim()).filter(Boolean) : []);
  const targetLabel = prey ? prey.name : quarry ? quarry.name : monstersOnly ? 'quái' : playersOnly ? 'người chơi' : 'mục tiêu';
  // A walk back to the training spot: the spot, not the tile Tự Đánh starts on, is the middle of the training area.
  if (home !== null && (map || quarry || prey || ![home?.sceneId, home?.tx, home?.ty].every(value => Number.isSafeInteger(value) && value >= 0))) {
    return report('Cài đặt chỗ luyện không hợp lệ.');
  }
  if (previous?.status().active) return report('Tự Đánh đang chạy trong tab này rồi.');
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
  const { tx: anchorX, ty: anchorY } = (player && home) ?? player ?? {};
  const grid = scene?.grid;
  const radius = anywhere ? Infinity : range;
  // Players first can leave the training area to reach a player within this range, then walks back.
  const huntRadius = playersFirst && !anywhere ? playerRange : radius;
  // Allow for scattered drops and splash kills just outside the training area.
  const pickupRadius = radius + 5;
  // A loot trip gives up after this much walking without getting closer to the drop. Time spent
  // standing to fire doesn't count. Each tile takes about 170 ms on the offline server.
  const pickupStallMs = 3000;
  // With loot aside, each shot on a loot trip waits until the character has left the tile of the last one, so
  // attacks that are always ready can't hold it in place. If it can't move, it fires again after this long.
  const lootStepMs = 1000;
  // H5 sends one Pickup the moment the character reaches the drop's tile, and the server can refuse
  // it, for example before it has recorded that last step. Like pressing Space again, a drop still
  // on the ground after the server received its pickup gets this many sends in all.
  const pickupSends = 3;
  // How long a money floor holds its next attack, and stays on the floor, after a kill for the drops to land.
  const dropWaitMs = 1000;
  // The server checks that a jump starts on the tile it last recorded, so a jump after a walk waits
  // until the character has stood still this long. After a landing, the next jump goes on the same
  // frame, like holding Shift+click: the server's copy of the flight started one network delay
  // later, and the next jump arrives one network delay after the client lands.
  const jumpSettleMs = 300;
  // H5 flies every jump for at least 500 ms, so one that ends sooner was refused by the server.
  const minFlightMs = 400;
  // A chained jump can arrive just before the server lands the last one, so a refused jump is tried
  // again once the character has settled. After this many refusals in a row, another would most
  // likely be refused too, so jumping pauses briefly: a player out of reach is walked to, and one in
  // reach is fought from the ground.
  const leapRefusalLimit = 3;
  const jumpRetryMs = 1000;
  // A jump around a player goes at most this many tiles. At normal speeds, H5's 500 ms minimum flight
  // covers about 6 tiles, so a longer jump only takes longer, up to about 1.7 s for 20 tiles.
  const hopTiles = 6;
  // A 20-tile jump takes about 2 s at normal speed. One still in the air after this is waited out,
  // and jumping pauses for a while after it lands.
  const leapLimitMs = 5000;
  const jumpPauseMs = 60_000;
  // A walk back into the area that found no route tries again after this long.
  const returnRetryMs = 2000;
  // The way home goes in legs this long. H5 mounts by itself on a route over 40 steps, which replaces the route.
  const homeSteps = 30;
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
  // The skips outlast the session, so a restart on this page doesn't try them again. Each is kept as
  // { at, until }, when it was set and when it ends.
  // In a Liên Đấu 3vs3 match (scenes 20215 and 20222) the shield after the arena's revive goes within
  // seconds (the user's report), so there a refusal skips the player for only 5 s, and any skip counts
  // only for 5 s after it was set. Players only fights someone else meanwhile, or waits (see PK targeting).
  const peaceNotice = /^Trạng thái h(?:òa|oà) bình, không thể tấn công\.?$/;
  const peaceBlameMs = 5000;
  const peaceSkipMs = 30 * 60_000;
  const arena = sceneId === 20215 || sceneId === 20222;
  const arenaPeaceSkipMs = 5000;
  const peaceKey = Symbol.for('auto-mct.peace-skips');
  const peaceSkips = window[peaceKey] instanceof Map ? window[peaceKey] : (window[peaceKey] = new Map());
  // The server's notice that a phó bản is finished: its reward went to the mailbox, sometimes with
  // "(nhận x2 nhờ Võ Lâm Lệnh (Tuần))" after it. The live client has no copy of the text. Map clearing
  // reports it, and records it for this run and map, so the leave page can check it at the gate.
  const rewardNotice = /^Phần thưởng phó bản đã gửi vào thư/;
  const rewardKey = Symbol.for('auto-mct.dungeon-reward');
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
    return report('Chưa đọc được điều khiển chiến đấu. Hãy vào game rồi thử lại.');
  }
  const partyReadable = () => Array.isArray(scene.pins?.get?.('team'));
  const guildReadable = () => game.guild?.store?.known === true && typeof scene.guildTags?.get === 'function';
  const spouseReadable = () => Array.isArray(scene.pins?.get?.('spouse'));
  // The pvemore plugin keeps the Liên trảm streak's count in game.combo.
  if (tenthKill && !Number.isSafeInteger(game.combo?.count)) return report('Chưa đọc được Liên trảm. Hãy vào game rồi thử lại.');
  if (sparesParty && !partyReadable()) return report('Chưa đọc được danh sách tổ đội. Hãy vào game rồi thử lại.');
  if (sparesGuild && !guildReadable()) return report('Chưa đọc được danh sách bang hội. Hãy vào game rồi thử lại.');
  if (sparesSpouse && !spouseReadable()) return report('Chưa đọc được thông tin phu thê. Hãy vào game rồi thử lại.');
  if (map && sceneId !== map.sceneId) return report(`Hãy vào ${map.name} trước.`);
  if (home && home.sceneId !== sceneId) return report('Chỗ luyện ở bản đồ khác.');
  if (guarding && (anchorX !== map.spot.tx || anchorY !== map.spot.ty)) return report(`Hãy đứng ở ô (${map.spot.tx}, ${map.spot.ty}) trước.`);
  if (anywhere && (!Number.isSafeInteger(grid.w) || grid.w < 1 || !Number.isSafeInteger(grid.h) || grid.h < 1)) {
    return report('Chưa đọc được kích thước bản đồ.');
  }
  // H5's Khinh công plugin (game.jump), the same calls its jump button and treo máy use.
  const jumps = jumpToPlayers && !monstersOnly;
  const leaper = game.jump;
  // Vân Đài (20215), Liên Đấu 3vs3's flags map, is islands with no way between them on foot. There Players only jumps to a
  // player no walk reaches even with Nhảy khi PK off, and otherwise still fights from the ground.
  const hopsIslands = playersOnly && sceneId === 20215 && typeof leaper?.tryJump === 'function'
    && typeof leaper.preview === 'function' && typeof leaper.isFlying === 'function';
  const pkLeaps = jumps || watchesPlayers || hopsIslands;
  if (pkLeaps && (typeof leaper?.tryJump !== 'function' || typeof leaper.preview !== 'function'
    || typeof leaper.isFlying !== 'function')) {
    return report('Phiên bản game này không cho nhảy.');
  }

  // Ground add carries item ID and quality, but not the server's drop category or owner.
  const categories = ['money', 'equip', 'task', 'drug', 'material', 'other'];
  if (loot !== null && (!Array.isArray(loot?.categories) || !loot.categories.length
    || !loot.categories.every(category => categories.includes(category))
    || !Number.isSafeInteger(loot.minLevel) || loot.minLevel < 0 || loot.minLevel > 65535
    || ![0, 2, 3, 4].includes(loot.minQuality) || typeof loot.ownSect !== 'boolean')) {
    return report('Hãy chọn ít nhất một loại vật phẩm và kiểm tra bộ lọc trang bị.');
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
    return report('Tab game này chưa đọc được điều khiển nhặt đồ hoặc thông tin vật phẩm.');
  }

  // Area attacks hit around the character: Chiến Thiên Phục Ma, Sư Tử Hống, Thiên Hoan Chưởng, and the like.
  const areaAttack = def => def?.mode === 0 && (def.flags & 4) !== 0;
  const attackSkill = def => def?.mode === 1 || areaAttack(def);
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

  // H5 uses maxTargets <= 1 for a targeted, non-area attack. Unknown limits are not safe.
  const oneTarget = def => def.mode === 1 && Number.isSafeInteger(def.maxTargets) && def.maxTargets >= 0 && def.maxTargets <= 1;

  function equipped() {
    const result = [];
    for (let i = 0; i < 10; i++) {
      const known = hotbar.bar[i]?.known;
      const def = known?.def;
      const kind = attackSkill(def) ? 'attack' : buffSkills.has(def?.id) ? 'buff' : healSkills.has(def?.id) ? 'heal' : '';
      if (!kind || !Number.isSafeInteger(def.id) || def.id <= 0 || (kind === 'attack' && !finite(def.range))
        || !finite(known.mpCost) || !finite(known.cdEnd) || !Number.isFinite(known.sentAt)) continue;
      // H5 uses maxTargets <= 1 for a targeted, non-area attack. Unknown limits are not safe.
      if (singleTarget && kind === 'attack' && !oneTarget(def)) continue;
      result.push({ slot: i, known, kind });
    }
    return result;
  }
  // A money floor uses its single-target attacks when the bar has any, so a cast takes down one monster.
  const skills = () => {
    const attacks = equipped().filter(entry => entry.kind === 'attack');
    const single = moneyFirst ? attacks.filter(({ known }) => oneTarget(known.def)) : [];
    return single.length ? single : attacks;
  };
  const ready = ({ known }) => known.cdEnd <= game.nowMs && game.nowMs - known.sentAt >= 300;

  function buffLeft(id, at) {
    const entry = buffs.own.find(buff => buff?.id === id);
    if (!entry) return 0;
    return entry.endAt > 0 ? entry.endAt - at : Infinity;
  }

  const validHealth = () => finite(player.maxHp, 1) && finite(player.hp, 1);

  const blockingDialog = () => visible('[aria-modal="true"], .it-prompt, .npc-dialog, .modal, .confirm');
  let stoneUsePending = false;
  let pillsOn = expPill === true;
  let promptStopped = false;
  const bagUsePrompt = () => blockingDialog() || visible('.lt-tip, .lt-submit, .pb-alert, .pk-revive, .pb-revive, .pt-alert');
  const bagUsePromptButtons = () => [...document.querySelectorAll('button')].some(node => isVisible(node)
      && ['Xác nhận', 'Đồng ý', 'Hủy', 'Hủy bỏ'].includes(node.textContent?.trim()));
  const expPromptMessage = 'Game hiện hộp thoại khi bật Tự dùng Kinh Nghiệm Đơn x2. Tự Đánh đã dừng.';

  // Reasons to end the session: the player's own choice, or a game that is no longer the one it started in.
  const gameChanged = 'Game hoặc bản đồ đã thay đổi.';
  function guard() {
    if (window.vlcm !== client || !tiedToCharacter() || scene !== client.scene || player !== scene.main
      || hotbar !== game.skillBar || model !== game.skills?.model || buffs !== game.buffStore || buffs.selfId !== characterId
      || game.sceneId !== sceneId || game.loading) return gameChanged;
    if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return 'Trang game đã thay đổi.';
    if (game.auto.state.isStart !== false || visible('.af-tip')) return 'Hãy tắt Tự Đánh của game trước.';
    if (window.__autoTrain || window.__skillUpgrader || window.__missionBot || window.__dailyMissionBot) return 'Hãy tắt script tự động chạy riêng trước.';
    if (loot && (ground !== game.items?.ground || (needsDefs && store !== game.items?.store))) return 'Trạng thái nhặt đồ đã thay đổi.';
    return '';
  }

  // H5's Trợ Chiến settings can jump the character toward the mouse pointer by themselves: Tự động nhảy
  // (F4) all the time, and Tự nhảy trong Doanh Trại after any walk on a Doanh Trại floor (scenes
  // 20060–20069 and 20110–20119). Training can't run through those jumps. Returns the setting's name.
  // With Di chuyển bằng chuột, those jumps are how the player moves, so they never hold it.
  const assist = game.trochien?.general;
  const doanhTrai = (sceneId >= 20060 && sceneId <= 20069) || (sceneId >= 20110 && sceneId <= 20119);
  // During Doanh Trại clearing only, dismiss the known leave prompt without interrupting combat.
  // The gate handoff is separate, so this never answers the planned exit prompt there.
  const dismissedCampPrompts = new WeakSet();
  const dialogWords = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  function dismissCampLeavePrompt() {
    if (!map || !doanhTrai || player.dead) return;
    const alerts = [...document.querySelectorAll('.pb-alert')].filter(isVisible);
    if (alerts.length !== 1) return;
    const [box] = alerts;
    if (dismissedCampPrompts.has(box) || !/^Đồng ý rời khỏi bản đồ\?\s*Xác nhận\s*Hủy bỏ$/.test(dialogWords(box.textContent))) return;
    const buttons = [...box.querySelectorAll('button, [role="button"]')].filter(isVisible);
    const cancel = buttons.find(button => dialogWords(button.textContent) === 'Hủy bỏ');
    if (buttons.length !== 2 || !buttons.some(button => dialogWords(button.textContent) === 'Xác nhận')
      || !cancel || cancel.disabled || cancel.getAttribute?.('aria-disabled') === 'true') return;
    dismissedCampPrompts.add(box);
    cancel.click();
  }
  function autoJump() {
    if (mouseMove || typeof assist?.on !== 'function') return '';
    if (assist.on(1)) return 'Tự động nhảy (F4)';
    return doanhTrai && assist.on(2) ? 'Tự nhảy trong Doanh Trại' : '';
  }

  // Conditions that can clear on their own. A running session waits them out.
  function unsettled() {
    if (client.socket?.open !== true) return 'Kết nối với game đã đóng.';
    if (!finite(player.tx) || !finite(player.ty) || !finite(model?.mp) || !finite(game.nowMs)) return 'Chưa đọc được trạng thái chiến đấu.';
    return '';
  }

  // A host that keeps hidden pages at full speed, like the desktop app, can start a session on a hidden page.
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy mở tab game để bắt đầu Tự Đánh.');
  const initial = guard() || unsettled();
  if (initial) return report(initial);
  // A running trainer does not interact with unrelated dialogs. Check them when starting or reviving.
  if (blockingDialog()) return report('Hãy đóng hộp thoại trong game trước.');
  if (autoJump()) return report(`Hãy tắt ${autoJump()} của game trước.`);
  // Killed on the way home, just before this start, is handled like any death in training.
  if (player.dead && !home) return report('Hãy hồi sinh nhân vật trước khi bắt đầu.');
  if (!player.dead && !validHealth()) return report('Chưa đọc được máu của nhân vật.');
  if (!singleTarget && !orderDone() && !skills().length) return report('Hãy đặt một chiêu tấn công lên phím 1–0 trước.');
  if (hotbar.pending() || (!mouseMove && (player.moving || player.jumping || game.autoAttack || game.keyWalking || game.stickHeld
    || game.route)) || (loot && ground.want !== 0)) {
    // A runner switching phases can try again once the last walk or cast finishes.
    return { ...report('Hãy đứng yên và làm xong thao tác đang dở trước.'), retry: true };
  }

  let expires = now() + leaseMs;
  let active = true;
  let message = `Đang tìm ${targetLabel}…`;
  let casts = 0;
  // Session metrics: the net change in đồng, and EXP gained as a percentage of a level. Each
  // stays null if its counter can't be read at start.
  const stats = { startedAt: now(), endedAt: null, copper: null, exp: null };
  let lastExp = readExp(game.attr);
  let lastCopper = finite(game.attr?.copper) ? game.attr.copper : null;
  if (lastExp) stats.exp = 0;
  if (lastCopper !== null) stats.copper = 0;
  let target = null;
  let intercept = null, interceptId = null, interceptDead = false, interceptReturning = false;
  let queued = null;
  let casting = false;
  let movingSince = null;
  let lastX = player.tx;
  let lastY = player.ty;
  let retryAt = 0;
  let rejected = 0;
  let pickup = null;
  let lastPickupAt = null;
  let lastKillAt = -Infinity;
  // World boss outings pin an individual, not every monster of the same template.
  const quarryActor = quarry?.id === undefined ? null : scene.list.find(actor => actor?.kind === 3
    && actor.id === quarry.id && actor.cfgId === quarry.cfgId);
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
  // On the way to `home`. Like a loot trip, it fires at whoever a ready attack reaches from where the character is,
  // and never chases or approaches. Outside the training area only players count, so monsters along the way don't
  // slow it down. It ends at the spot, or in the area as soon as there is something there to fight.
  let arriving = !!home && !anywhere && distance(anchorX, anchorY, player) > 2;
  if (arriving && !inArea(player.tx, player.ty)) strayLimit = distance(anchorX, anchorY, player);
  let errorSince = null;
  let approach = null;
  // One chance to step back after a sent boss attack, and the short route it started, if any.
  let spacingShot = null;
  let retreat = null;
  // A jump Tự Đánh sent toward a player, until the character lands or the client drops the flight.
  let leap = null;
  let leaping = false;
  let jumpAfter = 0;
  let leapRefusals = 0;
  // The tile the last jump took off from, so the next jump around a player doesn't fly straight back.
  let takeoff = null;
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
  // When the server last accepted a cast of each skill, by skill ID, so the rotation can favor the
  // one cast longest ago. A refused or unanswered send leaves it alone, so the skill keeps its turn.
  const lastCast = new Map();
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
  // Deaths during the session, for a runner that counts them.
  let deaths = 0;
  // Set when the session ends because a death took the character to another map.
  let sentToTown = false;
  // Whether this run turned on the game's Tự động nhảy (F4), for Di chuyển bằng chuột.
  let assistStarted = false;
  const attempted = new WeakSet();
  const refusals = new WeakMap();
  // Targets we can't reach without leaving the area, skipped until the time stored here.
  const blocked = new WeakMap();
  // Monsters in a training area with no route inside it, not walked toward until the time stored here. Unlike
  // blocked ones, they're still shot when in reach.
  const unwalkable = new WeakMap();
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
  const gates = ((anywhere || arriving) && Array.isArray(scene.info?.trans) ? scene.info.trans : [])
    .filter(gate => Number.isSafeInteger(gate?.x) && Number.isSafeInteger(gate.y));
  const byGate = (x, y) => gates.some(gate => Math.max(Math.abs(gate.x - x), Math.abs(gate.y - y)) <= gateGap);
  if (anywhere) {
    const half = Math.floor(sweepGap / 2);
    for (let y = half, row = 0; y < grid.h + half; y += sweepGap, row++) {
      const xs = [];
      for (let x = half; x < grid.w + half; x += sweepGap) xs.push(Math.min(x, grid.w - 1));
      if (row % 2) xs.reverse();
      for (const x of xs) {
        const end = grid.nearestWalkable(x, Math.min(y, grid.h - 1));
        if (Array.isArray(end) && !byGate(...end) && !waypoints.some(([wx, wy]) => wx === end[0] && wy === end[1])) waypoints.push(end);
      }
    }
  }
  let waypoint = waypoints.reduce((best, [x, y], i) =>
    distance(x, y, player) < distance(waypoints[best][0], waypoints[best][1], player) ? i : best, 0);
  let lapStart = waypoint;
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
  let emptySince = null;
  function watchEmpty(at) {
    if (player.dead || game.loading || game.sceneId !== sceneId || !Array.isArray(scene.list)
      || scene.list.some(actor => actor?.kind === 3 && !actor.dead && actor.hp !== 0)) emptySince = null;
    else emptySince ??= at;
    return emptySince === null ? 0 : at - emptySince;
  }
  let rewardedAt = null;
  const bossNames = new Set(map?.bossNames);

  function nextWaypoint() {
    waypoint = (waypoint + 1) % waypoints.length;
    if (waypoint !== lapStart) return;
    if (lapReached) emptySweeps++;
    lapReached = false;
  }
  if (anywhere && (!waypoints.length || (map && !Array.isArray(middle)))) return report('Không tìm thấy ô đi được nào trên bản đồ này.');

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
    if (mouseMove) window.removeEventListener('mousedown', rightClick, true);
    statusLine?.remove();
    if (hasInputEvents) {
      bus.off('self:walk', onWalk);
      bus.off('self:jump', onJump);
      bus.off('pad:act', onPad);
      bus.off('combat:swing', onSwing);
      bus.off('combat:hit', onAttacked);
      bus.off('self:attr', onAttr);
      bus.off('notice', onNotice);
    }
    window.removeEventListener('pagehide', pageHidden);
    if (retreat && game.route === retreat.route && !guard() && client.socket?.open === true) game.haltHere();
    if (assistStarted && game.trochien?.general === assist && assist.on(1)) assist.set(1, false, false);
  }
  // Clicks go through the line. It sits between the character and the game's skill bar, over the map but under H5's
  // windows, which are all inside #ui (z-index 10).
  const statusLine = showStatus ? document.createElement('div') : null;
  function showLine() {
    if (!statusLine || !active) return;
    const name = chosen && (chosen.name || targetLabel);
    const text = `Tự PK · ${message}${!chosen ? '' : target === chosen && message.includes(name) ? ' (đã chọn)' : ` · đã chọn ${name}`}`;
    if (statusLine.textContent !== text) statusLine.textContent = text;
  }
  // Di chuyển bằng chuột moves with the game's own Tự động nhảy (F4), turned on without saving it to the account.
  function startAssist() {
    if (typeof assist?.on !== 'function' || typeof assist.set !== 'function') {
      note('Không bật được Tự động nhảy (F4) của game. Hãy tự nhảy bằng Shift + chuột trái.');
    } else if (!assist.on(1)) {
      assistStarted = true;
      assist.set(1, true, false);
    }
  }
  // Something other than Tự Đánh moved the character or attacked: the player, or the game on its own.
  // Training pauses and lets it be. Each new input from the player pushes the end of the pause back;
  // what the game does on its own only starts one. With Di chuyển bằng chuột, moving is the player's part, so nothing pauses.
  function pause(reason, input = true) {
    if (!active || mouseMove || (pausedUntil && !input)) return;
    if (!pausedUntil || reason !== pausedFor) note(`Tạm dừng: ${reason}.`);
    if (!pausedUntil) {
      releasePickup();
      target = aggressor = queued = approach = leg = leap = lastShot = spacingShot = retreat = null;
      legStopping = recheckShot = false;
      movingSince = null;
    }
    pausedFor = reason;
    pausedUntil = Math.max(pausedUntil, now() + handBackMs);
    message = `Tạm dừng: ${reason}. Sắp tiếp tục…`;
  }
  const isAttackSlot = i => attackSkill(hotbar.bar[i]?.known?.def);
  function manualKey(event) {
    if (!event.isTrusted || event.altKey || event.metaKey || event.ctrlKey
      || typing(event.target) || typing(document.activeElement)) return;
    if (motionKeys.has(event.code)) pause('bạn tự di chuyển');
    else if (/^Digit[0-9]$/.test(event.code) && isAttackSlot((Number(event.code.slice(-1)) + 9) % 10)) pause('bạn tự đánh');
  }
  function manualClick(event) {
    if (!event.isTrusted || event.button !== 0) return;
    if (player.dead && event.target?.closest?.('.pk-revive, .pb-revive')) {
      // The player chose town, so no automatic revive follows. The session ends once the game moves the character.
      if (death && event.target.closest('.pk-rv-town, .pb-revive-town')) {
        death.town = true;
        message = 'Đang về thành…';
      }
      return;
    }
    const slot = Number(event.target?.closest?.('.skill-slot[data-slot]')?.dataset?.slot);
    if (Number.isInteger(slot) && slot >= 1 && slot <= 10 && isAttackSlot(slot - 1)) pause('bạn tự đánh');
  }
  // The client labels click-to-move and keyboard movement as `tay`; our walks, queued
  // casts, and pickups emit this event too, but don't set that manual flag.
  function onWalk(event) {
    if (event?.tay === true) pause('bạn tự di chuyển');
    else if (!casting && !queued && !pickup && !walking && !adoptRetry()) pause('có bước đi không do Tự Đánh', false);
  }
  // H5 marks a jump `tay` only while the player holds Shift+click.
  function onJump(event) {
    if (leaping) return;
    if (event?.tay === true) pause('bạn tự nhảy');
    else pause('có cú nhảy không do Tự Đánh', false);
  }
  function onPad(event) {
    if (event?.kind === 'attack' || event?.kind === 'skill') pause('bạn tự đánh');
    else if (event?.kind === 'jump') pause('bạn tự nhảy');
  }

  // Ends a pause once the input has stopped long enough and any jump has landed. Then it takes back
  // what the input left going: H5 keeps walking a clicked route and attacking a clicked target.
  // Returns true while paused, and for the tick that takes over, so the client can settle first.
  function paused(at) {
    if (!pausedUntil) return false;
    if (at < pausedUntil) {
      message = `Tạm dừng: ${pausedFor}. Tiếp tục sau ${((pausedUntil - at) / 1000).toFixed(1).replace('.', ',')} giây…`;
      return true;
    }
    if (player.jumping || (typeof leaper?.isFlying === 'function' && leaper.isFlying(player))) {
      message = `Tạm dừng: ${pausedFor}. Tiếp tục khi nhảy xong…`;
      return true;
    }
    pausedUntil = 0;
    if (game.autoAttack) game.setTarget(null);
    if (player.moving || game.route) game.haltHere();
    note('Tiếp tục.');
    message = `Đang tìm ${targetLabel}…`;
    return true;
  }
  const pageHidden = () => stop('Trang game đã bị đóng hoặc chuyển đi.');
  const isMonster = actor => actor.kind === 3;
  const isPlayer = actor => actor.kind === 1;
  const hunted = actor => playersFirst && isPlayer(actor);
  // These rules also apply on maps that fix PK to Toàn thể. If any selected list goes missing,
  // spare every player until it returns. H5 pins party and spouse IDs and keeps guild tags by ID.
  const spared = actor => {
    if (sparesParty && (!partyReadable() || scene.pins.get('team').includes(actor.id))) return true;
    if (sparesSpouse && (!spouseReadable() || scene.pins.get('spouse').includes(actor.id))) return true;
    if (sparesGuild) {
      if (!guildReadable()) return true;
      const guild = game.guild.store.self;
      if (guild?.id && scene.guildTags.get(actor.id) === `[Bang hội]${guild.name}`) return true;
    }
    return sparedNames.size > 0 && typeof actor.name === 'string' && sparedNames.has(actor.name.trim());
  };
  // Only an order of preference, so unlike sparing, an unreadable guild list just matches no one.
  const isEnemy = actor => {
    if (!hasEnemies || !isPlayer(actor)) return false;
    if (typeof actor.name === 'string' && enemyNames.has(actor.name.normalize('NFC').trim())) return true;
    const tag = enemyGuilds.size > 0 && typeof scene.guildTags?.get === 'function' ? scene.guildTags.get(actor.id) : null;
    return typeof tag === 'string' && tag.startsWith('[Bang hội]') && enemyGuilds.has(tag.slice('[Bang hội]'.length).normalize('NFC').trim());
  };
  // An entry in an older shape has no `until`, so it is dropped.
  const peaceful = actor => {
    const skip = peaceSkips.get(actor.id);
    if (skip === undefined) return false;
    const at = now();
    if (skip?.until > at && !(arena && at - skip.at >= arenaPeaceSkipMs)) return true;
    peaceSkips.delete(actor.id);
    return false;
  };
  // The game's own Trợ Chiến option "Không PK người có bảo vệ, vô địch" (SKIP_PROTECTED_PK_TARGET)
  // makes game.canAttack refuse a player holding any of these buffs, 80001 being Trạng thái hòa bình.
  // Hits on them deal nothing, so they're skipped whether that option is on or not. H5's buff store
  // keeps every visible actor's buffs by ID. Like the game, the Thích Khách prey is still attacked.
  // An unreadable store skips no one, and the Trạng thái hòa bình notice above stays the fallback.
  const shieldBuffs = [80001, 80004, 4001, 4004, 4011];
  const shieldNoted = new Set();
  function shieldList(actor) {
    let list;
    try {
      list = buffs.holder?.(actor.id)?.list;
    } catch {
      list = null;
    }
    return Array.isArray(list) ? list.filter(buff => shieldBuffs.includes(buff?.id)) : [];
  }
  function shielded(actor) {
    if (prey?.id === actor.id) return false;
    const on = shieldList(actor).length > 0;
    if (!on) shieldNoted.delete(actor.id);
    else if (!shieldNoted.has(actor.id) && targeted(actor)) {
      shieldNoted.add(actor.id);
      note(`${actor.name || 'Một người chơi'} đang được bảo vệ hoặc vô địch. Bỏ qua người này.`);
    }
    return on;
  }
  const chaseLimit = actor => (actor === intercept ? Infinity : hunted(actor) ? huntRadius : radius);
  const attackable = (actor, ignoreRange = false) => !!actor && actor !== player && Number.isSafeInteger(actor.id)
    && actor.id > 0 && actor.id !== characterId && !(isPlayer(actor) && (spared(actor) || peaceful(actor)))
    && !actor.dead && !actor.noHit && (finite(actor.hp, 1) || downed(actor))
    && finite(actor.tx) && finite(actor.ty) && scene.chars.get(actor.id) === actor
    && (ignoreRange || (arriving && isPlayer(actor)) || distance(anchorX, anchorY, actor) <= chaseLimit(actor))
    && !(isPlayer(actor) && shielded(actor)) && game.canAttack(actor);

  function updateIntercept() {
    if (!watchesPlayers) return;
    // Keep the current ID while fighting or waiting for revival. Otherwise look for another match.
    let actor = interceptId === null ? null : scene.chars.get(interceptId);
    if (actor && (!isPlayer(actor) || !finite(actor.tx) || !finite(actor.ty) || spared(actor))) actor = null;
    const dead = !!actor && (actor.dead || actor.hp === 0);
    let next = actor && (dead || attackable(actor, true)) ? actor : null;
    if (!next) {
      next = scene.list.find(other => other && other !== actor && isPlayer(other)
        && typeof other.name === 'string' && watchedNames.has(other.name.normalize('NFC')) && attackable(other, true)) ?? null;
      if (next) actor = next;
    }
    // Keep tracking a visible revive, even if it is temporarily protected. Never aim at a corpse.
    interceptId = actor?.id ?? null;
    if (next === intercept && dead === interceptDead) return;
    if ((approach || leg || pickup) && !hotbar.pending() && (player.moving || game.route)) game.haltHere();
    releasePickup();
    approach = leg = spacingShot = target = null;
    dropsLeft = lootExcursion = false;
    interceptReturning = !next && !inArea(player.tx, player.ty);
    intercept = next;
    interceptDead = dead;
  }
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
  const spacingBoss = actor => bossSpacing && !!actor && actor.hp > 0 && isElite(actor);
  // On a map being cleared, every other monster counts as normal, whatever its mobType.
  const isBoss = actor => isMonster(actor) && actor.mobType === 3;
  // Chuột, the few low-HP monsters scattered over the field maps, are never a target in training. By name, since
  // each map's has its own template. A mission's quarry and a map being cleared still take them.
  const isRat = actor => isMonster(actor) && typeof actor.name === 'string' && actor.name.normalize('NFC').trim() === 'Chuột';
  // An explicit order takes precedence over the normal/boss phase filters.
  const targeted = actor => order ? isMonster(actor) && actor.hp > 0 && typeof actor.name === 'string'
      && !!order[orderIndex]?.test(normalizeName(actor.name))
    : prey ? isPlayer(actor) && actor.id === prey.id
    : quarry ? isMonster(actor) && actor.cfgId === quarry.cfgId
      && (quarry.id === undefined || (actor === quarryActor && actor.hp > 0))
    : bossFirst && isBoss(actor) ? true
    : playersOnly ? isPlayer(actor)
    : !map && isRat(actor) ? false
    : isElite(actor) ? (map ? map.elites : elites)
    : map ? map.normals && isMonster(actor)
    : !monstersOnly || (isMonster(actor) && actor.mobType === 0);
  const valid = actor => attackable(actor) && targeted(actor);
  // The named intercept bypasses normal target selection, but not PK rules or protections.
  // Outside monster mode, players who attack us can also bypass normal target selection.
  const eligible = actor => attackable(actor) && (actor === intercept || actor === aggressor || targeted(actor));

  // H5 emits combat:swing for every cast the server broadcasts, our own included: the client draws
  // even its own casts only from the server's Cast message (main.js near line 4686), which names
  // the skill. That is the signal of an accepted cast. The Cd message isn't, since it can also list
  // skills not cast, and a skill without a cooldown may get none. Without the game's event bus, no
  // cast is stamped and the rotation goes by hotbar slot.
  function onSwing(event) {
    if (event?.attackerId === characterId && Number.isSafeInteger(event.skill) && event.skill > 0) {
      lastCast.set(event.skill, now());
    }
    onAttacked(event);
  }

  // H5 emits combat:swing when an attack starts and combat:hit when it lands; both name the attacker.
  // Clearing a map, a monster the phase skips, such as a boss while clearing, is fought back instead.
  // A map whose bosses must wait for their own phase, like Chủ Lưỡng Nghi before the last round is
  // cleared, stops rather than fight one back.
  // A player who opens PK leaves Trạng thái hòa bình, so a skipped player who attacks us can be fought back.
  function onAttacked(event) {
    if (event?.targetId !== characterId || event.attackerId === characterId) return;
    const actor = scene.chars.get(event.attackerId);
    if (actor && isPlayer(actor)) peaceSkips.delete(actor.id);
    // Players only weighs a player who hits us in pick instead (see PK targeting).
    if (pkOrder && actor && isPlayer(actor)) return pkHitBy(actor);
    if (order || (monstersOnly && !map) || prey || attackable(aggressor)) return;
    if (map?.bossesLast && actor && isElite(actor)) {
      stop(`${actor.name || 'Một boss'} đã tấn công trước lượt của nó. Tự Đánh đã dừng.`);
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
  // With Đổi mục tiêu liên tục nearly every refusal follows shots at several players, so it's noted once a run.
  let sharedRefusalNoted = false;
  function onNotice(event) {
    if (!active || !event?.srv) return;
    const text = String(event.text ?? '').normalize('NFC').trim();
    if (map && rewardNotice.test(text)) return rewarded();
    if (!peaceNotice.test(text)) return;
    const at = now();
    for (const [actor, shotAt] of playerShots) if (at - shotAt > peaceBlameMs) playerShots.delete(actor);
    if (playerShots.size !== 1) {
      if (playerShots.size && !(switchTargets && sharedRefusalNoted)) {
        sharedRefusalNoted = true;
        note('Có người chơi đang ở Trạng thái hòa bình, nhưng vừa đánh nhiều hơn một người. Chưa bỏ qua ai.');
      }
      return;
    }
    const [actor] = playerShots.keys();
    playerShots.clear();
    if (peaceful(actor)) return;
    peaceSkips.set(actor.id, { at, until: at + (arena ? arenaPeaceSkipMs : peaceSkipMs) });
    note(`${actor.name || 'Một người chơi'} đang ở Trạng thái hòa bình. ${arena ? 'Đánh người khác hoặc chờ 5 giây' : 'Bỏ qua người này 30 phút'}.`);
    reactNow();
  }

  // Only a notice that arrives on the map being cleared counts.
  function rewarded() {
    if (rewardedAt !== null || game.sceneId !== sceneId || game.loading) return;
    rewardedAt = now();
    window[rewardKey] = { runId, sceneId };
    note('Đã nhận phần thưởng phó bản.');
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
        lastKillAt = at;
      }
      if (valid(actor)) {
        lastSeenAt = at;
        // Start a fresh lap at the next waypoint, not at the original point of the run.
        lapStart = waypoint;
        lapReached = false;
        emptySweeps = 0;
      }
    }
  }

  function search(at, moving) {
    if (map?.idle === 'rally') {
      const end = grid.nearestWalkable(...(bossSpot ?? middle)) ?? middle;
      if (distance(end[0], end[1], player) <= 2) {
        message = 'Đang chờ boss tiếp theo…';
        return;
      }
      message = 'Đang đi tới chỗ boss…';
      if (moving || at < patrolRetryAt) return;
      if (!walkToward(end)) {
        patrolRetryAt = at + 1000;
        message = 'Không có đường tới chỗ boss…';
      }
      return;
    }
    message = `Đang quét bản đồ tìm ${targetLabel}…`;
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
    stop('Không có đường để quét phần còn lại của bản đồ.');
  }

  // Guarding: with nothing in range, back onto the guarded tile to wait there. Never a patrol, so
  // monsters coming from any side meet the character at the same place.
  function holdSpot(at, moving) {
    const spot = `(${anchorX}, ${anchorY})`;
    if (player.tx === anchorX && player.ty === anchorY) {
      message = `Đang giữ ô ${spot}, chờ ${targetLabel}…`;
      return;
    }
    message = `Đang về ô ${spot}…`;
    if (moving || at < patrolRetryAt) return;
    const path = game.findRoute(anchorX, anchorY);
    if (isTileRoute(path) && path.length >= 4 && !(path.length % 2) && routeInArea(path, outerLimit())) {
      if (startWalk(path)) followLeg();
      return;
    }
    patrolRetryAt = at + 1000;
    message = `Chưa có đường về ô ${spot}. Đang thử lại…`;
  }

  // Short legs, so a stopped session doesn't keep walking far. A ready shot cuts a leg short.
  function walkToward([tx, ty]) {
    const path = game.findRoute(tx, ty);
    if (!isTileRoute(path) || path.length < 4 || path.length % 2) return false;
    if (startWalk(path.slice(0, (sweepSteps + 1) * 2))) {
      followLeg();
      searchLeg = leg;
    }
    return true;
  }

  // Picking up a drop or walking back into the area. Like a patrol, a loot trip only takes shots
  // it can fire from where it is; it never approaches or chases.
  const dropsDue = () => moneyFirst && now() - lastKillAt < dropWaitMs;
  const looting = () => !intercept && (!!pickup || lootExcursion || dropsLeft || dropsDue());
  // Drops no walk reaches now, such as on another island of Vân Đài, until they are worth another look.
  const cutOffDrops = new WeakMap();
  // With jumping on, a fight with a player stays in the air to dodge their skills, so drops wait
  // until it is over. A pickup already under way still finishes. With loot aside, drops never wait.
  const dueling = () => !lootAside && jumps && !!target && isPlayer(target) && valid(target);
  const lootStepDue = at => !!lootAside && !!pickup && !pickup.sent && !pickup.stuck
    && player.tx === pickup.firedFrom.tx && player.ty === pickup.firedFrom.ty && at - pickup.firedFrom.at < lootStepMs;
  // How far from the starting tile the character may stand right now.
  const outerLimit = () => intercept ? Infinity : Math.max(huntOut ? huntRadius : radius, lootExcursion ? pickupRadius : radius, strayLimit);
  // H5 walks a queued shot toward its target. Toward a player Tự Đánh would hunt, that walk is a hunt too.
  const huntChase = () => !!queued?.aim && hotbar.pending() && hunted(queued.aim) && valid(queued.aim);
  const reach = (x, y) => Math.max(Math.abs(x - anchorX), Math.abs(y - anchorY));

  // Liên trảm thứ 10. The game's hint says the 10th kill of each 10-kill streak can finish any small monster
  // (小怪) at once. With 9 of the 10 made and the streak still running, the next shot goes to the normal
  // monster (mobType 0) a ready attack can hit with the most HP left, and stays on it while the count holds.
  // The client hides the streak's bar (.pve-combo) once its time runs out, but leaves game.combo as it was.
  // Some monsters' HP comes in units the client multiplies by scene.mobHpK to show it, as on the target bar.
  let tenthSaved = null;
  const hpLeft = actor => actor.hp * (scene.mobHpK?.get?.(actor.cfgId) || 1);
  const streakRunning = () => [...document.querySelectorAll('.pve-combo')].some(el => !el.classList?.contains('hidden'));
  const small = actor => isMonster(actor) && actor.mobType === 0 && !isElite(actor) && finite(actor.hp, 1);
  function tenthKillTarget(canHitNow, reachable) {
    const count = game.combo?.count;
    if (!Number.isSafeInteger(count) || count % 10 !== 9 || !streakRunning()) {
      tenthSaved = null;
      return null;
    }
    const fits = actor => small(actor) && valid(actor) && reachable(actor) && canHitNow(actor);
    if (tenthSaved?.count === count && fits(tenthSaved.actor)) return tenthSaved.actor;
    let toughest = null;
    for (const actor of scene.list) if (fits(actor) && (!toughest || hpLeft(actor) > hpLeft(toughest))) toughest = actor;
    tenthSaved = toughest && { actor: toughest, count };
    return toughest;
  }

  // PK targeting: players only (targetMode 'playersOnly'), which Tự PK, Liên Đấu 3vs3, and Thích Khách
  // send. Other target modes skip it.
  // Without a Thích Khách prey, targets go in the order of the game's own PK picker (chunk-KSLX64RK.js
  // `se`, build 0df63b6751ac): the lowest tile distance times 0.35 for a player who hit us in the last
  // 6 s, 0.6 for the current target, and 0.7 for a player below 35% HP (the game's own weight there is
  // 2.5 against, for a player others are hitting). A player who hits us is weighted, not fought back
  // outright. First the players a ready attack can hit now, then those to chase. Tự PK's listed enemies go
  // through both steps before anyone else, so one in sight is chased even with someone else in reach. With Đổi mục
  // tiêu liên tục, the players in reach take turns, one attack each, and the current one gets no weight among them.
  // On the whole map, with nobody in sight, it hunts instead of going straight to the sweep: to where a
  // player was last seen in the last 30 s, an enemy's spot before a newer one, then once to the map's middle, then the sweep. A player
  // seen on any of those legs is taken on the next tick: with jumping on, jumped at from the leg, and
  // in reach while every attack cools down, waited for where the leg stopped.
  const pkOrder = playersOnly && !prey;
  const pkHunts = playersOnly && wholeMap && !mouseMove;
  const pkHitMs = 6000;
  const pkSeenMs = 30_000;
  // Player ID -> when they last hit us.
  const pkHits = new Map();
  // Player ID -> { actor, x, y, at, enemy }: where and when a valid target was last seen, and whether it was an
  // enemy then, since the client may drop a guild tag once its player is out of sight.
  const pkSightings = new Map();
  const pkSaw = (actor, at) => pkSightings.set(actor.id, { actor, x: actor.tx, y: actor.ty, at, enemy: isEnemy(actor) });
  // Whether this stretch with nobody in sight has been to the middle already.
  let pkCentered = false;
  const pkMiddle = pkHunts ? grid.nearestWalkable(Math.floor(grid.w / 2), Math.floor(grid.h / 2)) : null;
  // The last leg search() or a hunt walked, and the hunt's leg with the sighting it heads for (null
  // for the middle), so a stalled hunt leg gives up its spot instead of a sweep waypoint.
  let searchLeg = null;
  let pkHeading = null;
  const pkHitRecently = (actor, at = now()) => at - (pkHits.get(actor.id) ?? -Infinity) <= pkHitMs;
  const pkFromSearch = () => playersOnly && !!leg && leg === searchLeg;

  function pkHitBy(actor) {
    const at = now();
    for (const [id, hitAt] of pkHits) if (at - hitAt > pkHitMs) pkHits.delete(id);
    pkHits.set(actor.id, at);
    if (!attackable(actor)) return;
    if (pkHunts) pkSaw(actor, at);
    reactNow();
  }

  // Each tick, before picking. A sighting goes once it is old, or once that player is in sight but no
  // longer a target, such as dead or shielded.
  function pkLook(at) {
    for (const [id, seen] of pkSightings) {
      if (at - seen.at > pkSeenMs || (scene.chars.get(id) === seen.actor && !valid(seen.actor))) pkSightings.delete(id);
    }
    for (const actor of scene.list) {
      if (!valid(actor)) continue;
      pkCentered = false;
      if (isPlayer(actor) && !(blocked.get(actor) > at)) pkSaw(actor, at);
    }
  }

  // Đổi mục tiêu liên tục: the players already attacked this round, and the last one attacked.
  const pkStruck = new Set();
  let pkLastStruck = null;
  // Of the players in reach, those whose turn it is. Once all had theirs, a new round starts for them, and the last
  // one attacked waits while anyone else is in reach. Someone out of reach keeps their mark, so a short skill that
  // reaches only one player doesn't restart the round for the rest.
  function pkRound(near) {
    if (near.every(actor => pkStruck.has(actor))) for (const actor of near) pkStruck.delete(actor);
    const others = near.filter(actor => actor !== pkLastStruck);
    const fresh = others.filter(actor => !pkStruck.has(actor));
    return fresh.length ? fresh : others.length ? others : near;
  }

  function pkLowest(at, actors, currentWeight = 0.6) {
    const low = actor => finite(actor.maxHp, 1) && finite(actor.hp) && actor.hp / actor.maxHp < 0.35;
    let least = null, leastScore = Infinity;
    for (const actor of actors) {
      const score = distance(player.tx, player.ty, actor) * (pkHitRecently(actor, at) ? 0.35 : 1)
        * (actor === target ? currentWeight : 1) * (low(actor) ? 0.7 : 1);
      if (score < leastScore) { least = actor; leastScore = score; }
    }
    return least;
  }

  // Di chuyển bằng chuột: a right-click on the map moves to the next player an attack reaches, by the same score with
  // listed enemies first, and passes each of them once before starting over. Whoever it lands on stays the target until
  // they can't be attacked any more, whatever the score, the enemy list, or Đổi mục tiêu liên tục says (see steered).
  let chosen = null;
  const passed = new Set();
  function release() {
    chosen = null;
    passed.clear();
  }
  // H5 answers only the left button on its map canvas, so the right one is free there. Its windows use it themselves.
  function rightClick(event) {
    if (event.isTrusted && event.button === 2 && event.target?.id === 'game' && !player.dead) nextTarget();
  }
  function nextTarget() {
    const at = now();
    const attacks = skills();
    const near = scene.list.filter(actor => valid(actor) && isPlayer(actor) && !(blocked.get(actor) > at)
      && attacks.some(({ known }) => inReach(known.def, actor)));
    const current = chosen ?? target;
    if (current) passed.add(current);
    if (near.every(actor => passed.has(actor))) for (const actor of near) passed.delete(actor);
    const others = near.filter(actor => actor !== current);
    // With no one else in reach, the current one is kept, now as the player's choice.
    const fresh = others.length ? others.filter(actor => !passed.has(actor)) : near;
    if (!fresh.length) return;
    const foes = fresh.filter(isEnemy);
    chosen = pkLowest(at, foes.length ? foes : fresh);
    passed.add(chosen);
    if (chosen !== current) note(`Đổi mục tiêu sang ${chosen.name || targetLabel}.`);
    reactNow();
  }

  function pkPick(at, canHitNow, canChase, reachable) {
    for (const actor of pkStruck) if (scene.chars.get(actor.id) !== actor) pkStruck.delete(actor);
    const lowest = (actors, currentWeight) => pkLowest(at, actors, currentWeight);
    const best = enemiesOnly => {
      const rivals = scene.list.filter(actor => valid(actor) && isPlayer(actor) && reachable(actor) && (!enemiesOnly || isEnemy(actor)));
      const near = rivals.filter(canHitNow);
      if (near.length) return switchTargets ? lowest(pkRound(near), 1) : lowest(near);
      const chased = rivals.filter(canChase);
      if (!switchTargets) return lowest(chased);
      // Between casts, stay with those an attack still cooling down reaches, instead of leaving them for someone farther.
      const attacks = skills().filter(({ known }) => known.mpCost <= model.mp);
      const soon = chased.filter(actor => attacks.some(({ known }) => inReach(known.def, actor)));
      return lowest(soon.length ? soon : chased);
    };
    return (hasEnemies ? best(true) : null) ?? best(false);
  }

  // Returns true while hunting, false for the sweep.
  function pkHunt(at, moving) {
    const sooner = (a, b) => (a.enemy !== b.enemy ? a.enemy : a.at !== b.at ? a.at > b.at
      : distance(a.x, a.y, player) < distance(b.x, b.y, player));
    for (;;) {
      let seen = null;
      for (const entry of pkSightings.values()) if (!seen || sooner(entry, seen)) seen = entry;
      if (!seen) break;
      if (distance(seen.x, seen.y, player) <= 2) {
        pkSightings.delete(seen.actor.id);
        continue;
      }
      message = 'Đang tới chỗ vừa thấy người chơi…';
      if (moving || at < patrolRetryAt) return true;
      if (pkWalk(grid.nearestWalkable(seen.x, seen.y), seen.actor.id)) return true;
      pkSightings.delete(seen.actor.id);
    }
    if (pkCentered || !Array.isArray(pkMiddle)) return false;
    if (distance(pkMiddle[0], pkMiddle[1], player) <= 4) {
      pkCentered = true;
      return false;
    }
    message = 'Đang ra giữa bản đồ tìm người chơi…';
    if (moving || at < patrolRetryAt) return true;
    if (pkWalk(pkMiddle, null)) return true;
    pkCentered = true;
    return false;
  }

  function pkWalk(end, id) {
    if (!Array.isArray(end) || !walkToward(end)) return false;
    pkHeading = { leg, id };
    return true;
  }

  // In a Liên Đấu 3vs3 match a shield goes within seconds, so with no one else to fight, Players only stands and
  // waits for the nearest player behind one instead of hunting away from them: one refused in the last 5 s, or one
  // whose shield buffs all end within pkShieldWaitMs. A longer or endless shield is left, as elsewhere.
  const pkShieldWaitMs = 10_000;
  function pkShieldEndsSoon(actor, at) {
    const list = shieldList(actor);
    return list.length > 0 && list.every(buff => buff.endAt > 0 && buff.endAt - at <= pkShieldWaitMs);
  }
  function pkWaitFor(at) {
    if (!pkOrder || !arena) return null;
    const allowed = actor => (typeof game.canHitPlayer === 'function' ? game.canHitPlayer(actor) : true);
    let nearest = null;
    let closest = Infinity;
    for (const actor of scene.list) {
      if (!actor || actor === player || !isPlayer(actor) || actor.id === characterId || actor.dead || actor.noHit
        || !finite(actor.tx) || !finite(actor.ty) || scene.chars.get(actor.id) !== actor || spared(actor)
        || distance(anchorX, anchorY, actor) > chaseLimit(actor)) continue;
      if (!(peaceful(actor) || (shielded(actor) && pkShieldEndsSoon(actor, at))) || !allowed(actor)) continue;
      const d = distance(player.tx, player.ty, actor);
      if (d < closest) { nearest = actor; closest = d; }
    }
    return nearest;
  }

  function pkStalled() {
    if (pkHeading.id === null) pkCentered = true;
    else pkSightings.delete(pkHeading.id);
    pkHeading = null;
  }
  // End of PK targeting.

  function pick(at, readyAttacks) {
    if (order) {
      const available = actor => valid(actor) && !(blocked.get(actor) > at);
      if (orderTarget) return available(orderTarget) ? orderTarget : null;
      let nearest = null;
      let closest = Infinity;
      for (const actor of scene.list) {
        if (!available(actor)) continue;
        const d = distance(player.tx, player.ty, actor);
        if (d < closest) { nearest = actor; closest = d; }
      }
      return nearest;
    }
    const canHitNow = actor => readyAttacks.some(({ known }) => inReach(known.def, actor));
    if (aggressor && (!(looting() || arriving) || canHitNow(aggressor))) return aggressor;
    const reachable = actor => !(blocked.get(actor) > at || shotUntil.get(actor) > at);
    // Stay with a live boss during cooldowns instead of resuming one-shot farming around it.
    if (!looting() && spacingBoss(target) && valid(target) && reachable(target)) return target;
    if (oneShot && monstersOnly && !readyAttacks.length) return null;
    // Outside the training area, only a hunted player is approached; anything else waits for the walk back.
    const outside = !inArea(player.tx, player.ty);
    const canChase = actor => !mouseMove && !looting() && !arriving && (hunted(actor) || (!outside && (!oneShot || !isMonster(actor))));
    const current = valid(target) && reachable(target) ? target : null;
    // Boss first: keep a boss being fought, else take the nearest one before any player. On a loot trip, only one
    // a ready attack reaches.
    if (bossFirst) {
      if (current && isBoss(current) && (!looting() || canHitNow(current))) return current;
      let boss = null;
      let closestBoss = Infinity;
      for (const actor of scene.list) {
        if (!isBoss(actor) || !valid(actor) || !reachable(actor) || !(canChase(actor) || (looting() && canHitNow(actor)))) continue;
        const d = distance(player.tx, player.ty, actor);
        if (d < closestBoss) { boss = actor; closestBoss = d; }
      }
      if (boss) return boss;
    }
    if (pkOrder) return pkPick(at, canHitNow, canChase, reachable);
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
    // Liên trảm thứ 10 comes before a Tinh Anh, which gets its shots back after, but never takes a player's.
    if (tenthKill && !(current && !isMonster(current) && canHitNow(current))) {
      const tenth = tenthKillTarget(canHitNow, reachable);
      if (tenth) return tenth;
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
      if (lootAside && (d > lootAside.reach || cutOffDrops.get(drop) > now())) continue;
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
    if (!present && pickup.sent) lastPickupAt = at;
    if (!present || ground.waitLeft(drop.id) > 0 || at >= pickup.until || pickup.stalledMs >= pickupStallMs
      || (!pickup.sent && ground.want !== drop.id)) {
      if (lootExcursion && player.moving) game.haltHere();
      if (present && pickup.sent) refused(drop);
      releasePickup();
      // Removal isn't proof we received it; a timed-out or denied drop should not stall combat.
      lootAfter = present ? at + 1500 : at;
      return false;
    }
    message = `Đang nhặt ${drop.label || 'đồ'}…`;
    return true;
  }

  // A protected drop waits out its notice in pickDrop before the next send.
  function refused(drop) {
    const sends = (refusals.get(drop) ?? 0) + 1;
    refusals.set(drop, sends);
    if (sends < pickupSends) attempted.delete(drop);
    else note(`${drop.label || 'Một món đồ'} bị từ chối ${sends} lần. Bỏ qua.`);
  }

  function startPickup(at) {
    if (!loot || pickup || at < lootAfter || ground.want !== 0 || dueling()) return false;
    const drop = pickDrop();
    if (!drop) return false;
    if (lootAside && (drop.tx !== player.tx || drop.ty !== player.ty) && !isTileRoute(game.findRoute(drop.tx, drop.ty))) {
      cutOffDrops.set(drop, at + 5000);
      return false;
    }
    attempted.add(drop);
    approach = null;
    pickup = {
      drop, sentAt: ground.sentAt, until: Infinity, sent: false,
      left: distance(player.tx, player.ty, drop), stalledMs: 0, checkedAt: at,
      firedFrom: { tx: player.tx, ty: player.ty, at },
    };
    walkToDrop();
    return keepInArea(at) || pickupBusy(at) || lootExcursion || player.moving || !!game.route;
  }

  // H5 keeps the drop queued (ground.want) until we step onto its tile, from any walk. A shot
  // can cut the loot walk short without dropping the pick, so walk on, then back into the area.
  // If H5 didn't start a walk, wait out the stall limit instead of asking again.
  function continueTrip(at) {
    if (pickup) {
      message = `Đang nhặt ${pickup.drop.label || 'đồ'}…`;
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
    if (kind === 'attack') {
      lastShot = { entry, actor, aim };
      if (pickup) pickup.firedFrom = { tx: player.tx, ty: player.ty, at };
      spacingShot = spacingBoss(aim) ? aim : null;
    }
    if (aim && isPlayer(aim)) {
      playerShots.set(aim, at);
      if (switchTargets) {
        pkStruck.add(aim);
        pkLastStruck = aim;
      }
    }
    // One shot won't kill a Tinh Anh, so it isn't skipped like a normal monster.
    if (actor && !isElite(actor)) shotUntil.set(actor, at + shotGraceMs);
    if (kind === 'buff') confirming = { id: known.def.id, name: known.def.name || 'Chiêu hỗ trợ', until: at + buffConfirmMs };
    if (kind === 'heal') healAfter = at + 1000;
  }

  function cast(entry, at, actor = null, walk = null) {
    const { known } = entry;
    const sentAt = known.sentAt;
    const aim = entry.kind === 'attack' ? scene.target : null;
    // Same skill routine as the hotbar, without selecting a new default attack or using quick items.
    casting = true;
    try { hotbar.cast(known); }
    finally { casting = false; }
    if (known.sentAt > sentAt) {
      sent(entry, at, actor, aim);
      if (actor || loot) {
        // Keep a ready follow-up shot ahead of movement. Otherwise use the gap to walk.
        if (!spacingShot && active && game.canAct && !aggressor && !game.autoAttack && !game.keyWalking && !game.stickHeld
          && !player.dead && !player.jumping && !player.moving && !game.route && !hotbar.pending()
          && !shotReady(at)) walkGap(at, actor);
        recheckShot = true;
        watchShotFrame();
      }
    } else if (hotbar.pending()) {
      queued = { entry, sentAt, actor, walk, aim };
      if (stopRedirectedShot()) return;
      if (actor || walk) watchShotFrame();
    } else rejectedCast(at, 'Game không nhận chiêu.');
  }

  // A stun or another client state can refuse casts for a while. Back off, then try again.
  function rejectedCast(at, reason) {
    if (++rejected < 6) {
      retryAt = at + 200;
      return;
    }
    rejected = 0;
    retryAt = at + 3000;
    note(`${reason} Thử lại sau 3 giây.`);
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

  // After a close-range boss cast, take up to two steps away. Never go round a wall toward the boss,
  // stop next to a gate, or give up the reach of every affordable attack just to gain space.
  function stepBack(actor, affordable, at) {
    if (!spacingBoss(actor) || !eligible(actor) || looting() || game.stickHeld) return false;
    const bx = worldX(actor) / 25, by = worldY(actor) / 25;
    const gap = (x, y) => (x - bx) ** 2 + (y - by) ** 2;
    const { tx, ty } = player;
    const here = gap(tx, ty);
    if (gap(worldX(player) / 25, worldY(player) / 25) > 4) return false;
    const reach = Math.max(0, ...affordable.map(({ known }) => known.def.range)) ** 2;
    const safe = (x, y) => x >= 0 && y >= 0 && x < grid.w && y < grid.h && !byGate(x, y)
      && (!map.gate || distance(x, y, map.gate) > gateGap);
    for (const steps of [2, 1]) {
      const ends = patrolPoints.map(([dx, dy]) => [tx + dx * steps, ty + dy * steps]);
      ends.sort(([x, y], [u, v]) => gap(u, v) - gap(x, y));
      for (const [x, y] of ends) {
        if (!safe(x, y) || gap(x, y) <= here || gap(x, y) > reach) continue;
        const route = game.findRoute(x, y);
        if (!isTileRoute(route) || route.length !== (steps + 1) * 2 || route[0] !== tx || route[1] !== ty
          || route.at(-2) !== x || route.at(-1) !== y) continue;
        let prev = here;
        let good = true;
        for (let i = 2; i < route.length; i += 2) {
          const rx = route[i], ry = route[i + 1];
          const next = gap(rx, ry);
          if (!safe(rx, ry) || next <= prev) { good = false; break; }
          prev = next;
        }
        if (!good) continue;
        if (!startWalk(route)) return false;
        retreat = { route, actor, until: at + 1500 };
        message = `Đang lùi xa ${actor.name || 'boss'}…`;
        return true;
      }
    }
    return false;
  }

  function approachTo(actor, def, at) {
    if (leapAt(actor, at, { outOfReach: true, cutOff: hopsIslands && !routeTo(actor, def, chaseLimit(actor)) })) return;
    message = `Đang tới gần ${actor.name || targetLabel}…`;
    if (approach?.actor === actor && player.moving
      && (at < approach.at + 400 || (approach.tx === actor.tx && approach.ty === actor.ty))) return;
    const route = routeTo(actor, def, chaseLimit(actor));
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

  // Khinh công in a fight with a player, for as long as the client allows a jump. Being in the air
  // dodges the player's skills (the user's live experience), and casts at a target in reach still go
  // out mid-air, so the fight becomes a chain of jumps with casts in between. `inner` keeps two tiles
  // of the shortest affordable reach in hand, so one step by the player doesn't take them out of it.
  // A player farther than that is jumped toward, landing `inner` from them on the straight line, and
  // H5 shortens a jump past its 20-tile limit or onto a wall. One within it is jumped around: a short
  // hop to a random tile inside the same circle. Both ends are inside the circle, so the whole flight
  // stays in reach. The landing keeps to the same limit as walking there. The retreat style instead
  // uses the second-longest affordable ranged reach and backs off along the ray from a nearby player
  // when there's room.
  // When the jump toward or away is too short for H5 (under sqrt(2) tiles lands back on the same tile)
  // or blocked, it makes such a hop too. From outside the circle, that always gets closer. With no tile
  // to hop to, it jumps on the spot if an attack will still reach the player, so the character never
  // just stands there. The caller walks to a player out of its attack's reach (`outOfReach`) instead.
  // All of this is measured to where a player in the air will land: aiming at the tile they are over
  // would leave the character out of reach once both land.
  // A PK sweep or hunt leg is cut short for a jump like any other walk.
  // Returns true while a jump is sent or waiting for the character to settle, and false to walk or
  // fight from the ground instead: no Thể lực, a map without jumping, a refused jump, or a player out
  // of reach with no jump that gets closer.
  // `cutOff` says no walk reaches the player (see hopsIslands): then it jumps to reach them, whatever the switch.
  function leapAt(actor, at, { outOfReach = false, waitingForRevive = false, cutOff = false } = {}) {
    if ((!jumps && !cutOff && actor !== intercept) || !isPlayer(actor) || looting() || (leg && !pkFromSearch()) || leap || hotbar.pending()
      || game.canAct !== true || at < jumpAfter) return false;
    const { state } = leaper;
    const cost = finite(leaper.cost, 1) ? leaper.cost : 20;
    if (state && (state.permit !== true || (state.free !== true && !(state.pp >= cost)))) return false;
    const reaches = skills().filter(({ known }) => known.mpCost <= model.mp && finite(known.def.range, 1))
      .map(({ known }) => known.def.range);
    if (!waitingForRevive && !reaches.length) return false;
    const inner = waitingForRevive ? 3 : Math.max(Math.min(...reaches) - 2, 1);
    const limit = chaseLimit(actor);
    const flight = leaper.flights?.get?.(actor.id);
    const spot = flight?.c === actor && Number.isSafeInteger(flight.ex) && Number.isSafeInteger(flight.ey)
      ? { tx: flight.ex, ty: flight.ey } : actor;
    const dx = player.tx - spot.tx;
    const dy = player.ty - spot.ty;
    const gap = Math.hypot(dx, dy);
    // Back off only from nearby players, leaving at least two affordable ranged attacks in reach.
    const ranged = !waitingForRevive && !cutOff && pkJumpStyle === 'retreat'
      ? reaches.filter(range => range > 2).sort((a, b) => b - a) : [];
    const retreatReach = Math.min(ranged[1] ?? 0, 20);
    const away = gap > 0 && gap <= 12 && gap < retreatReach - 0.5;
    const circle = retreatReach || inner;
    const toward = gap > circle + 0.5;
    let landing;
    if (away) {
      const x = dx * retreatReach / gap;
      const y = dy * retreatReach / gap;
      let bestError = Infinity;
      // Choose the closest grid tile to the ray endpoint without rounding outside skill reach.
      for (const rx of [Math.floor(x), Math.ceil(x)]) {
        for (const ry of [Math.floor(y), Math.ceil(y)]) {
          const error = Math.hypot(rx - x, ry - y);
          const endGap = Math.hypot(rx, ry);
          if (error >= bestError || endGap > retreatReach || endGap < gap + 0.5) continue;
          const tx = spot.tx + rx;
          const ty = spot.ty + ry;
          if (!inArea(tx, ty, limit)) continue;
          const end = leaper.preview(tx, ty, {});
          if (end?.ok && end.x === tx && end.y === ty) {
            bestError = error;
            landing = { x: tx, y: ty };
          }
        }
      }
    } else if (toward) {
      const scale = (gap - circle) / gap;
      const end = leaper.preview(player.tx + Math.round(-dx * scale), player.ty + Math.round(-dy * scale), {});
      if (end?.ok && Number.isSafeInteger(end.x) && Number.isSafeInteger(end.y) && inArea(end.x, end.y, limit)
        && Math.hypot(spot.tx - end.x, spot.ty - end.y) <= gap - 0.5) landing = { x: end.x, y: end.y };
    }
    if (!landing) {
      const hops = [];
      for (let hx = -hopTiles; hx <= hopTiles; hx++) {
        for (let hy = -hopTiles; hy <= hopTiles; hy++) {
          const x = player.tx + hx, y = player.ty + hy;
          if ((!hx && !hy) || Math.hypot(hx, hy) > hopTiles || (x === spot.tx && y === spot.ty)
            || Math.hypot(x - spot.tx, y - spot.ty) > circle || (x === takeoff?.x && y === takeoff?.y)
            || !inArea(x, y, limit)) continue;
          // Only a landing H5 doesn't move counts: a wall would shorten the hop out of the circle.
          const end = leaper.preview(x, y, {});
          if (end?.ok && end.x === x && end.y === y) hops.push({ x, y });
        }
      }
      if (hops.length) landing = hops[Math.floor(Math.random() * hops.length)];
      // A corpse has no attack's reach to go by, so it counts as near from two tiles outside the circle.
      else if (waitingForRevive ? gap > inner + 2 : outOfReach || !reaches.some(range => inReach({ range }, spot))) return false;
      // H5's preview is never ok for the character's own tile, but its tryJump does jump on the spot.
      else landing = { x: player.tx, y: player.ty };
    }
    if (toward && !waitingForRevive) message = `Đang nhảy tới ${actor.name || targetLabel}…`;
    if (player.moving || game.route) {
      if (leg) haltLeg();
      else game.haltHere();
      approach = null;
      return true;
    }
    if (stillSince === null || at - stillSince < jumpSettleMs) return true;
    if (!inArea(landing.x, landing.y)) huntOut = true;
    const from = { x: player.tx, y: player.ty };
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
    takeoff = from;
    leap = { actor, x: landing.x, y: landing.y, at, toward };
    watchShotFrame();
    return true;
  }

  // Movement waits for the landing; casts at targets in reach don't. The client ends the flight at
  // once if the server refuses it, short of the landing tile and the 500 ms minimum. For a hop of a tile
  // or on the spot, only the time tells.
  function inFlight(at) {
    if (player.jumping || leaper.isFlying(player)) {
      if (at - leap.at >= leapLimitMs && !leap.late) {
        // A hidden tab can hold the client's flight. Wait for the landing, then walk for a while.
        leap.late = true;
        jumpAfter = at + jumpPauseMs;
        note('Cú nhảy chưa đáp sau 5 giây. Chờ nó đáp, rồi đi bộ thay vì nhảy trong một phút.');
      }
      if (leap.late) message = 'Đang chờ nhảy xong…';
      return true;
    }
    const refused = at - leap.at < minFlightMs || distance(leap.x, leap.y, player) > 1;
    leapRefusals = refused ? leapRefusals + 1 : 0;
    if (leapRefusals >= leapRefusalLimit) {
      leapRefusals = 0;
      jumpAfter = at + jumpRetryMs;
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
    note('Game không bắt đầu đi. Đang thử lại.');
    return false;
  }

  function startPatrolLeg(end, steps) {
    if (!end || !inArea(end[0], end[1]) || (end[0] === player.tx && end[1] === player.ty)) return false;
    const path = game.findRoute(end[0], end[1]);
    if (!isTileRoute(path) || path.length < 4 || !routeInArea(path)) return false;
    // Short legs keep a walk from continuing far if the session ends mid-route.
    message = 'Đang tuần quanh chỗ luyện…';
    if (startWalk(path.slice(0, (steps + 1) * 2))) followLeg();
    return true;
  }

  function patrol(at, steps = patrolSteps) {
    if (anywhere) return huntLeg(at, steps);
    // With no monster to walk to, the loop below looks for one.
    if (seeks && huntLeg(at, steps)) return true;
    const afterShot = steps < patrolSteps;
    message = 'Đang chờ đường đi trong phạm vi luyện…';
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
  // A monster with no route is skipped for 3 s, like a failed approach. Tới quái gần nhất walks the same way in a
  // training area, on routes that stay inside it, and returns false with no monster left to walk to.
  function huntLeg(at, steps) {
    let nearest = null;
    let closest = Infinity;
    let fresh = null;
    let closestFresh = Infinity;
    for (const actor of scene.list) {
      if (!valid(actor) || blocked.get(actor) > at || unwalkable.get(actor) > at) continue;
      const d = distance(player.tx, player.ty, actor);
      if (d < closest) { nearest = actor; closest = d; }
      if (d < closestFresh && !(shotUntil.get(actor) > at)) { fresh = actor; closestFresh = d; }
    }
    const actor = fresh ?? nearest;
    if (!actor) return anywhere ? search(at, false) : false;
    // Already beside it: the next ready skill goes there.
    if (closestFresh < 2 || (!fresh && closest < 2)) {
      message = `Đang chờ chiêu cho ${actor.name || `${targetLabel} tiếp theo`}…`;
      return true;
    }
    message = `Đang tới ${targetLabel} tiếp theo…`;
    if (at < patrolRetryAt) return true;
    const path = game.findRoute(actor.tx, actor.ty);
    if (!isTileRoute(path) || path.length < 4 || !routeInArea(path)) {
      (anywhere ? blocked : unwalkable).set(actor, at + 3000);
      return true;
    }
    if (startWalk(path.slice(0, (steps + 1) * 2))) {
      followLeg();
      legToward = actor;
    }
    return true;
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
  // to 2.5 s after sending it, and walks closer first if it has to. That walk and cast are ours. With Di chuyển
  // bằng chuột, a skill the player cast looks the same, so it isn't taken over, only waited out.
  function adoptRetry() {
    if (mouseMove || !lastShot || !hotbar.pending() || game.nowMs - lastShot.entry.known.sentAt > castRetryMs) return false;
    const { entry, actor, aim } = lastShot;
    queued = { entry, sentAt: entry.known.sentAt, actor, walk: null, aim };
    lastShot = null;
    note('Máy chủ từ chối một chiêu, nên game đi lại gần để ra chiêu lần nữa.');
    if (actor) watchShotFrame();
    return true;
  }

  // H5 can turn a queued shot into a chase. Halt it each time; the cast fires from here or the client drops it.
  function stopRedirectedShot() {
    if (!queued?.walk || !hotbar.pending() || !game.route || legPrefix(game.route, queued.walk)) return false;
    game.haltHere();
    note('Game định đuổi theo một chiêu đang chờ. Đã dừng việc đuổi.');
    return true;
  }

  // The last part of the way home, inside the training area with nothing to fight yet. Returns whether it goes on;
  // with no way there inside the area, training starts from here.
  function arrive(at, moving) {
    message = `Đang về chỗ luyện (${anchorX}, ${anchorY})…`;
    if (moving || at < patrolRetryAt) return true;
    const path = game.findRoute(anchorX, anchorY);
    if (!isTileRoute(path) || path.length < 4 || !routeInArea(path)) {
      arriving = false;
      return false;
    }
    if (startWalk(path.slice(0, (homeSteps + 1) * 2))) followLeg();
    return true;
  }

  function returnToArea(at) {
    message = arriving ? `Đang về chỗ luyện (${anchorX}, ${anchorY})…` : 'Đang quay về phạm vi luyện…';
    if (player.moving || game.route || at < returnAfter) return;
    const clamp = (value, anchor) => Math.min(anchor + radius, Math.max(anchor - radius, value));
    const edge = scene.grid.nearestWalkable(clamp(player.tx, anchorX), clamp(player.ty, anchorY));
    // Try the nearby edge first, then toward the anchor, and the other way round after a stalled
    // walk back. Stop at the first tile back inside. A route that stays where the character may
    // stand goes first; otherwise take the way around.
    // On the way home, the way to the spot itself goes first.
    const ends = returnStalls % 2 !== Number(arriving) ? [[anchorX, anchorY], edge] : [edge, [anchorX, anchorY]];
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
      if (!arriving) note('Đang đi đường vòng về phạm vi luyện.');
      return walkBack(detour, at);
    }
    returnAfter = at + returnRetryMs;
    message = 'Chưa có đường về phạm vi luyện. Đang thử lại…';
    note('Không có đường về phạm vi luyện. Đang thử lại.');
  }

  function walkBack(path, at) {
    const route = arriving ? path.slice(0, (homeSteps + 1) * 2) : path;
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
    note(`Bị ra ngoài phạm vi luyện ở ${player.tx}, ${player.ty}. Đang đi về.`);
    if (hotbar.pending()) dropChase();
    else if (player.moving || game.route) game.haltHere();
    releasePickup();
    approach = leg = target = null;
    returnAfter = Math.min(returnAfter, at);
  }

  // Only pickup walks, player hunts, and their return may leave the area. H5 halts at the current tile.
  function keepInArea(at) {
    if (intercept) return false;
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
      note('Game đuổi theo một chiêu ra ngoài phạm vi luyện. Đã bỏ chiêu đó.');
    } else {
      game.haltHere();
      // If H5 kept walking, the next tick halts it again, and a step past the edge is walked back.
      if (isTileRoute(game.route) && !routeInArea(game.route, limit)) {
        message = 'Đang dừng ở mép phạm vi luyện…';
        note('Game cứ đi quá mép phạm vi luyện. Đã dừng lại.');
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
      deaths++;
      note('Nhân vật đã chết.');
      releasePickup();
      death = { requested: false, manual: false, town: false };
      target = aggressor = queued = confirming = approach = leg = leap = spacingShot = retreat = null;
      legStopping = recheckShot = false;
      shotUntil = new WeakMap();
      movingSince = null;
      rejected = 0;
    }
    if (death.requested || death.manual || death.town) return;
    const rose = revive === true;
    if (!rose && townOnDeath !== true) return waitForRevive('Nhân vật đã chết.');
    if (blockingDialog()) {
      message = `Hãy đóng hộp thoại trong game để tự ${rose ? 'hồi sinh' : 'về thành'}…`;
      return;
    }
    // Normal field revive, or a phó bản's own Hồi sinh panel while clearing one. The client enables
    // either button only if a rose is in the bag or the server marks the revive free. Other modes can
    // use different items or rules, and Về thành is pressed only in the field.
    const prompts = [...document.querySelectorAll('.pk-revive, .pb-revive')].filter(isVisible);
    if (!prompts.length) {
      message = 'Đang chờ bảng Hồi sinh…';
      return;
    }
    const field = prompts.length === 1 && prompts[0].matches('.pk-revive:not(.is-cisha)');
    const dungeonPrompt = prompts.length === 1 && !!map && rose && prompts[0].matches('.pb-revive:not(.pb-revive-nf)');
    if (!field && !dungeonPrompt) {
      return waitForRevive(`Chế độ này không hỗ trợ ${rose ? 'tự hồi sinh bằng Hoa Hồng' : 'tự về thành'}.`);
    }
    let reason = 'Nhân vật đã chết.';
    if (rose) {
      const here = prompts[0].querySelector(field ? 'button.pk-rv-here' : 'button.pb-revive-here');
      reason = !here || !isVisible(here) ? 'Không bấm được nút hồi sinh tại chỗ.'
        : here.disabled || here.classList.contains('is-off') ? 'Không còn Hoa Hồng.' : '';
      if (!reason) {
        // One request per death. If it doesn't take, the game's own choices and countdown stay in charge.
        death.requested = true;
        message = 'Đang hồi sinh bằng Hoa Hồng…';
        here.click();
        return;
      }
    }
    // The player asked to walk back after a death in town, so skip the countdown: press Về thành once.
    // The session then ends as a trip to town once the game moves the character.
    if (townOnDeath !== true || !field) return waitForRevive(reason);
    const town = prompts[0].querySelector('button.pk-rv-town');
    if (!town || !isVisible(town) || town.disabled || town.textContent?.trim() !== 'Về thành') {
      return waitForRevive(rose ? reason : 'Không bấm được nút Về thành.');
    }
    death.town = true;
    message = `${rose ? `${reason} ` : ''}Đang về thành…`;
    town.click();
  }

  function waitForRevive(reason) {
    death.manual = true;
    message = `${reason} Hãy hồi sinh tại đây để luyện tiếp…`;
  }

  // Before the next action: counts a cast that has gone out since it was queued, and watches for a sent buff to show up.
  function settleCast(at) {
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
      note(`${confirming.name} chưa có hiệu lực. Thử lại sau ${wait / 1000} giây.`);
      confirming = null;
    }
  }

  // A queued cast the client let go of without sending.
  function dropQueued(at) {
    if (!queued) return;
    if (!queued.dropped) rejectedCast(at, 'Game không ra được chiêu đã xếp hàng.');
    queued = null;
  }

  // Casts a due heal or buff. Returns true while it takes the tick from the attacks.
  function castSupport(at) {
    const boost = support(at);
    if (!boost) return false;
    // Attacks hold for the rest of the gap, so a due buff isn't crowded out.
    if (boost.kind === 'buff' && at - lastSentAt < buffGapMs) {
      message = `Đang chờ ra ${boost.known.def.name || 'chiêu hỗ trợ'}…`;
      return true;
    }
    if (leg) {
      haltLeg();
      if (player.moving) return true;
    }
    message = `Đang ra ${boost.known.def.name || 'chiêu hỗ trợ'}…`;
    cast(boost, at);
    return true;
  }

  function noAttacks() {
    message = 'Thanh phím không có chiêu tấn công. Hãy đặt một chiêu lên phím 1–0 để luyện tiếp…';
    note('Thanh phím không có chiêu tấn công.');
  }

  // Of the attacks that can fire, the one cast longest ago goes next, so a skill passed over for
  // cooldown or reach, or refused by the server, keeps its turn. Ties, such as skills not cast
  // yet, go by hotbar slot.
  const waited = ({ known }) => lastCast.get(known.def.id) ?? -Infinity;
  const nextInRotation = entries => entries.reduce((next, entry) => !next || waited(entry) < waited(next) ? entry : next, null);

  const fighting = at => (target === aggressor || (pkOrder && pkHitRecently(target, at))
    ? `Đánh trả ${target.name || 'kẻ tấn công'}` : `Đang đánh ${isEnemy(target) ? 'kẻ thù ' : ''}${target.name || targetLabel}`);

  // Makes the picked target the client's. Returns false, and skips it for a while, if the client won't take it.
  function selectTarget(at) {
    message = fighting(at);
    if (scene.target !== target) game.setTarget(target);
    if (scene.target !== target || !eligible(target)) {
      note(`Không chọn được ${target.name || targetLabel}. Bỏ qua 3 giây.`);
      blocked.set(target, at + 3000);
      if (target === aggressor) aggressor = null;
      target = null;
      return false;
    }
    return true;
  }

  // Di chuyển bằng chuột: a whole tick of it, in place of everything that walks, jumps, or picks up. The player steers,
  // mostly with the game's Tự động nhảy (F4), and this only casts at whoever a ready attack reaches from here. A player
  // chosen with a right-click gets every attack that reaches them, and one about to be ready is waited for. Only when
  // none does is someone else attacked, until the chosen one is back in reach.
  const chosenWaitMs = 1500;
  function steered(at) {
    if (chosen && !valid(chosen)) release();
    // The player clicked someone to move, and the client would walk up to them and keep attacking.
    if (game.autoAttack) game.setTarget(null);
    settleCast(at);
    if (hotbar.pending()) return;
    dropQueued(at);
    if (game.canAct !== true || at < retryAt) return;
    // On foot, the client stops the walk to cast, which would fight the player's steering. In the air it casts at once.
    const flying = player.jumping || game.jump?.isFlying?.(player);
    if (!flying && (player.moving || game.route || game.keyWalking || game.stickHeld)) {
      message = 'Đang di chuyển…';
      return;
    }
    if (castSupport(at)) return;
    const attacks = skills();
    if (!attacks.length) return noAttacks();
    const affordable = attacks.filter(({ known }) => known.mpCost <= model.mp);
    if (!affordable.length) {
      message = 'Đang chờ hồi MP…';
      return;
    }
    const readyAttacks = affordable.filter(ready);
    const held = chosen && !(blocked.get(chosen) > at)
      && affordable.some(({ known }) => inReach(known.def, chosen) && known.cdEnd - game.nowMs <= chosenWaitMs);
    const next = held ? chosen : pick(at, readyAttacks);
    // The current target stays while the attacks that reach them cool down.
    if (!next && valid(target) && affordable.some(({ known }) => inReach(known.def, target))) {
      message = fighting(at);
      return;
    }
    target = next;
    if (!target) {
      message = 'Đang chờ người chơi vào tầm chiêu…';
      return;
    }
    if (!selectTarget(at)) return;
    const usable = readyAttacks.filter(({ known }) => inReach(known.def, target));
    if (usable.length) cast(nextInRotation(usable), at);
  }

  function tick() {
    recheckShot = false;
    const at = now();
    if (at >= expires) return stop('Bảng điều khiển đã ngắt. Tự Đánh đã dừng.');
    const reason = guard();
    // While dead, only the game's own return to town, after its countdown or Về thành, moves the character
    // to a new map. The session waits out the load, then ends.
    if (reason === gameChanged && death && window.vlcm === client && tiedToCharacter()) {
      if (game.loading) {
        message = 'Đang tải bản đồ…';
        return;
      }
      sentToTown = true;
      return stop('Đã về thành sau khi chết. Tự Đánh đã dừng.');
    }
    if (reason) return stop(reason);
    if (map?.watchEmpty) watchEmpty(at);
    const waiting = unsettled();
    if (waiting) {
      message = `${waiting} Đang chờ hồi phục…`;
      note(waiting);
      return;
    }
    dismissCampLeavePrompt();
    const jumper = autoJump();
    if (jumper) {
      message = `Hãy tắt ${jumper} của game để luyện tiếp…`;
      note(`${jumper} của game đang bật.`);
      return;
    }
    if (stoneUsePending && (bagUsePrompt() || bagUsePromptButtons())) return; // The supply poll stops without answering.
    if (pillsOn && bagUsePrompt()) {
      promptStopped = true;
      return stop(expPromptMessage);
    }
    if (player.dead) return handleDeath();
    const revived = death !== null;
    if (death) {
      if (!validHealth() || game.canAct !== true) return;
      death = null;
      note('Đã hồi sinh.');
      message = `Đã hồi sinh. Đang tìm ${targetLabel}…`;
    }
    if (!validHealth()) {
      message = 'Chưa đọc được máu của nhân vật. Đang chờ hồi phục…';
      note('Chưa đọc được máu của nhân vật.');
      return;
    }
    if (orderTarget) {
      if (orderTarget.dead || orderTarget.hp === 0) {
        orderIndex++;
        orderTarget = null;
      } else if (scene.chars.get(orderTarget.id) !== orderTarget) {
        // Leaving sight is not a kill. Search for this name again without advancing.
        orderTarget = null;
      }
    }
    if (map) tally(at);
    if (order && (orderDone() || rewardedAt !== null)) {
      if ((approach || leg || pickup || retreat) && (player.moving || game.route)) game.haltHere();
      releasePickup();
      approach = leg = retreat = target = null;
      dropsLeft = false;
      message = 'Đã đánh xong. Đang chờ…';
      return;
    }
    if (mouseMove) return steered(at);
    if (game.autoAttack) pause('có đòn đánh không do Tự Đánh', false);
    else if (!queued && hotbar.pending() && !adoptRetry()) pause('có chiêu không do Tự Đánh', false);
    else if (game.keyWalking) pause('bạn tự di chuyển', false);
    const airborne = !!leap && inFlight(at);
    if (!active) return;
    if (!leap && (player.jumping || (pkLeaps && leaper.isFlying(player)))) pause('có cú nhảy không do Tự Đánh', false);
    if (paused(at)) return;
    updateIntercept();
    if (pkHunts) pkLook(at);
    if (retreat) {
      const { route, actor, until } = retreat;
      if (game.route === route) {
        if (at < until && spacingBoss(actor) && eligible(actor)) return;
        game.haltHere();
      }
      retreat = null;
    }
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
          message = 'Đang chờ chiêu đã xếp hàng…';
          return;
        }
        if (approach) blocked.set(approach.actor, at + 3000);
        game.haltHere();
        if (!inArea(player.tx, player.ty) && ((lootExcursion && !pickup) || (huntOut && !approach) || strayLimit)) {
          // The next walk back starts from the other end.
          returnStalls++;
          returnAfter = at + 1000;
          note('Đường về phạm vi luyện bị kẹt. Đang thử đường khác.');
        }
        approach = null;
        if (leg) {
          // A stalled leg toward a monster skips that monster. Any other skips its waypoint.
          if (legToward) blocked.set(legToward, at + 3000);
          else if (pkHeading?.leg === leg) pkStalled();
          else if (arriving) arriving = !inArea(player.tx, player.ty);
          else nextPatrolPoint();
          leg = null;
        }
        releasePickup();
        movingSince = at;
        message = 'Đường đi bị kẹt. Đang tìm mục tiêu khác…';
        return;
      }
    } else movingSince = null;
    lastX = player.tx;
    lastY = player.ty;

    settleCast(at);
    keepInArea(at);
    if (!active) return;
    pickupBusy(at);
    // With loot aside, the wait after a refused or stalled pickup goes to the fight.
    dropsLeft = !intercept && !interceptReturning && !!loot && !pickup && ground.want === 0 && !dueling()
      && !(lootAside && at < lootAfter) && !!pickDrop();
    if (lootExcursion && !pickup && inArea(player.tx, player.ty)) lootExcursion = false;
    if (huntOut && inArea(player.tx, player.ty) && !approach?.out && !leap && !huntChase()) huntOut = false;
    if (inArea(player.tx, player.ty)) strayLimit = returnStalls = 0;
    if (hotbar.pending() || (moving && !approach && !leg)) {
      if (hotbar.pending() || !looting()) {
        message = moving && !hotbar.pending() ? 'Đang di chuyển…' : `Đang tới gần ${target?.name || 'mục tiêu'}…`;
      }
      return;
    }
    dropQueued(at);
    if (game.canAct !== true || at < retryAt) return;
    if (arriving && inArea(player.tx, player.ty)) {
      // Off first, so this looks only at what training there would fight.
      arriving = false;
      arriving = distance(anchorX, anchorY, player) > 2 && !attackable(aggressor) && !scene.list.some(valid);
    }
    // Stopping beside a gate would send the character through it, so nothing is cast there on the way home.
    const passingGate = arriving && byGate(player.tx, player.ty);
    if (!passingGate && (!moving || leg)) {
      if (castSupport(at)) return;
    }
    if (interceptDead) {
      if (scene.target === intercept) game.setTarget(null);
      message = `Đang chờ ${intercept.name} hồi sinh…`;
      if (!airborne) leapAt(intercept, at, { waitingForRevive: true });
      return;
    }
    if (interceptReturning) {
      if (airborne) return;
      if (!inArea(player.tx, player.ty)) return returnToArea(at);
      interceptReturning = false;
      if (leg) haltLeg();
    }
    const equipped = skills();
    // A retreat waits for the shot to be sent and for the character to be free to walk.
    if (spacingShot && !moving && !airborne) {
      const actor = spacingShot;
      spacingShot = null;
      if (stepBack(actor, equipped.filter(({ known }) => known.mpCost <= model.mp), at)) return;
    }
    // Standing still never patrols, so a wanted drop goes first. The walk still fires like a leg.
    if (!intercept && !oneShot && !moving && !airborne && startPickup(at)) return;
    if (lootStepDue(at)) {
      continueTrip(at);
      return;
    }
    if (dropsDue()) {
      message = 'Đang chờ đồ rơi…';
      return;
    }

    if (aggressor && (!attackable(aggressor) || blocked.get(aggressor) > at)) aggressor = null;
    if (!equipped.length) {
      if (singleTarget) {
        message = 'Đang chờ chiêu đánh một mục tiêu…';
        return;
      }
      return noAttacks();
    }
    const affordable = equipped.filter(({ known }) => known.mpCost <= model.mp);
    const readyAttacks = affordable.filter(ready);
    if (intercept && blocked.get(intercept) > at) {
      message = `Đang thử lại đường tới ${intercept.name}…`;
      return;
    }
    target = intercept ?? (passingGate ? null : pick(at, readyAttacks));
    if (!target && airborne) return;
    if (!target) {
      if (approach && player.moving) game.haltHere();
      approach = null;
      if (continueTrip(at) || (!moving && startPickup(at))) return;
      if (dropsLeft) {
        message = 'Đang nhặt đồ…';
        // A patrol leg gives way to a drop that can be picked up now.
        if (at >= lootAfter) haltLeg();
        return;
      }
      const shieldedRival = pkWaitFor(at);
      if (shieldedRival) {
        if (pkFromSearch()) haltLeg();
        message = `Đang chờ ${shieldedRival.name || 'người chơi'} hết Trạng thái hòa bình…`;
        return;
      }
      if (arriving && !airborne && arrive(at, moving)) return;
      if (anywhere && !oneShot) {
        if (leg || (pkHunts && pkHunt(at, moving))) return;
        return search(at, moving);
      }
      if (guarding) return holdSpot(at, moving);
      if (!oneShot) {
        message = `Đang chờ ${targetLabel}…`;
        return;
      }
      if (leg) {
        if (!anywhere && !legToward) message = 'Đang tuần quanh chỗ luyện…';
        return;
      }
      if (!moving) patrol(at);
      return;
    }
    if (!selectTarget(at)) return;

    if (order) orderTarget = target;

    if (!affordable.length) {
      if (target === aggressor) haltLeg();
      if (approach && moving) game.haltHere();
      approach = null;
      message = 'Đang chờ hồi MP…';
      return;
    }
    const usable = readyAttacks.filter(({ known }) => inReach(known.def, target));
    const area = seeks && isMonster(target) ? usable.filter(({ known }) => areaAttack(known.def)) : [];
    const action = nextInRotation(area.length ? area : usable);
    if (!action) {
      if (airborne) {
        if (leap.toward) message = `Đang nhảy tới ${leap.actor.name || targetLabel}…`;
        return;
      }
      // A gap with no immediate shot goes to a wanted drop before any approach.
      if (!intercept && !moving && startPickup(at)) return;
      // Don't walk straight back to use a shorter skill. Hold position while a skill that can
      // reach cools down, and only approach if the boss is out of reach and a shot is ready.
      if (spacingBoss(target) && (!readyAttacks.length || affordable.some(({ known }) => inReach(known.def, target)))) {
        if (approach && moving) game.haltHere();
        approach = null;
        message = `Đang giữ khoảng cách với ${target.name || 'boss'}…`;
        return;
      }
      const { def } = nextInRotation(readyAttacks.length ? readyAttacks : affordable).known;
      if (!inReach(def, target)) approachTo(target, def, at);
      else {
        if (target === aggressor || pkFromSearch()) haltLeg();
        leapAt(target, at);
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
    if (active && !queued) leapAt(target, at);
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
      note(`Bỏ qua một nhịp vì lỗi: ${error?.message ?? error}`);
      if (lastTick - errorSince >= errorLimitMs) stop('Trạng thái chiến đấu đã thay đổi. Tự Đánh đã dừng.');
    }
    showLine();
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

  function orderHint() {
    const hint = document.querySelector('.pb-hud > .pb-hud-line:last-child');
    return hint && isVisible(hint) ? hint.textContent.trim() : '';
  }

  // A gate the server opens once the map is cleared, like the way to the next Doanh Trại floor. H5 marks
  // each of the map's gates closed or open from the server's gate list. Null until it has.
  function gateOpen() {
    const trans = Array.isArray(scene.info?.trans) ? scene.info.trans : [];
    const gate = trans.find(entry => entry?.x === map.gate.tx && entry.y === map.gate.ty);
    return typeof gate?.closed === 'boolean' ? !gate.closed : null;
  }

  function liveInRange() {
    try {
      if (!active || arriving || player.dead || game.loading || game.sceneId !== sceneId || !tiedToCharacter()
        || scene.info?.isFuben === true || [...document.querySelectorAll('.pb-hud')].some(isVisible)) return null;
      let count = 0;
      // Use target eligibility, not temporary chase or cast cooldowns.
      for (const actor of scene.list) if (actor && isMonster(actor) && valid(actor)) count++;
      return count;
    } catch {
      // The client can be mid-update. A missing sample resets rotation without stopping combat.
      return null;
    }
  }

  const status = () => ({
    active, message, casts, sentToTown, ...(promptStopped && { promptStopped }), deaths, events: events.map(event => ({ ...event })),
    ...(!anywhere && { liveInRange: liveInRange() }),
    ...(lootAside && { looting: active && looting() }),
    ...(watchesPlayers && { intercepting: !!intercept || interceptReturning }),
    ...(quarry?.id !== undefined && {
      quarryDead: !!quarryActor && (quarryActor.dead || quarryActor.hp === 0),
      quarryPresent: !!quarryActor && scene.list.includes(quarryActor),
      dead: player.dead === true, deathWaiting: death?.manual === true,
      looting: active && looting(), lootIdleMs: lastPickupAt === null ? null : Math.max(0, now() - lastPickupAt),
    }),
    // Zero-based index; equals the length when the sequence is complete.
    ...(order && { orderIndex, orderDone: orderDone(), hint: map.sceneId === 20175 ? orderHint() : '' }),
    stats: {
      ms: (stats.endedAt ?? now()) - stats.startedAt, copper: stats.copper, exp: stats.exp,
    },
    // looting: wanted drops are still in sight, and bossDown: a boss at 0 HP can still be hit. Either
    // way, the runner lets a finished phase go on. rewardedMs: how long ago the reward notice came, or null.
    ...(map && {
      progress: {
        ...kills, emptySweeps, idleMs: Math.max(0, now() - lastSeenAt),
        looting: active && looting(),
        ...(map.watchEmpty && { emptyMs: watchEmpty(now()) }),
        rewardedMs: rewardedAt === null ? null : now() - rewardedAt,
        bossDown: active && scene.list.some(actor => actor?.hp === 0 && valid(actor)), hud: readHud(),
        ...(map.gate && { gateOpen: gateOpen() }),
      },
    }),
  });
  function bagUseState() {
    if (guard()) return null;
    return { prompted: bagUsePrompt() || bagUsePromptButtons(), ready: active && !player.dead && game.canAct === true && !pausedUntil && !autoJump() };
  }
  let notedEmptyPills = false;
  window[key] = {
    runId, stop, status,
    ...(repairStone === true && !map && {
      stoneState: bagUseState,
      stonePending(value) { stoneUsePending = value; },
    }),
    ...(expPill === true && !map && {
      expState: bagUseState,
      expOff() { pillsOn = false; },
      expEmpty() {
        if (!active || notedEmptyPills) return;
        notedEmptyPills = true;
        note('Đã hết Kinh Nghiệm Đơn x2 trong túi.');
      },
    }),
    renew() {
      if (!active) return;
      const at = now();
      if (at >= expires) return stop('Bảng điều khiển đã ngắt. Tự Đánh đã dừng.');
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
    bus.on('combat:swing', onSwing);
    bus.on('combat:hit', onAttacked);
    bus.on('self:attr', onAttr);
    bus.on('notice', onNotice);
  }
  window.addEventListener('pagehide', pageHidden);
  note(arriving ? `Đang về chỗ luyện ${anchorX}, ${anchorY}. Đánh trên đường đi.` : `Bắt đầu tại ${anchorX}, ${anchorY}.`, true);
  timer = setInterval(runTick, 80);
  if (mouseMove) {
    window.addEventListener('mousedown', rightClick, true);
    startAssist();
  }
  if (statusLine) {
    statusLine.style.cssText = 'position:fixed;left:50%;bottom:140px;transform:translateX(-50%);z-index:5;pointer-events:none;'
      + 'max-width:80%;padding:4px 12px;border-radius:4px;background:#000000a6;color:#ffd34d;font:13px/1.4 sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    showLine();
    document.body.append(statusLine);
  }
  // The panel can remember the training spot to walk back to.
  const info = scene.info;
  const spot = info?.id === sceneId && Number.isSafeInteger(anchorX) && Number.isSafeInteger(anchorY)
    ? { sceneId, sceneName: typeof info.name === 'string' ? info.name : '', tx: anchorX, ty: anchorY }
    : null;
  return { ...status(), spot };
}
