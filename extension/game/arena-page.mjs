// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Liên Đấu 3vs3 through the client's own team window (game.teamPanel), its team invite, its arena windows (opened with
// the client's own arena:open and arena:bag-open events), and the bag's own sort. `read` reports the character and
// where it stands in the arena; inside a match, also the flags, Thần Phù, items on the ground, enemy players (anyone not in `names` or the
// game's party list), and bosses in sight. A match can be played on another server, where the client logs in again and the
// character gets another ID, so `read` answers for whoever is in the game, with its `characterId`; every step still runs
// only for the character it was started for. `start` runs one step, advancing only on polls:
// - roster: open the team window on Nhóm, wait for the server's fresh team (team:state), and read who is in it.
// - create: press Tạo nhóm, confirmed by a team led by this character.
// - invite: press Thêm, type `name` in the game's own "Nhập tên người chơi muốn mời" box, and press Mời, once.
// - kick: select `name` in the team and press Xin rời nhóm (the game's label for removing a member) once, confirmed by
//   the name leaving the team. The game asks nothing.
// - join: wait for `leader`'s invite, open it, and press Đồng ý once on exactly the game's "Mời tổ đội" prompt: lines
//   "Tên: <leader>", "Cấp: <n>", "mời bạn vào nhóm", "Đồng ý chứ?", and only Đồng ý and Từ chối. Confirmed by being in a
//   team. A character the game lets join on its own (its own setting) needs no press.
// - register: open Liên Đấu 3vs3, wait for the server's answer to the window (up to 3 s), set its two Bắt cặp boxes to `matchPower`
//   and `matchLevel`, each clicked at most once, and press Bắt đầu, confirmed by the queue icon or the match. If neither
//   comes in 10 s, with no refusal or prompt from the game, press it once more. The end says the game's last refusal.
// - agree: wait for the game's registration prompt from `leader` naming exactly `names`, with only Đồng ý and Từ chối,
//   and press Đồng ý once, confirmed by the prompt closing into the queue or the match.
// - bag: open the Túi Liên Đấu, with `claim` and rewards waiting press Nhận lợi ích once, confirmed by the waiting
//   amounts or the limit changing (unconfirmed, it says so and goes on), read today's danh vọng limit, with `loot` take every item but the potions, which the
//   player brings into matches, into the bag through the game's Chọn nhanh, each confirmed by the server's next list
//   of the Túi Liên Đấu, with `sort` sort the bag, and close it.
// Inside a match only, each through the client's own click or button:
// - capture: click flag `id` (not ours) once, the way the player does (game.onNpcClick), so the client walks up and
//   casts. Vân Đài is islands with no way between them on foot, so a flag no walk reaches is first jumped to with the
//   client's own Khinh công, up to 60 s. Done on the game's "Chiếm cờ thành công" or the flag turning our color; failed
//   on any other refusal notice, the cast bar ending without success, death, or 30 s after the click.
// - charm: click Thần Phù `id` once the same way, jumping to it first if needed. Done when it leaves the scene, picked
//   by anyone; failed on death or 25 s after the click.
// - walk: start the client's route to tile `tx`, `ty` once. Done within 3 tiles or when the route ends; failed if the
//   route can't start or after 30 s. Stopping halts the walk.
// - exit: press the result window's only button, exactly "Thoát thi đấu", once, confirmed by leaving the arena or the
//   window closing. Any other window or label is skipped without a press.
// Any other dialog stops a step. Nothing else is retried: a press whose result isn't confirmed ends the step as uncertain.
export function arenaPage(command, origin, characterId, runId, settings = {}) {
  const report = (message, extra = {}) => ({ active: false, message, ...extra });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const key = Symbol.for('auto-mct.arena-step');
  if (command === 'stop' || command === 'status') {
    const run = window[key];
    if (run?.id !== runId) return report('Không còn thao tác Liên Đấu 3vs3.');
    return command === 'stop' ? run.stop() : run.poll();
  }
  if (!['read', 'start'].includes(command)) return report('Lệnh không hợp lệ.');
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const panel = game?.teamPanel;
  const online = () => window.vlcm === client && Number.isSafeInteger(game?.self?.id) && game.self.id > 0 && client?.socket?.open === true;
  const tied = () => online() && game.self.id === characterId;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => (root ? [...root.querySelectorAll(selector)].filter(visible) : []);
  const plain = name => String(name ?? '').trim().replace(/^\[\d+\]\s*/, '').trim();
  if (!client || !scene || !(command === 'read' ? online() : tied()) || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof panel?.open !== 'function' || typeof panel.close !== 'function' || typeof panel.isOpen !== 'function'
    || typeof game.pk?.hasTeam !== 'function') {
    return report('Chưa đọc được Liên Đấu 3vs3. Hãy vào game rồi thử lại.');
  }

  const ARENA = [20215, 20222];
  const player = () => scene.main;
  const self = () => plain(player()?.name);
  const inArena = () => ARENA.includes(scene.info?.id);
  const confirmWin = () => shown(document, '.ar-win.ar-confirm')[0] ?? null;
  // Inside a match: the flags and Thần Phù (scene actors the server adds as NPCs, kind 2 with frameMonster, keyed by
  // their server id, below the 0xc0000000 of real NPCs), whose owner shows only by the name's color; our side by our own
  // name's color, which the client paints in the team's; enemy players (anyone but `names`); and bosses (mobType 3).
  const SIDES = { '#ffff00': 'yellow', '#1e90ff': 'blue' };
  const OWNERS = { ...SIDES, '#ff0000': 'none' };
  const CHARM = '#ffffff';
  function match() {
    const here = player();
    const side = SIDES[here.nameStyle?.color] ?? null;
    const spared = new Set((Array.isArray(settings?.names) ? settings.names : []).map(plain));
    // The game's own party list (H5 pins party IDs), so a teammate isn't an enemy even before its account runs this.
    const pinned = scene.pins?.get?.('team');
    const party = new Set(Array.isArray(pinned) ? pinned : []);
    const actors = typeof scene.chars?.values === 'function' ? [...scene.chars.values()] : [];
    const placed = actor => !!actor && Number.isSafeInteger(actor.id) && Number.isFinite(actor.tx) && Number.isFinite(actor.ty);
    const where = actor => ({ id: actor.id, name: plain(actor.name), tx: actor.tx, ty: actor.ty });
    const object = actor => actor.kind === 2 && actor.frameMonster === true && actor.id < 0xc0000000;
    const flags = [];
    const charms = [];
    const enemies = [];
    const bosses = [];
    for (const actor of actors) {
      if (!placed(actor) || actor === here) continue;
      const color = actor.nameStyle?.color;
      if (object(actor) && OWNERS[color]) {
        const owner = OWNERS[color];
        flags.push({ ...where(actor), owner, ours: owner === side });
      } else if (object(actor) && color === CHARM) {
        charms.push(where(actor));
      } else if (actor.kind === 1 && !actor.dead && !spared.has(plain(actor.name))
        && !party.has(actor.id)) {
        enemies.push(where(actor));
      } else if (actor.kind === 3 && actor.mobType === 3 && !actor.dead && actor.hp !== 0) {
        bosses.push(where(actor));
      }
    }
    // Items on the ground the server doesn't still hold for someone else.
    const ground = game.items?.ground;
    const drops = typeof ground?.items?.values !== 'function' ? [] : [...ground.items.values()]
      .filter(drop => Number.isFinite(drop?.tx) && Number.isFinite(drop.ty) && !(ground.waitLeft?.(drop.id) > 0))
      .map(({ id: dropId, tx: x, ty: y }) => ({ id: dropId, tx: x, ty: y }));
    return {
      flagMap: scene.info?.id === 20215, side, at: { tx: here.tx, ty: here.ty }, flags, charms, enemies, bosses, drops,
      casting: shown(document, '.ar-cast').length > 0,
    };
  }
  function facts() {
    const here = player();
    const arena = inArena();
    return {
      characterId: game.self.id, name: self(), server: typeof client.socket?.url === 'string' ? client.socket.url : location.origin,
      level: game.attr?.level ?? 0, sceneId: scene.info?.id ?? null, sceneName: scene.info?.name ?? '',
      loading: game.loading === true, dead: here?.dead === true, arena, queued: shown(document, '.ar-jing').length > 0,
      confirm: !!confirmWin(), result: shown(document, '.ar-win.ar-result').length > 0, inTeam: game.pk.hasTeam() === true,
      ...(arena ? { match: match() } : {}),
    };
  }
  if (command === 'read') {
    if (game.loading || !player()) return report('Bản đồ đang tải…', { retry: true });
    return report('', { facts: facts() });
  }
  if (window[key]) return report('Một thao tác Liên Đấu 3vs3 đang chạy.');

  const { op, name, leader, names, claim, loot, sort, matchPower, matchLevel, id, tx, ty, waitMs = 0, runsHidden } = settings ?? {};
  const named = value => typeof value === 'string' && plain(value) === value && value.length > 0;
  const tile = value => Number.isSafeInteger(value) && value >= 0;
  const MATCH_OPS = ['capture', 'charm', 'walk', 'exit'];
  if (!['roster', 'create', 'invite', 'kick', 'join', 'register', 'agree', 'bag', ...MATCH_OPS].includes(op)
    || (['invite', 'kick'].includes(op) && !named(name)) || (['join', 'agree'].includes(op) && !named(leader))
    || (op === 'agree' && !(Array.isArray(names) && names.length === 3 && names.every(named)))
    || (['capture', 'charm'].includes(op) && !(Number.isSafeInteger(id) && id > 0))
    || (op === 'walk' && !(tile(tx) && tile(ty)))
    || !(Number.isSafeInteger(waitMs) && waitMs >= 0)) {
    return report('Yêu cầu Liên Đấu 3vs3 không hợp lệ.');
  }
  const here = player();
  if (!here || game.loading) return report('Hãy chờ bản đồ tải xong.', { retry: true });
  if (runsHidden !== true && document.visibilityState !== 'visible') return report('Hãy để tab game hiện trên màn hình.');
  if (window[Symbol.for('auto-mct.combat-run')]?.status?.().active || window[Symbol.for('auto-mct.travel-run')]?.status?.().active) {
    return report('Hãy chờ thao tác đang dở xong.', { retry: true });
  }
  // A dialog of the game's own, outside the team window, its invite box, and the arena's windows.
  const boxes = () => shown(document, '.vl-alert, .pt-alert, .lt-tip, .lt-submit, .it-prompt, .pb-alert, [aria-modal="true"]');
  // The team's own box is expected only while invite or join opens it, and after that only that same box.
  const ownBox = box => box.classList.contains('tm-alert')
    && (box === inviteBox || (inviteBox === null && ['invite', 'join'].includes(op) && phase === 'box'));
  const prompted = () => boxes().some(box => !ownBox(box));
  let inviteBox = null;
  let phase = 'start';
  if (prompted()) return report('Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
  if (['roster', 'create', 'invite', 'kick', 'join', 'register'].includes(op) && inArena()) return report('Đang trong trận Liên Đấu 3vs3.');
  if (MATCH_OPS.includes(op) && !inArena()) return report('Không ở trong trận Liên Đấu 3vs3.');

  let deadline;
  let message;
  let lease;
  const after = ms => { deadline = Date.now() + ms; };
  const late = () => Date.now() >= deadline;
  const pending = () => ({ active: true, message });
  // The server's word on the team, which the team window shows once it comes.
  let teamNews = 0;
  const onTeam = () => { teamNews++; };
  let opened = false;
  let unwatchBag = () => {};
  // The game's word on a capture: its success line, or any refusal (type 1) while the step runs.
  let captured = false;
  let refusal = null;
  // The server's last refusal after Bắt đầu, such as why the team can't register.
  let denied = '';
  const onNotice = event => {
    const said = String(event?.text ?? '').normalize('NFC').trim();
    if (op === 'register') {
      if (phase === 'sent' && event?.type === 1 && event.srv && said) denied = said.replace(/<[^>]*>/g, '').slice(0, 200);
      return;
    }
    if (said === 'Chiếm cờ thành công') captured = true;
    else if (event?.type === 1 && refusal === null) refusal = said;
  };
  const end = (reason, extra = {}) => {
    bus.off('team:state', onTeam);
    bus.off('notice', onNotice);
    unwatchBag();
    clearTimeout(lease);
    if (opened && panel.isOpen()) panel.close();
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  // A walk that is stopped, lapses, or times out halts where it is.
  const halt = () => {
    if (op !== 'walk' || phase !== 'going' || !(player()?.moving || game.route)) return;
    try { game.haltHere(); }
    catch { /* The step ends either way. */ }
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => { halt(); end('Đã dừng.'); }, 2000);
  };

  // The team window's Nhóm page: who is in the team, who leads it, and its buttons.
  const teamWin = () => shown(document, '.tm-team-win')[0] ?? null;
  const myPage = () => shown(teamWin(), '.tm-page-my')[0] ?? null;
  const button = (root, label) => shown(root, '.tm-my-buttons button').find(node => text(node) === label) ?? null;
  function roster() {
    const page = myPage();
    if (!page) return null;
    const cells = shown(page, '.tm-cell').map(cell => ({
      cell, name: plain(text(cell.querySelector('.tm-cell-name'))), leader: !!cell.querySelector('.tm-cell-leader'),
    }));
    const inTeam = !button(page, 'Tạo nhóm');
    if (!inTeam) return cells.length ? null : { inTeam, leader: null, members: [], cells };
    const leaders = cells.filter(cell => cell.leader);
    if (!cells.some(cell => cell.name === self()) || leaders.length !== 1) return null;
    return { inTeam, leader: leaders[0].name, members: cells.map(cell => cell.name), cells };
  }
  const plainRoster = team => ({ inTeam: team.inTeam, leader: team.leader, members: team.members });
  function openTeam() {
    if (!panel.isOpen()) opened = true;
    panel.open('my');
  }

  // Roster: the window open on Nhóm, then the team as the server's fresh word shows it. Opening the window asks the
  // server for it; a reply that never comes leaves the window's last word, read after NEWS_MS.
  const NEWS_MS = 1500;
  const began = Date.now();
  function readTeam() {
    if (phase === 'start') {
      if (!myPage()) return late() ? end('Không mở được bảng tổ đội.') : pending();
      if (teamNews === 0 && Date.now() - began < NEWS_MS) return pending();
      phase = 'settle';
      after(300);
      return pending();
    }
    if (!late()) return pending();
    const team = roster();
    return team ? end('', { done: true, roster: plainRoster(team) }) : end('Không đọc được bảng tổ đội.');
  }

  // Create: Tạo nhóm, once.
  function create() {
    if (phase === 'start') {
      const page = myPage();
      if (!page) return late() ? end('Không mở được bảng tổ đội.') : pending();
      const team = roster();
      if (team?.inTeam) return end('Đã có nhóm.', { done: true });
      const pressed = button(page, 'Tạo nhóm');
      if (!pressed || pressed.disabled) return end('Không thấy nút Tạo nhóm.');
      phase = 'sent';
      after(8000);
      message = 'Đã bấm Tạo nhóm. Đang chờ game xác nhận…';
      pressed.click();
      return pending();
    }
    const team = roster();
    if (team?.inTeam && team.leader === self()) return end('Đã tạo nhóm.', { done: true });
    return late() ? end('Đã bấm Tạo nhóm nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true }) : pending();
  }

  // Invite: Thêm, the name in the game's own box, then Mời, once.
  function invite() {
    if (phase === 'start') {
      const page = myPage();
      if (!page) return late() ? end('Không mở được bảng tổ đội.') : pending();
      const team = roster();
      if (!team?.inTeam || team.leader !== self()) return end('Chỉ đội trưởng mời được.');
      if (team.members.includes(name)) return end(`${name} đã ở trong nhóm.`, { done: true });
      const add = button(page, 'Thêm');
      if (!add || add.disabled) return end('Không thấy nút Thêm.');
      phase = 'box';
      after(3000);
      add.click();
      return pending();
    }
    if (phase === 'box') {
      const found = boxes().filter(box => box.classList.contains('tm-alert'));
      if (found.length !== 1) return late() ? end('Không mở được hộp mời vào nhóm.') : pending();
      const box = found[0];
      const lines = shown(box, '.vl-alert-line').map(text);
      const field = shown(box, 'input.tm-input');
      const buttons = shown(box, 'button');
      const send = buttons.find(node => text(node) === 'Mời');
      if (lines.join('|') !== 'Nhập tên người chơi muốn mời' || field.length !== 1 || buttons.length !== 2 || !send
        || !buttons.some(node => text(node) === 'Hủy')) {
        return end('Hộp mời vào nhóm khác thường. Auto MCT không bấm.');
      }
      inviteBox = box;
      field[0].value = name;
      phase = 'sent';
      after(3000);
      message = `Đã mời ${name} vào nhóm.`;
      send.click();
      return pending();
    }
    if (!visible(inviteBox)) return end(message, { done: true });
    return late() ? end(`Đã bấm Mời ${name} nhưng hộp mời chưa đóng. Hãy kiểm tra trong game.`, { uncertain: true }) : pending();
  }

  // Kick: select the member, then Xin rời nhóm, once.
  function kick() {
    const team = myPage() ? roster() : null;
    if (phase === 'start') {
      if (!team) return late() ? end('Không mở được bảng tổ đội.') : pending();
      if (!team.inTeam || team.leader !== self()) return end('Chỉ đội trưởng mời người khác ra được.');
      const target = team.cells.filter(cell => cell.name === name);
      if (!team.members.includes(name)) return end(`${name} không còn trong nhóm.`, { done: true });
      if (target.length !== 1 || name === self()) return end(`Không chọn được ${name} trong nhóm.`);
      phase = 'select';
      after(3000);
      target[0].cell.click();
      return pending();
    }
    if (phase === 'select') {
      const selected = (team?.cells ?? []).filter(cell => cell.cell.classList.contains('is-selected'));
      if (selected.length !== 1 || selected[0].name !== name) return late() ? end(`Không chọn được ${name} trong nhóm.`) : pending();
      const remove = button(myPage(), 'Xin rời nhóm');
      if (!remove || remove.disabled) return end('Không thấy nút Xin rời nhóm.');
      phase = 'sent';
      after(8000);
      message = `Đã mời ${name} ra khỏi nhóm. Đang chờ game xác nhận…`;
      remove.click();
      return pending();
    }
    if (team && !team.members.includes(name)) return end(`Đã mời ${name} ra khỏi nhóm.`, { done: true });
    return late() ? end(`Đã mời ${name} ra khỏi nhóm nhưng chưa xác nhận được. Hãy kiểm tra trong game.`, { uncertain: true }) : pending();
  }

  // Join: the leader's invite, opened from its HUD tip, then Đồng ý once on exactly its prompt.
  const inviteTitle = `${leader}: mời bạn vào nhóm`;
  function join() {
    if (phase === 'start') {
      if (game.pk.hasTeam()) return end('Đã ở trong nhóm.', { done: true });
      const tips = shown(document, '.tm-tip').filter(tip => plain(tip.dataset?.vlTitle) === inviteTitle);
      if (!tips.length) return late() ? end(`Chưa thấy lời mời vào nhóm của ${leader}.`, { skip: true }) : pending();
      phase = 'box';
      after(3000);
      tips.at(-1).click();
      return pending();
    }
    if (phase === 'box') {
      const found = boxes().filter(box => box.classList.contains('tm-alert'));
      if (found.length !== 1) return late() ? end('Không mở được lời mời vào nhóm.') : pending();
      const box = found[0];
      const lines = shown(box, '.vl-alert-line').map(text);
      const buttons = shown(box, 'button');
      const ok = buttons.find(node => text(node) === 'Đồng ý');
      const exact = lines.length === 4 && plain(lines[0].replace(/^Tên: /, '')) === leader && lines[0].startsWith('Tên: ')
        && /^Cấp: \d+$/.test(lines[1]) && lines[2] === 'mời bạn vào nhóm' && lines[3] === 'Đồng ý chứ?'
        && buttons.length === 2 && !!ok && !ok.disabled && buttons.some(node => text(node) === 'Từ chối');
      if (!exact) return end('Lời mời vào nhóm khác thường. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
      inviteBox = box;
      phase = 'sent';
      after(8000);
      message = `Đã đồng ý vào nhóm của ${leader}. Đang chờ game xác nhận…`;
      ok.click();
      return pending();
    }
    if (game.pk.hasTeam()) return end(`Đã vào nhóm của ${leader}.`, { done: true });
    if (prompted()) return end('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    return late() ? end('Đã đồng ý vào nhóm nhưng chưa xác nhận được. Hãy kiểm tra trong game.', { uncertain: true }) : pending();
  }

  // Register: the Chinh phục window on Liên Đấu 3vs3, the Bắt cặp boxes, then Bắt đầu. Opening the
  // window asks the server for the ranking and the leader's boxes, and Bắt đầu sends the boxes as the window has them,
  // so a press before the answer sends them unticked, in one burst with those requests. The boxes' note names the wait
  // in seconds once the answer is in; it stays from an earlier opening, hence also a minimum wait.
  const SETTLE_MS = 1000;
  const ANSWER_MS = 3000;
  const RETRY_MS = 10_000;
  let settledAt = null;
  let presses = 0;
  const ticked = new Set();
  // Clicks one Bắt cặp box that isn't as chosen, unless the client hides or locks it, and says whether it did.
  function setBoxes(win) {
    for (const [label, on] of [['Bắt cặp theo lực chiến', matchPower], ['Bắt cặp theo cấp', matchLevel]]) {
      const box = shown(win, '.ar-bc-tk:not(.ar-bc-off):not(.is-lock)').find(node => text(node) === label);
      if (typeof on !== 'boolean' || !box || ticked.has(label) || box.classList.contains('is-on') === on) continue;
      ticked.add(label);
      box.click();
      return true;
    }
    return false;
  }
  const startButton = win => shown(win, '.ar-btn.ar-cq-foot').filter(node => text(node) === 'Bắt đầu');
  const pressable = node => !node.disabled && !node.classList.contains('is-off');
  function press(node) {
    presses++;
    phase = 'sent';
    after(presses === 1 ? RETRY_MS : 20_000);
    message = `Đã bấm Bắt đầu${presses > 1 ? ' lần 2' : ''}. Đang chờ game xếp hàng…`;
    node.click();
    return pending();
  }
  const conquer = () => shown(document, '.ar-win.ar-conquer')[0] ?? null;
  const queued = () => shown(document, '.ar-jing').length > 0 || inArena();
  function register() {
    if (phase === 'start') {
      const win = conquer();
      const tab = shown(win, '.ar-tab.is-active').map(text);
      const start = startButton(win);
      if (!win || tab.join('|') !== 'Liên Đấu 3vs3' || start.length !== 1) {
        return late() ? end('Không mở được Liên Đấu 3vs3 hoặc không thấy nút Bắt đầu.') : pending();
      }
      if (!pressable(start[0])) return end('Nút Bắt đầu đang tắt.');
      settledAt ??= Date.now();
      const waited = Date.now() - settledAt;
      const answered = shown(win, '.ar-bc-note').some(node => /\d+ giây/.test(text(node)));
      if (waited < (answered ? SETTLE_MS : ANSWER_MS)) return pending();
      // A box changed is sent to the server too, so the wait starts over after it.
      if (setBoxes(win)) {
        settledAt = Date.now();
        return pending();
      }
      return press(start[0]);
    }
    if (queued()) {
      const close = shown(conquer(), '.ar-close');
      if (close.length === 1) close[0].click();
      return end('Đã báo danh Liên Đấu 3vs3.', { done: true });
    }
    if (prompted()) return end('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    // Registering costs nothing. Once more, only if the game gave no sign at all: no refusal, no prompt, and the window
    // still open with its button on.
    if (late() && presses === 1) {
      const start = startButton(conquer());
      if (!denied && !confirmWin() && start.length === 1 && pressable(start[0])) return press(start[0]);
      presses++;
      after(RETRY_MS);
    }
    return late() ? end(`Đã bấm Bắt đầu nhưng game chưa xếp hàng. ${denied ? `Game báo: ${denied}` : 'Hãy kiểm tra trong game.'}`, { uncertain: true })
      : pending();
  }

  // Agree: the registration prompt from the leader for exactly the three, then Đồng ý, once.
  function agree() {
    if (phase === 'start') {
      if (queued()) return end('Đã ở hàng chờ Liên Đấu 3vs3.', { done: true });
      const win = confirmWin();
      if (!win) return late() ? end(`Chưa thấy lời báo danh của ${leader}.`) : pending();
      const from = plain(text(shown(win, '.ar-label.ar-green')[0]));
      const rows = shown(win, '.ar-cf-row .ar-cf-c1').map(node => plain(text(node)));
      const buttons = shown(win, '.ar-btn');
      const ok = buttons.find(node => text(node) === 'Đồng ý');
      const exact = from === leader && rows.length === 3 && names.every(each => rows.includes(each))
        && buttons.length === 2 && !!ok && !ok.disabled && buttons.some(node => text(node) === 'Từ chối');
      if (!exact) return end('Lời báo danh Liên Đấu 3vs3 khác thường. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
      phase = 'sent';
      after(20_000);
      message = 'Đã đồng ý báo danh. Đang chờ game xếp hàng…';
      ok.click();
      return pending();
    }
    if (!confirmWin() && queued()) return end('Đã đồng ý báo danh Liên Đấu 3vs3.', { done: true });
    if (prompted()) return end('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    return late() ? end('Đã đồng ý báo danh nhưng game chưa xếp hàng. Hãy kiểm tra trong game.', { uncertain: true }) : pending();
  }

  // Bag: the Túi Liên Đấu's limit line and items.
  const bagWin = () => shown(document, '.ar-win.ar-bag')[0] ?? null;
  const store = game.items?.store;
  // The Túi Liên Đấu's slots are numbered from here in the server's list, in the order the window shows them.
  const BAG_SLOT0 = 400;
  // What it holds, from the server's latest list, or null before one comes. The window shows only pictures, and none
  // for an item whose data isn't loaded yet, but its client code hands each list to the item store's setCross.
  let held = null;
  function watchBag() {
    if (typeof store?.setCross !== 'function') return;
    const own = Object.hasOwn(store, 'setCross');
    const original = store.setCross;
    const watched = function setCross(list) {
      held = (Array.isArray(list) ? list : []).map(({ slot: at, id: item }) => ({ slot: at, id: item }));
      return original.call(this, list);
    };
    store.setCross = watched;
    unwatchBag = () => {
      if (store.setCross !== watched) return;
      if (own) store.setCross = original;
      else delete store.setCross;
    };
  }
  // The same items as Tự Đánh's loot category Thuốc (lootCategory in combat-page.mjs).
  const isPotion = def => def.kind === 29 || [16, 17, 18, 52].includes(def.drugType);
  const defOf = item => {
    const def = store.def?.(item.id);
    return Number.isSafeInteger(def?.kind) ? def : null;
  };
  const toTake = () => held.filter(item => defOf(item) && !isPotion(defOf(item)));
  const batchOn = () => !!document.querySelector('.ar-mode-kuafu');
  let limit = null;
  let taken = 0;
  let note = '';
  let slot = null;
  let sorted = false;
  // Whether the server's list came since this step opened the window: the limit lines change with it.
  const fresh = () => held !== null;
  function readLimit(win) {
    for (const line of shown(win, '.ar-bag-limit div').map(text)) {
      const open = /^Hôm nay còn nhận được ([\d.]+) \/ ([\d.]+) danh vọng$/.exec(line);
      const full = /^Đã đạt giới hạn danh vọng hôm nay \(0 \/ ([\d.]+)\)$/.exec(line);
      const count = value => Number(value.replace(/\./g, ''));
      if (open) return { left: count(open[1]), max: count(open[2]) };
      if (full) return { left: 0, max: count(full[1]) };
    }
    return null;
  }
  // The rewards waiting to be claimed, one line each (EXP, danh vọng, đồng, chân khí), after the first column's
  // line for the arena. Each server list writes them again.
  function waiting(win) {
    const [first, ...rest] = [...win.querySelectorAll('.ar-bag-col')].map(column => [...column.children].map(text));
    return [...(first ?? []).slice(1), ...rest.flat()].filter(line => /[1-9]/.test(line));
  }
  const tally = win => JSON.stringify([waiting(win), shown(win, '.ar-bag-limit div').map(text)]);
  const CLAIM_REFRESH_MS = 3000;
  let claimed = null;
  // Presses Nhận lợi ích once if anything waits, and returns whether it did.
  function pressClaim(win) {
    const buttons = shown(win, '.ar-btn').filter(node => text(node) === 'Nhận lợi ích');
    if (!waiting(win).length) return false;
    if (buttons.length !== 1 || buttons[0].disabled) {
      note = 'Không thấy nút Nhận lợi ích.';
      return false;
    }
    claimed = { before: tally(win), at: Date.now(), asked: false, done: false };
    phase = 'claim';
    after(8000);
    message = 'Đã bấm Nhận lợi ích. Đang chờ game xác nhận…';
    buttons[0].click();
    return true;
  }
  function finishBag() {
    const win = bagWin();
    const close = shown(win, '.ar-close');
    if (close.length === 1) close[0].click();
    if (sort && !sorted) {
      sorted = true;
      try { game.items.store.sort(); }
      catch { note = `${note} Không sắp xếp được hành lý.`.trim(); }
    }
    const said = [limit ? `Danh vọng hôm nay còn ${limit.left}/${limit.max}.` : 'Chưa đọc được giới hạn danh vọng hôm nay.'];
    if (claimed?.done) said.push('Đã nhận lợi ích.');
    if (taken) said.push(`Đã lấy ${taken} ô vật phẩm.`);
    const potions = loot && held ? held.filter(item => defOf(item) && isPotion(defOf(item))).length : 0;
    if (potions) said.push(`Giữ lại ${potions} ô thuốc.`);
    if (note) said.push(note);
    return end(said.join(' '), { done: true, bag: limit ? { ...limit } : null, taken, kept: held?.length ?? null });
  }
  function bag() {
    const win = bagWin();
    if (!win) return late() ? end('Không mở được Túi Liên Đấu.') : pending();
    if (phase === 'claim') {
      claimed.done = tally(win) !== claimed.before;
      if (!claimed.done && !late()) {
        // The window's own opening asks the server for the list again, in case the claim's answer doesn't bring it.
        if (!claimed.asked && Date.now() - claimed.at >= CLAIM_REFRESH_MS) {
          claimed.asked = true;
          bus.emit('arena:bag-open');
        }
        return pending();
      }
      if (!claimed.done) note = 'Đã bấm Nhận lợi ích nhưng chưa xác nhận được.';
      phase = 'start';
      after(8000);
    }
    if (phase === 'start') {
      limit = readLimit(win);
      if (!fresh() && !late()) return pending();
      if (claim && fresh() && !claimed && pressClaim(win)) return pending();
      if (!loot) return finishBag();
      if (!held) {
        note = 'Chưa đọc được vật phẩm trong Túi Liên Đấu; vẫn để trong túi.';
        return finishBag();
      }
      // Only an item whose data is loaded can be told from a potion. The rest stay.
      const unknown = held.filter(item => !defOf(item));
      if (unknown.length && !late()) {
        store.askDefs?.(unknown.map(item => item.id));
        return pending();
      }
      if (unknown.length) note = `${note} Có vật phẩm chưa nhận ra được; vẫn để trong Túi Liên Đấu.`.trim();
      if (!toTake().length) return finishBag();
      if (shown(win, '.ar-bag-cover').length) {
        note = `${note} Túi Liên Đấu đang khóa; vật phẩm vẫn để trong túi.`.trim();
        return finishBag();
      }
      const batch = shown(win, '.ar-btn').filter(node => text(node) === 'Chọn nhanh');
      if (!batchOn()) {
        if (batch.length !== 1 || batch[0].disabled) return end('Không thấy nút Chọn nhanh của Túi Liên Đấu.');
        batch[0].click();
      }
      phase = 'batch';
      after(3000);
      message = 'Đang lấy vật phẩm Túi Liên Đấu…';
      return pending();
    }
    if (phase === 'batch') {
      if (!batchOn()) return late() ? end('Không bật được Chọn nhanh.') : pending();
      phase = 'pick';
    }
    if (phase === 'wait') {
      if (held.some(item => item.slot === slot.slot && item.id === slot.id)) {
        if (!late()) return pending();
        // The bag is likely full: the rest stays in the Túi Liên Đấu.
        note = `${note} Còn vật phẩm chưa lấy được, có thể hành lý đã đầy; vẫn để trong Túi Liên Đấu.`.trim();
        return finishBag();
      }
      taken++;
      phase = 'pick';
    }
    [slot] = toTake();
    if (!slot) {
      limit = readLimit(win) ?? limit;
      return finishBag();
    }
    const view = win.querySelectorAll('.ar-bag-slot')[slot.slot - BAG_SLOT0];
    if (!visible(view)) {
      note = `${note} Không bấm được vật phẩm trong Túi Liên Đấu; vẫn để trong túi.`.trim();
      return finishBag();
    }
    phase = 'wait';
    after(5000);
    view.click();
    return pending();
  }

  // Capture and charm: one click on the object, as the player's own (the client walks up within reach and sends it).
  const sideOf = actor => SIDES[actor?.nameStyle?.color] ?? null;
  const ours = flag => sideOf(player()) !== null && sideOf(flag) === sideOf(player());
  const isObject = actor => !!actor && actor.kind === 2 && actor.frameMonster === true && actor.id < 0xc0000000;
  // Vân Đài's islands are joined only by Khinh công. A hop goes to the open tile nearest the object within HOP_TILES (the
  // client's limit is 20), after standing still a moment, as the server checks the take-off tile. On the offline copy of
  // the map, that reaches every island in at most 8 hops.
  const HOP_TILES = 18;
  const HOP_SETTLE_MS = 300;
  const HOP_RETRY_MS = 1000;
  const HOP_LIMIT = 15;
  const { jump } = game;
  const { grid } = scene;
  const canHop = ['tryJump', 'preview', 'isFlying'].every(name => typeof jump?.[name] === 'function')
    && ['solid', 'nearestWalkable'].every(name => typeof grid?.[name] === 'function') && typeof game.findRoute === 'function';
  let hops = 0;
  let stillAt = null;
  let hopAfter = 0;
  const gapTo = (actor, x = player().tx, y = player().ty) => Math.hypot(actor.tx - x, actor.ty - y);
  // Whether the client's own click can take it from here: within `reach`, or on foot.
  function clickable(actor, reach) {
    if (!canHop || gapTo(actor) <= reach) return true;
    const end = grid.nearestWalkable(actor.tx, actor.ty);
    return !!end && game.findRoute(end[0], end[1])?.length >= 4;
  }
  // One poll of the way to `actor`. Returns 'there' once a click can take over, 'going', or 'stuck'.
  function hopTo(actor, reach) {
    const here = player();
    if (here.moving || here.jumping || game.route || (canHop && jump.isFlying(here))) {
      stillAt = null;
      return 'going';
    }
    if (clickable(actor, reach)) return 'there';
    if (hops >= HOP_LIMIT || jump.state?.permit === false) return 'stuck';
    const at = Date.now();
    stillAt ??= at;
    if (at - stillAt < HOP_SETTLE_MS || at < hopAfter) return 'going';
    let landing = null;
    let closest = gapTo(actor) - 0.5;
    for (let dx = -HOP_TILES; dx <= HOP_TILES; dx++) {
      for (let dy = -HOP_TILES; dy <= HOP_TILES; dy++) {
        const x = here.tx + dx;
        const y = here.ty + dy;
        const left = gapTo(actor, x, y);
        if (left < closest && Math.hypot(dx, dy) <= HOP_TILES && !grid.solid(x, y)) {
          landing = { x, y };
          closest = left;
        }
      }
    }
    if (!landing) return 'stuck';
    // Refused for now, such as while Thể lực comes back.
    const end = jump.preview(landing.x, landing.y, {});
    if (!end?.ok || end.x !== landing.x || end.y !== landing.y || jump.tryJump(landing.x, landing.y) !== true) {
      hopAfter = at + HOP_RETRY_MS;
      return 'going';
    }
    hops++;
    stillAt = null;
    return 'going';
  }
  const click = actor => {
    try {
      game.onNpcClick(actor);
      return true;
    } catch {
      return false;
    }
  };
  // The cast bar hides on its own timer, around when the server's result comes, so its end waits briefly for that word.
  const CAST_GRACE_MS = 2000;
  let castSeen = false;
  let castEnded = null;
  function capture() {
    const flag = scene.chars.get(id);
    if (phase === 'start') {
      if (flag && ours(flag)) return end('Đã chiếm cờ.', { done: true });
      if (player().dead) return end('Nhân vật đã ngã khi đang tới cờ.', { failed: true });
      if (!flag) return end('Cờ không còn trên bản đồ.', { failed: true });
      const way = hopTo(flag, 3);
      if (way === 'stuck' || (way === 'going' && late())) return end('Không tới được cờ.', { failed: true });
      if (way === 'going') return pending();
      captured = false;
      refusal = null;
      if (!click(flag)) return end('Không bấm được cờ.', { failed: true });
      phase = 'going';
      after(30_000);
      message = 'Đang chiếm cờ…';
      return pending();
    }
    if (captured || (flag && ours(flag))) return end('Đã chiếm cờ.', { done: true });
    if (refusal !== null) return end(refusal || 'Game không cho chiếm cờ.', { failed: true });
    if (player().dead) return end('Nhân vật đã ngã khi đang chiếm cờ.', { failed: true });
    if (!flag) return end('Cờ không còn trên bản đồ.', { failed: true });
    if (shown(document, '.ar-cast').length) {
      castSeen = true;
      castEnded = null;
    } else if (castSeen) {
      castEnded ??= Date.now();
      if (Date.now() - castEnded >= CAST_GRACE_MS) return end('Chiếm cờ bị gián đoạn.', { failed: true });
    }
    return late() ? end('Chưa chiếm được cờ sau 30 giây.', { failed: true }) : pending();
  }
  function charm() {
    if (phase === 'start') {
      if (!scene.chars.has(id)) return end('Thần Phù đã được nhặt.', { done: true });
      if (player().dead) return end('Nhân vật đã ngã khi đang tới Thần Phù.', { failed: true });
      const way = hopTo(scene.chars.get(id), 5);
      if (way === 'stuck' || (way === 'going' && late())) return end('Không tới được Thần Phù.', { failed: true });
      if (way === 'going') return pending();
      if (!click(scene.chars.get(id))) return end('Không bấm được Thần Phù.', { failed: true });
      phase = 'going';
      after(25_000);
      message = 'Đang nhặt Thần Phù…';
      return pending();
    }
    if (!scene.chars.has(id)) return end('Thần Phù đã được nhặt.', { done: true });
    if (player().dead) return end('Nhân vật đã ngã khi đang nhặt Thần Phù.', { failed: true });
    return late() ? end('Chưa nhặt được Thần Phù sau 25 giây.', { failed: true }) : pending();
  }

  // Walk: the client's own route to the tile, started once.
  const near = () => Math.max(Math.abs(player().tx - tx), Math.abs(player().ty - ty)) <= 3;
  function walk() {
    if (phase === 'start') {
      if (near()) return end('Đã tới chỗ boss.', { done: true });
      let route = null;
      try {
        route = game.findRoute(tx, ty);
        const tiles = Object.prototype.toString.call(route) === '[object Int16Array]' && route.length >= 2 && route.length % 2 === 0;
        if (tiles) game.startRoute(route);
      } catch { /* Reported below. */ }
      if (!route || game.route !== route) return end('Không tìm được đường tới chỗ boss.', { failed: true });
      phase = 'going';
      after(30_000);
      message = 'Đang tới chỗ boss…';
      return pending();
    }
    if (near()) return end('Đã tới chỗ boss.', { done: true });
    if (!player().moving && !game.route) return end('Đã đi hết đường tới chỗ boss.', { done: true });
    if (!late()) return pending();
    halt();
    return end('Chưa tới chỗ boss sau 30 giây.', { failed: true });
  }

  // Exit: the result window's only button, exactly Thoát thi đấu, once.
  const results = () => shown(document, '.ar-win.ar-result');
  function exit() {
    if (phase === 'start') {
      const wins = results();
      const exits = wins.length === 1 ? shown(wins[0], '.ar-btn.ar-rs-exit') : [];
      if (exits.length !== 1 || text(exits[0]) !== 'Thoát thi đấu' || exits[0].disabled) {
        return end('Không thấy đúng nút Thoát thi đấu. Auto MCT không bấm; đang chờ game đưa về.', { done: false, skip: true });
      }
      phase = 'sent';
      after(20_000);
      message = 'Đã bấm Thoát thi đấu. Đang chờ game đưa về…';
      exits[0].click();
      return pending();
    }
    if (!inArena() || !results().length) return end('Đã thoát thi đấu.', { done: true });
    return late() ? end('Đã bấm Thoát thi đấu nhưng chưa thấy rời trận. Hãy kiểm tra trong game.', { uncertain: true }) : pending();
  }

  function poll() {
    renew();
    if (!tied()) {
      // A match on another server changes the connection as it starts and as it ends, which can come before a press shows
      // its result. The run then waits to see the match, or home, within its own time limit.
      if (phase === 'sent' && op === 'exit') return end('Đã thoát thi đấu.', { done: true });
      if (phase === 'sent' && ['register', 'agree'].includes(op)) return end('Đã báo danh. Đang chờ vào trận…', { done: true });
      return end('Kết nối hoặc nhân vật đã thay đổi.');
    }
    if (prompted()) return end('Game hiện hộp thoại khác. Đã dừng.', { uncertain: ['sent', 'claim'].includes(phase) });
    if (op === 'roster') return readTeam();
    if (op === 'create') return create();
    if (op === 'invite') return invite();
    if (op === 'kick') return kick();
    if (op === 'join') return join();
    if (op === 'register') return register();
    if (op === 'agree') return agree();
    if (op === 'capture') return capture();
    if (op === 'charm') return charm();
    if (op === 'walk') return walk();
    if (op === 'exit') return exit();
    return bag();
  }

  if (['roster', 'create', 'invite', 'kick'].includes(op)) {
    after(5000);
    message = 'Đang mở bảng tổ đội…';
  } else if (op === 'join' || op === 'agree') {
    after(waitMs);
    message = op === 'join' ? `Đang chờ lời mời vào nhóm của ${leader}…` : `Đang chờ ${leader} báo danh…`;
  } else if (op === 'register') {
    after(8000);
    message = 'Đang mở Liên Đấu 3vs3…';
  } else if (op === 'capture' || op === 'charm') {
    const target = scene.chars?.get?.(id);
    if (typeof game.onNpcClick !== 'function') return report('Phiên bản game này không cho bấm vật trong trận.');
    if (op === 'capture' && !(isObject(target) && OWNERS[target.nameStyle?.color])) return report('Không thấy cờ này trên bản đồ.');
    if (op === 'capture' && ours(target)) return report('Cờ này đã là của đội mình.');
    if (op === 'charm' && !(isObject(target) && target.nameStyle?.color === CHARM)) return report('Không thấy Thần Phù này trên bản đồ.');
    message = op === 'capture' ? 'Đang tới cờ…' : 'Đang tới Thần Phù…';
    after(60_000);
  } else if (op === 'walk') {
    if (typeof game.findRoute !== 'function' || typeof game.startRoute !== 'function' || typeof game.haltHere !== 'function') {
      return report('Phiên bản game này không cho tự đi.');
    }
    message = 'Đang tới chỗ boss…';
  } else if (op === 'exit') {
    message = 'Đang tìm nút Thoát thi đấu…';
  } else {
    if (inArena()) return report('Túi Liên Đấu chỉ lấy được sau trận.');
    if (sort && typeof game.items?.store?.sort !== 'function') return report('Phiên bản game này không cho sắp xếp hành lý.');
    after(8000);
    message = 'Đang mở Túi Liên Đấu…';
  }
  window[key] = {
    id: runId, poll,
    stop: () => {
      halt();
      return end(['sent', 'claim'].includes(phase) ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng.');
    },
  };
  renew();
  bus.on('team:state', onTeam);
  if (['capture', 'register'].includes(op)) bus.on('notice', onNotice);
  try {
    if (['roster', 'create', 'invite', 'kick'].includes(op)) openTeam();
    if (op === 'register') bus.emit('arena:open');
    if (op === 'bag') {
      watchBag();
      bus.emit('arena:bag-open');
    }
  } catch {
    return end('Không mở được bảng của game.');
  }
  return poll();
}
