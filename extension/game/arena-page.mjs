// Runs in the game's main world. Keep this function self-contained for Chrome scripting.
// Liên Đấu 3vs3 through the client's own team window (game.teamPanel), its team invite, its arena windows (opened with
// the client's own arena:open and arena:bag-open events), and the bag's own sort. `read` reports the character and
// where it stands in the arena; inside a match, also the flags, Thần Phù, enemy players (anyone not in `names`), and
// bosses in sight. `start` runs one step, advancing only on polls:
// - roster: open the team window on Nhóm, wait for the server's fresh team (team:state), and read who is in it.
// - create: press Tạo nhóm, confirmed by a team led by this character.
// - invite: press Thêm, type `name` in the game's own "Nhập tên người chơi muốn mời" box, and press Mời, once.
// - kick: select `name` in the team and press Xin rời nhóm (the game's label for removing a member) once, confirmed by
//   the name leaving the team. The game asks nothing.
// - join: wait for `leader`'s invite, open it, and press Đồng ý once on exactly the game's "Mời tổ đội" prompt: lines
//   "Tên: <leader>", "Cấp: <n>", "mời bạn vào nhóm", "Đồng ý chứ?", and only Đồng ý and Từ chối. Confirmed by being in a
//   team. A character the game lets join on its own (its own setting) needs no press.
// - register: open Liên Đấu 3vs3 and press Bắt đầu once, confirmed by the queue icon or the match.
// - agree: wait for the game's registration prompt from `leader` naming exactly `names`, with only Đồng ý and Từ chối,
//   and press Đồng ý once, confirmed by the prompt closing into the queue or the match.
// - bag: open the Túi Liên Đấu, read today's chân khí limit, with `loot` take every item into the bag through the
//   game's Chọn nhanh, each confirmed by its slot emptying, with `sort` sort the bag, and close it.
// Any other dialog stops a step. Nothing is retried: a press whose result isn't confirmed ends the step as uncertain.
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
  const tied = () => window.vlcm === client && game?.self?.id === characterId && client?.socket?.open === true;
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (root, selector) => (root ? [...root.querySelectorAll(selector)].filter(visible) : []);
  const plain = name => String(name ?? '').trim().replace(/^\[\d+\]\s*/, '').trim();
  if (!client || !scene || !tied() || typeof bus?.on !== 'function' || typeof bus.off !== 'function' || typeof bus.emit !== 'function'
    || typeof panel?.open !== 'function' || typeof panel.close !== 'function' || typeof panel.isOpen !== 'function'
    || typeof game.pk?.hasTeam !== 'function') {
    return report('Chưa đọc được Liên Đấu 3vs3. Hãy vào game rồi thử lại.');
  }

  const ARENA = [20215, 20222];
  const player = () => scene.main;
  const self = () => plain(player()?.name);
  const inArena = () => ARENA.includes(scene.info?.id) && document.documentElement.classList.contains('vl-arena');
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
      } else if (actor.kind === 1 && !actor.dead && actor.id !== characterId && !spared.has(plain(actor.name))) {
        enemies.push(where(actor));
      } else if (actor.kind === 3 && actor.mobType === 3 && !actor.dead && actor.hp !== 0) {
        bosses.push(where(actor));
      }
    }
    return {
      flagMap: scene.info?.id === 20215, side, at: { tx: here.tx, ty: here.ty }, flags, charms, enemies, bosses,
      casting: shown(document, '.ar-cast').length > 0,
    };
  }
  function facts() {
    const here = player();
    const arena = inArena();
    return {
      name: self(), server: typeof client.socket?.url === 'string' ? client.socket.url : location.origin,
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

  const { op, name, leader, names, loot, sort, waitMs = 0, runsHidden } = settings ?? {};
  const named = value => typeof value === 'string' && plain(value) === value && value.length > 0;
  if (!['roster', 'create', 'invite', 'kick', 'join', 'register', 'agree', 'bag'].includes(op)
    || (['invite', 'kick'].includes(op) && !named(name)) || (['join', 'agree'].includes(op) && !named(leader))
    || (op === 'agree' && !(Array.isArray(names) && names.length === 3 && names.every(named)))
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
  const end = (reason, extra = {}) => {
    bus.off('team:state', onTeam);
    clearTimeout(lease);
    if (opened && panel.isOpen()) panel.close();
    if (window[key]?.id === runId) delete window[key];
    return report(reason, extra);
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(() => end('Đã dừng.'), 2000);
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

  // Register: the Chinh phục window on Liên Đấu 3vs3, then Bắt đầu, once.
  const conquer = () => shown(document, '.ar-win.ar-conquer')[0] ?? null;
  const queued = () => shown(document, '.ar-jing').length > 0 || inArena();
  function register() {
    if (phase === 'start') {
      const win = conquer();
      const tab = shown(win, '.ar-tab.is-active').map(text);
      const start = shown(win, '.ar-btn.ar-cq-foot').filter(node => text(node) === 'Bắt đầu');
      if (!win || tab.join('|') !== 'Liên Đấu 3vs3' || start.length !== 1) {
        return late() ? end('Không mở được Liên Đấu 3vs3 hoặc không thấy nút Bắt đầu.') : pending();
      }
      if (start[0].disabled || start[0].classList.contains('is-off')) return end('Nút Bắt đầu đang tắt.');
      phase = 'sent';
      after(20_000);
      message = 'Đã bấm Bắt đầu. Đang chờ game xếp hàng…';
      start[0].click();
      return pending();
    }
    if (queued()) {
      const close = shown(conquer(), '.ar-close');
      if (close.length === 1) close[0].click();
      return end('Đã báo danh Liên Đấu 3vs3.', { done: true });
    }
    if (prompted()) return end('Game hiện hộp thoại khác. Auto MCT không bấm; hãy tự chọn trong game.', { uncertain: true });
    return late() ? end('Đã bấm Bắt đầu nhưng game chưa xếp hàng. Hãy kiểm tra trong game.', { uncertain: true }) : pending();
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
  const items = win => shown(win, '.ar-bag-slot').filter(slot => slot.querySelector('.it-icon:not(.it-noicon)'));
  const batchOn = () => !!document.querySelector('.ar-mode-kuafu');
  let limit = null;
  let taken = 0;
  let kept = 0;
  let note = '';
  let slot = null;
  let sorted = false;
  function readLimit(win) {
    for (const line of shown(win, '.ar-bag-limit div').map(text)) {
      const open = /^Hôm nay còn nhận được ([\d.]+) \/ ([\d.]+) chân khí$/.exec(line);
      const full = /^Đã đạt giới hạn chân khí hôm nay \(0 \/ ([\d.]+)\)$/.exec(line);
      const count = value => Number(value.replace(/\./g, ''));
      if (open) return { left: count(open[1]), max: count(open[2]) };
      if (full) return { left: 0, max: count(full[1]) };
    }
    return null;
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
    const said = [limit ? `Chân khí hôm nay còn ${limit.left}/${limit.max}.` : 'Chưa đọc được giới hạn chân khí hôm nay.'];
    if (taken) said.push(`Đã lấy ${taken} ô vật phẩm.`);
    if (note) said.push(note);
    return end(said.join(' '), { done: true, bag: limit ? { ...limit } : null, taken, kept });
  }
  function bag() {
    const win = bagWin();
    if (!win) return late() ? end('Không mở được Túi Liên Đấu.') : pending();
    if (phase === 'start') {
      limit = readLimit(win);
      if (!limit && !late()) return pending();
      if (!loot) return finishBag();
      const left = items(win);
      if (!left.length) return finishBag();
      if (shown(win, '.ar-bag-cover').length) {
        kept = left.length;
        note = 'Túi Liên Đấu đang khóa; vật phẩm vẫn để trong túi.';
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
      if (slot.querySelector('.it-icon:not(.it-noicon)') && visible(slot)) {
        if (!late()) return pending();
        // The bag is likely full: the rest stays in the Túi Liên Đấu.
        kept = items(win).length;
        note = 'Còn vật phẩm chưa lấy được, có thể hành lý đã đầy; vẫn để trong Túi Liên Đấu.';
        return finishBag();
      }
      taken++;
      phase = 'pick';
    }
    const left = items(win);
    if (!left.length) {
      limit = readLimit(win) ?? limit;
      return finishBag();
    }
    slot = left[0];
    phase = 'wait';
    after(5000);
    slot.click();
    return pending();
  }

  function poll() {
    renew();
    if (!tied()) return end('Kết nối hoặc nhân vật đã thay đổi.');
    if (prompted()) return end('Game hiện hộp thoại khác. Đã dừng.', { uncertain: phase === 'sent' });
    if (op === 'roster') return readTeam();
    if (op === 'create') return create();
    if (op === 'invite') return invite();
    if (op === 'kick') return kick();
    if (op === 'join') return join();
    if (op === 'register') return register();
    if (op === 'agree') return agree();
    return bag();
  }

  if (['roster', 'create', 'invite', 'kick'].includes(op)) {
    after(5000);
    message = 'Đang mở bảng tổ đội…';
  } else if (op === 'join' || op === 'agree') {
    after(waitMs);
    message = op === 'join' ? `Đang chờ lời mời vào nhóm của ${leader}…` : `Đang chờ ${leader} báo danh…`;
  } else if (op === 'register') {
    after(5000);
    message = 'Đang mở Liên Đấu 3vs3…';
  } else {
    if (inArena()) return report('Túi Liên Đấu chỉ lấy được sau trận.');
    if (sort && typeof game.items?.store?.sort !== 'function') return report('Phiên bản game này không cho sắp xếp hành lý.');
    after(8000);
    message = 'Đang mở Túi Liên Đấu…';
  }
  window[key] = { id: runId, poll, stop: () => end(phase === 'sent' ? 'Đã dừng. Lựa chọn đã gửi có thể vẫn diễn ra.' : 'Đã dừng.') };
  renew();
  bus.on('team:state', onTeam);
  try {
    if (['roster', 'create', 'invite', 'kick'].includes(op)) openTeam();
    if (op === 'register') bus.emit('arena:open');
    if (op === 'bag') bus.emit('arena:bag-open');
  } catch {
    return end('Không mở được bảng của game.');
  }
  return poll();
}
