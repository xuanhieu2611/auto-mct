const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
const liveOrigin = 'https://h5.mongchiton.vn';
// Values made inside the page sandbox have another realm's prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const spot = (overrides = {}) => ({ origin, characterId: 3, sceneId: 20005, sceneName: 'Tuyệt Tình Cốc', tx: 120, ty: 40, ...overrides });

// A stand-in for the client's world map plugin: `travel:to` starts a trip unless `answer` decides otherwise.
function fixture(travelPage, { pageOrigin = origin } = {}) {
  let time = 1000;
  let tick;
  const timeouts = [];
  const listeners = new Map();
  const gameEvents = new Map();
  const emitted = [];
  const bus = {
    on(name, fn) { if (!gameEvents.has(name)) gameEvents.set(name, []); gameEvents.get(name).push(fn); },
    off(name, fn) { gameEvents.set(name, (gameEvents.get(name) ?? []).filter(f => f !== fn)); },
    emit(name, payload) {
      emitted.push([name, payload]);
      for (const fn of [...(gameEvents.get(name) ?? [])]) fn(payload);
    },
  };
  const player = { tx: 70, ty: 60, moving: false, dead: false };
  const scene = { main: player, info: { id: 20002, name: 'Tương Dương' }, chars: new Map() };
  const travel = { trip: null, answer: null };
  const game = { self: { id: 3 }, loading: false, canAct: true, route: null, keyWalking: false, auto: { state: { isStart: false } },
    travelActive: () => travel.trip !== null };
  const end = (ok, reason, target = travel.trip, detail = '') => {
    travel.trip = null;
    bus.emit('travel:ended', { ok, reason, detail, sceneId: target.sceneId, tx: target.tx, ty: target.ty, npcId: target.npcId ?? 0 });
  };
  bus.on('travel:to', request => {
    const target = { sceneId: request.sceneId, tx: request.tx ?? -1, ty: request.ty ?? -1, npcId: request.npcId ?? 0 };
    if (travel.answer) return travel.answer(target);
    travel.trip = target;
    bus.emit('travel:started', { ...target, hops: 2 });
  });
  bus.on('travel:cancel', () => { if (travel.trip) end(false, 'cancelled'); });
  const dom = {
    visibilityState: 'visible',
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
  };
  const win = { vlcm: { game, scene, bus, socket: { open: true } }, addEventListener: dom.addEventListener, removeEventListener: dom.removeEventListener };
  const invoke = runInNewContext(`(${travelPage.toString()})`, {
    window: win, document: dom, location: { origin: pageOrigin, pathname: '/choi/' },
    performance: { now: () => time },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
    setTimeout: (fn, ms) => { timeouts.push({ fn, at: time + ms }); return timeouts.length; },
  });
  return {
    step(ms = 200) {
      time += ms;
      for (const t of timeouts.splice(0).filter(t => { if (t.at <= time) return true; timeouts.push(t); return false; })) t.fn();
      tick?.();
    },
    command: (command, settings, id = 'trip') => invoke(command, pageOrigin, 3, id, settings),
    // Hop to the destination map and walk onto a tile.
    arrive(sceneId, tx, ty, name = 'Tuyệt Tình Cốc') { scene.info = { id: sceneId, name }; player.tx = tx; player.ty = ty; },
    event(name, payload) { listeners.get(name)?.(payload); },
    // Like the client: NPC characters are kind 2, keyed by 0xc0000000 + NPC ID.
    addNpc(id, tx, ty) { scene.chars.set(0xc0000000 + id, { id: 0xc0000000 + id, kind: 2, cfgId: id, tx, ty }); },
    end, travel, game, player, scene, win, dom, emitted, gameEvents, bus,
    sent: name => emitted.filter(([event]) => event === name),
    get ticking() { return Boolean(tick); },
  };
}

const loadPage = import('../../extension/game/travel-page.mjs');

test('reads the current map and tile without sending anything', async () => {
  const t = fixture((await loadPage).travelPage);
  assert.deepEqual(plain(t.command('here').spot), { sceneId: 20002, sceneName: 'Tương Dương', tx: 70, ty: 60 });
  assert.deepEqual(t.emitted, []);
  t.game.loading = true;
  assert.equal(t.command('here').spot, undefined);
  assert.match(t.command('here').message, /bản đồ đã tải xong/);
});

test('asks the client to walk to the exact tile, then verifies the arrival', async () => {
  const t = fixture((await loadPage).travelPage);
  const started = t.command('start', spot());
  assert.equal(started.active, true);
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20005, tx: 120, ty: 40 }]], 'no range, NPC, or flight');
  assert.match(started.message, /Đang đi tới Tuyệt Tình Cốc \(120, 40\)/);
  t.arrive(20012, 30, 30, 'Chung Nam Sơn');
  t.step();
  assert.match(t.command('status').message, /Đang ở Chung Nam Sơn/);
  t.arrive(20005, 120, 41);
  t.end(true, 'arrived');
  t.step();
  assert.deepEqual(plain(t.command('status')), { active: false, message: 'Đã tới Tuyệt Tình Cốc (120, 40).', arrived: true });
  assert.equal(t.ticking, false);
  assert.deepEqual(t.gameEvents.get('travel:ended').length, 0, 'listeners removed');
  assert.equal(t.sent('travel:cancel').length, 0);
});

test('return to spot requests the client’s free VIP flight, then walks from the destination map', async () => {
  const t = fixture((await loadPage).travelPage);
  t.game.buffStore = { selfId: 3, own: [{ id: 80000, endAt: 50000 }] };
  const result = t.command('start', spot({ vipFlight: true }));
  assert.equal(result.active, true);
  assert.equal(result.vipPending, true);
  assert.match(result.message, /Đang kiểm tra dịch chuyển miễn phí/);
  assert.deepEqual(plain(t.sent('auto:bay')), [['auto:bay', { sceneId: 20005, walk: { sceneId: 20005, tx: 120, ty: 40 } }]]);
  assert.equal(t.sent('travel:to').length, 0);
  t.arrive(20005, 30, 30);
  t.step();
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20005, tx: 120, ty: 40 }]]);
  t.arrive(20005, 120, 40);
  t.end(true, 'arrived');
  t.step();
  assert.equal(t.command('status').arrived, true);
});

test('a trip to an NPC can fly free too, then walks up to the NPC', async () => {
  const t = fixture((await loadPage).travelPage);
  t.game.buffStore = { selfId: 3, own: [{ id: 80000, endAt: 50000 }] };
  t.arrive(20015, 100, 41, 'Hoa Sơn');
  const trip = { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1724, npcName: 'Trưởng Lão', vipFlight: true };
  assert.equal(t.command('start', trip).vipPending, true);
  assert.deepEqual(plain(t.sent('auto:bay')), [['auto:bay', { sceneId: 20002, walk: { sceneId: 20002, npcId: 1724 } }]]);
  t.arrive(20002, 9, 24, 'Tương Dương');
  t.step();
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20002, npcId: 1724 }]]);
  t.addNpc(1724, 92, 68);
  t.arrive(20002, 90, 70, 'Tương Dương');
  t.end(true, 'arrived');
  t.step();
  assert.equal(t.command('status').arrived, true);
});

test('the client can fall back from a VIP request to an ordinary walk', async () => {
  const t = fixture((await loadPage).travelPage);
  t.game.buffStore = { selfId: 3, own: [{ id: 80000, endAt: 50000 }] };
  t.gameEvents.set('auto:bay', [request => {
    for (const fn of t.gameEvents.get('travel:to') ?? []) fn(request.walk);
  }]);
  assert.equal(t.command('start', spot({ vipFlight: true })).active, true);
  t.arrive(20005, 120, 40);
  t.end(true, 'arrived');
  t.step();
  assert.equal(t.command('status').arrived, true);
});

test('without a current VIP pass or a supported map the return walks instead', async () => {
  for (const [buffs, destination] of [
    [null, spot({ vipFlight: true })],
    [{ selfId: 3, own: [{ id: 80000, endAt: 999 }] }, spot({ vipFlight: true })],
    [{ selfId: 4, own: [{ id: 80000, endAt: 50000 }] }, spot({ vipFlight: true })],
    [{ selfId: 3, own: [{ id: 80000, endAt: 50000 }] }, spot({ vipFlight: true, sceneId: 20100 })],
  ]) {
    const t = fixture((await loadPage).travelPage);
    t.game.buffStore = buffs;
    t.command('start', destination);
    assert.equal(t.sent('auto:bay').length, 0);
    assert.equal(t.sent('travel:to').length, 1);
  }
});

test('Stop during the VIP request prevents our follow-up walk; a late client walk is cancelled', async () => {
  const t = fixture((await loadPage).travelPage);
  t.game.buffStore = { selfId: 3, own: [{ id: 80000, endAt: 50000 }] };
  t.command('start', spot({ vipFlight: true }));
  t.command('stop');
  t.arrive(20005, 30, 30);
  t.step();
  assert.equal(t.sent('travel:to').length, 0);
  // The client's pending request may itself fall back to a walk after Stop.
  for (const fn of t.gameEvents.get('travel:started') ?? []) fn({ sceneId: 20005, tx: 120, ty: 40 });
  t.step();
  assert.equal(t.sent('travel:cancel').length, 1);
});

test('walks to a whole map through its gate, like the world map’s gate rows', async () => {
  const t = fixture((await loadPage).travelPage);
  t.arrive(20032, 80, 60, 'Khu Liên Trảm');
  const exit = { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', anywhere: true };
  const started = t.command('start', exit);
  assert.equal(started.active, true);
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20002 }]], 'no tile, range, NPC, or flight');
  assert.match(started.message, /Đang đi tới Tương Dương…/);
  t.arrive(20002, 133, 20, 'Tương Dương');
  t.end(true, 'arrived');
  t.step();
  assert.deepEqual(plain(t.command('status')), { active: false, message: 'Đã tới Tương Dương.', arrived: true });
  assert.deepEqual(plain(t.command('start', exit)), { active: false, message: 'Đã ở Tương Dương rồi.', arrived: true });
  t.arrive(20032, 80, 60, 'Khu Liên Trảm');
  t.player.moving = true;
  assert.equal(t.command('start', exit).retry, true, 'a runner can wait out the last walk');
});

test('reports a stop away from the spot instead of claiming arrival', async () => {
  const t = fixture((await loadPage).travelPage);
  t.command('start', spot());
  t.arrive(20005, 110, 40);
  t.end(true, 'arrived');
  t.step();
  assert.match(t.command('status').message, /Dừng cách .* 10 ô/);
  assert.equal(t.command('status').arrived, false);
  assert.equal(t.command('status').short, true);
  t.command('start', spot());
  t.arrive(20006, 120, 40, 'Ngư Thôn');
  t.end(true, 'arrived');
  t.step();
  assert.match(t.command('status').message, /bản đồ khác/);
});

test('Stop cancels the client trip, which halts on the current tile', async () => {
  const t = fixture((await loadPage).travelPage);
  t.command('start', spot());
  t.step();
  const result = t.command('stop');
  assert.equal(result.active, false);
  assert.match(result.message, /Đã dừng/);
  assert.equal(t.sent('travel:cancel').length, 1);
  assert.equal(t.travel.trip, null);
  assert.equal(t.command('status').message, result.message, 'a late status keeps the stop reason');
});

test('maps the client’s own stop reasons and never retries', async () => {
  const t = fixture((await loadPage).travelPage);
  for (const [reason, pattern, detail] of [
    ['manual', /Bạn tự di chuyển/], ['dead', /đã chết/], ['timeout', /cổng dịch chuyển/], ['stalled', /không đi tiếp được/],
    ['refused', /từ chối một cổng dịch chuyển\. Không thể vào/, 'Không thể vào'], ['cancelled', /Đã hủy chuyến đi/], ['mystery', /Game đã dừng tự tìm đường/],
  ]) {
    t.command('start', spot());
    // A player's click replaces the route, which the client reports as `manual`.
    if (reason === 'manual') {
      t.win.vlcm.bus.emit('self:walk', { tay: true });
      t.game.route = [70, 60, 71, 60];
    }
    t.end(false, reason, t.travel.trip, detail);
    t.step();
    t.game.route = null;
    assert.match(t.command('status').message, pattern, reason);
  }
  assert.equal(t.sent('travel:to').length, 7);
  assert.equal(t.sent('travel:cancel').length, 0);
});

test('a route the game replaces on its own, as when it mounts for a long walk, is a halt, not the player', async () => {
  const t = fixture((await loadPage).travelPage);
  t.command('start', spot());
  t.win.vlcm.bus.emit('self:walk', {});
  t.game.route = [70, 60, 71, 60];
  t.end(false, 'manual');
  t.step();
  assert.equal(t.command('status').halted, true);
  assert.match(t.command('status').message, /Game dừng nhân vật giữa đường/);
  t.game.route = null;
  // An untrusted key or a jump the game makes doesn't count as the player either; a pad action does.
  for (const [input, halted] of [
    [() => t.event('keydown', { isTrusted: false, code: 'ArrowUp' }), true],
    [() => t.win.vlcm.bus.emit('self:jump', {}), true],
    [() => t.win.vlcm.bus.emit('pad:act', { kind: 'attack' }), undefined],
  ]) {
    t.command('start', spot());
    input();
    t.game.route = [70, 60, 71, 60];
    t.end(false, 'manual');
    t.step();
    assert.equal(t.command('status').halted, halted);
    t.game.route = null;
  }
});

test('a walk the game or server halts is told apart from bạn tự di chuyển', async () => {
  const t = fixture((await loadPage).travelPage);
  t.command('start', spot());
  t.end(false, 'manual');
  t.step();
  assert.deepEqual(plain(t.command('status')), {
    active: false, message: 'Game dừng nhân vật giữa đường. Đã dừng chuyến đi.', arrived: false, halted: true,
  });
  const inputs = { route: () => t.win.vlcm.bus.emit('self:walk', { tay: true }), keyWalking: () => t.event('keydown', { isTrusted: true, code: 'ArrowUp' }) };
  for (const [field, value] of [['route', [70, 60, 71, 60]], ['keyWalking', true]]) {
    t.command('start', spot());
    inputs[field]();
    t.game[field] = value;
    t.end(false, 'manual');
    t.step();
    assert.deepEqual(plain(t.command('status')), { active: false, message: 'Bạn tự di chuyển. Đã dừng chuyến đi.', arrived: false }, field);
    t.game[field] = field === 'route' ? null : false;
  }
  t.command('start', spot());
  t.end(false, 'corrected');
  t.step();
  assert.deepEqual(plain(t.command('status')), {
    active: false, message: 'Máy chủ đã chỉnh lại vị trí của bạn. Đã dừng chuyến đi.', arrived: false, halted: true,
  }, 'a server correction is never the player either');
});

test('an immediate refusal ends the request without starting a run, marked blocked', async () => {
  const t = fixture((await loadPage).travelPage);
  t.travel.answer = target => t.end(false, 'unreachable', target);
  const result = t.command('start', spot());
  assert.deepEqual(plain(result), { active: false, message: 'Game không tìm được đường đi bộ tới bản đồ đó.', arrived: false, blocked: true });
  assert.equal(t.ticking, false);
});

test('a teleport-NPC fallback is cancelled, not followed', async () => {
  const t = fixture((await loadPage).travelPage);
  // Like the client when a map has no walking route: it heads for a teleport NPC instead.
  t.travel.answer = () => {
    t.travel.trip = { sceneId: 20002, tx: -1, ty: -1, npcId: 1656 };
    t.win.vlcm.bus.emit('travel:started', { ...t.travel.trip, hops: 0 });
  };
  const result = t.command('start', spot({ sceneId: 20217, sceneName: 'Cổ Mộ Mật Thất 1' }));
  assert.equal(result.active, false);
  assert.match(result.message, /NPC dịch chuyển.*đồng/);
  assert.equal(result.blocked, true);
  assert.equal(t.sent('travel:cancel').length, 1);
  assert.equal(t.travel.trip, null);

  t.travel.answer = target => t.end(true, 'arrived', { sceneId: 20002, tx: -1, ty: -1, npcId: 1656 });
  assert.match(t.command('start', spot({ sceneId: 20217 })).message, /NPC dịch chuyển/);
});

test('cancels when the panel stops renewing the lease or the game changes', async () => {
  const t = fixture((await loadPage).travelPage);
  t.command('start', spot());
  t.step(1000);
  t.step(1200);
  assert.match(t.command('status').message, /Bảng điều khiển đã ngắt/);
  assert.equal(t.sent('travel:cancel').length, 1);

  t.command('start', spot(), 'second');
  t.game.self = { id: 9 };
  t.step();
  assert.match(t.command('status', undefined, 'second').message, /nhân vật đã thay đổi/);
  assert.equal(t.sent('travel:cancel').length, 2);

  t.game.self = { id: 3 };
  t.command('start', spot(), 'third');
  t.dom.visibilityState = 'hidden';
  t.event('visibilitychange');
  assert.match(t.command('status', undefined, 'third').message, /không còn hiện trên màn hình/);
  assert.equal(t.sent('travel:cancel').length, 3);
});

test('a trip the client starts late, after world.json loads, is still cancelled', async () => {
  const t = fixture((await loadPage).travelPage);
  let pending;
  t.travel.answer = target => { pending = target; };
  assert.equal(t.command('start', spot()).active, true);
  for (let i = 0; i < 40; i++) { t.command('status'); t.step(); }
  assert.match(t.command('status').message, /không bắt đầu tự tìm đường/);
  t.travel.trip = pending;
  t.win.vlcm.bus.emit('travel:started', { ...pending, hops: 1 });
  t.step();
  assert.equal(t.sent('travel:cancel').length, 1);
  assert.equal(t.travel.trip, null);
});

test('refuses unsafe or ambiguous starts', async () => {
  const { travelPage } = await loadPage;
  const cases = [
    [t => {}, spot({ characterId: 4 }), /nhân vật hoặc máy chủ khác/],
    [t => {}, spot({ origin: 'https://h5.mongchiton.vn' }), /nhân vật hoặc máy chủ khác/],
    [t => {}, { origin, characterId: 3 }, /Hãy lưu một điểm/],
    [t => { t.player.dead = true; }, spot(), /Hãy hồi sinh/],
    [t => { t.game.auto.state.isStart = true; }, spot(), /Tự Đánh của game/],
    [t => { t.win[Symbol.for('auto-mct.combat-run')] = { status: () => ({ active: true }) }; }, spot(), /Hãy dừng Tự Đánh/],
    [t => { t.travel.trip = { sceneId: 1 }; }, spot(), /đang tự tìm đường/],
    [t => { t.player.moving = true; }, spot(), /Hãy đứng yên/],
    [t => { t.arrive(20005, 121, 40); }, spot(), /Đã ở/],
    [t => { delete t.game.travelActive; }, spot(), /Chưa dùng được tự tìm đường/],
    [t => { t.win.vlcm.socket.open = false; }, spot(), /Kết nối với game đã đóng/],
  ];
  for (const [arrange, settings, pattern] of cases) {
    const t = fixture(travelPage);
    arrange(t);
    const result = t.command('start', settings);
    assert.equal(result.active, false);
    assert.match(result.message, pattern);
    assert.equal(t.sent('travel:to').length, 0);
  }
});

test('a loading map is worth another try', async () => {
  const t = fixture((await loadPage).travelPage);
  t.game.loading = true;
  assert.equal(t.command('here').retry, true);
  const result = t.command('start', spot());
  assert.match(result.message, /bản đồ tải xong/);
  assert.equal(result.retry, true);
  t.player.dead = true;
  t.game.loading = false;
  assert.equal(t.command('start', spot()).retry, undefined, 'a dead character is not');
});

test('a host that keeps hidden pages at full speed walks while hidden', async () => {
  const t = fixture((await loadPage).travelPage);
  t.dom.visibilityState = 'hidden';
  assert.match(t.command('start', spot()).message, /Hãy để tab game hiện trên màn hình/);
  assert.equal(t.command('start', spot({ runsHidden: true })).active, true);
  t.event('visibilitychange');
  t.step();
  assert.equal(t.command('status').active, true);
  assert.equal(t.sent('travel:cancel').length, 0);
});

test('H5 reads the current position and walks without checking the bundle version', async () => {
  const t = fixture((await loadPage).travelPage, { pageOrigin: liveOrigin });
  const destination = spot({ origin: liveOrigin });
  assert.equal(t.command('here').spot.sceneId, 20002);
  assert.deepEqual(t.emitted, []);
  assert.equal(t.command('start', destination).active, true);
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20005, tx: 120, ty: 40 }]]);
  t.arrive(20005, 120, 40);
  t.end(true, 'arrived');
  t.step();
  assert.equal(t.command('status').arrived, true);
});

test('remembered spots are tied to one character and server', async () => {
  const { makeSpot, validSpot, spotLabel } = await import('../../extension/routines/travel.mjs');
  const target = { origin, characterId: 3, tabId: 1, documentId: 'd' };
  const made = makeSpot(target, { sceneId: 20005, sceneName: ' Tuyệt Tình Cốc ', tx: 120, ty: 40 });
  assert.deepEqual(made, spot());
  assert.equal(spotLabel(made), 'Tuyệt Tình Cốc (120, 40)');
  assert.equal(spotLabel({ ...made, sceneName: '' }), 'Bản đồ 20005 (120, 40)');
  assert.equal(makeSpot(target, { sceneId: 20005, tx: -1, ty: 40 }), null);
  assert.equal(makeSpot({ origin }, { sceneId: 20005, tx: 1, ty: 1 }), null);
  assert.equal(validSpot({ ...made, tx: 1.5 }), false);
});

test('walks up to an NPC and checks it is in reach', async () => {
  const t = fixture((await loadPage).travelPage);
  const npc = { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1656, npcName: 'Truyền Tống' };
  t.arrive(20005, 120, 40);
  const started = t.command('start', npc);
  assert.equal(started.active, true);
  assert.deepEqual(plain(t.sent('travel:to')), [['travel:to', { sceneId: 20002, npcId: 1656 }]]);
  assert.match(started.message, /Đang đi tới Truyền Tống ở Tương Dương/);
  t.addNpc(1656, 59, 67);
  t.arrive(20002, 60, 69, 'Tương Dương');
  t.end(true, 'arrived');
  t.step();
  assert.deepEqual(plain(t.command('status')), { active: false, message: 'Đã tới Truyền Tống ở Tương Dương.', arrived: true });

  // Already next to the NPC: nothing to send.
  const again = t.command('start', npc, 'again');
  assert.deepEqual(plain(again), { active: false, message: 'Đã ở Truyền Tống ở Tương Dương rồi.', arrived: true });
  assert.equal(t.sent('travel:to').length, 1);

  // The client says it arrived, but the NPC isn't there.
  t.arrive(20005, 120, 40);
  t.command('start', npc, 'third');
  t.scene.chars.clear();
  t.arrive(20002, 60, 69, 'Tương Dương');
  t.end(true, 'arrived');
  t.step();
  assert.match(t.command('status', undefined, 'third').message, /chưa ở gần/);
});

// A stand-in for the NPC plugin: talking makes the server answer with the menu, emitted as `npc:menu-open`.
function teleportFixture(teleportPage, { visibilityState = 'visible' } = {}) {
  let time = 1000;
  const timers = [];
  const gameEvents = new Map();
  const bus = {
    on(name, fn) { if (!gameEvents.has(name)) gameEvents.set(name, []); gameEvents.get(name).push(fn); },
    off(name, fn) { gameEvents.set(name, (gameEvents.get(name) ?? []).filter(f => f !== fn)); },
    emit(name, payload) { for (const fn of [...(gameEvents.get(name) ?? [])]) fn(payload); },
  };
  const player = { tx: 60, ty: 68, moving: false, dead: false };
  const npcActor = { kind: 2, cfgId: 1656, tx: 59, ty: 67 };
  const scene = { main: player, info: { id: 20002, name: 'Tương Dương' }, chars: new Map([[0xc0000000 + 1656, npcActor]]) };
  const floor = (id, n, cost) => ({ func: 37, sceneId: id, name: `Cổ Mộ Mật Thất ${n}`, cost, levelMin: 50, levelMax: 60, open: true, des: '' });
  const server = {
    trans: [floor(20217, 1, 500), floor(20218, 2, 1000), { func: 16, sceneId: 20038, name: 'Thiên Quan', cost: 0, levelMin: 20, levelMax: 0, open: true }],
    answer: true, dialogs: 0, talks: 0, sent: [], refuse: '', land: true,
  };
  const later = (fn, ms) => timers.push({ fn, at: time + ms });
  const game = {
    self: { id: 3 }, loading: false, canAct: true, route: null, keyWalking: false, auto: { state: { isStart: false } },
    attr: { level: 55, copper: 5000 }, travelActive: () => false,
    interact(actor) {
      server.talks++;
      if (actor !== npcActor || !server.answer) return;
      later(() => {
        const event = {
          npcId: 1656, menu: { npcId: 1656, trans: server.trans.map(row => ({ ...row })) }, npcName: 'Truyền Tống', handled: false,
          go(sceneId) {
            server.sent.push(sceneId);
            bus.emit('notice', { type: 5, text: 'Đang chuẩn bị truyền tống' });
            if (server.refuse) return later(() => bus.emit('notice', { type: 1, text: server.refuse }), 200);
            if (!server.land) return;
            later(() => { game.loading = true; }, 200);
            later(() => { game.attr.copper -= server.trans.find(r => r.sceneId === sceneId).cost; game.loading = false; scene.info = { id: sceneId, name: 'Cổ Mộ Mật Thất' }; }, 900);
          },
        };
        bus.emit('npc:menu-open', event);
        if (!event.handled) server.dialogs++;
      }, 150);
    },
  };
  const win = { vlcm: { game, scene, bus, socket: { open: true } } };
  const invoke = runInNewContext(`(${teleportPage.toString()})`, {
    window: win, document: { visibilityState }, location: { origin: liveOrigin, pathname: '/choi/' },
    setTimeout: (fn, ms = 0) => { const t = { fn, at: time + ms }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return {
    async run(command, settings, ms = 20000) {
      const pending = invoke(command, liveOrigin, 3, 'trip', settings);
      const end = time + ms;
      for (;;) {
        await flush();
        const next = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        time = next.at;
        next.fn();
      }
      return plain(await pending);
    },
    server, game, player, scene, npcActor, gameEvents,
  };
}

const loadTeleport = import('../../extension/game/teleport-page.mjs');
const floor2 = { npcId: 1656, func: 37, sceneId: 20218 };

test('reads one floor from the NPC menu without opening the dialog or sending a teleport', async () => {
  const t = teleportFixture((await loadTeleport).teleportPage);
  const result = await t.run('quote', floor2);
  assert.deepEqual(result.quote, {
    sceneId: 20218, name: 'Cổ Mộ Mật Thất 2', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55,
  });
  assert.equal(t.server.talks, 1);
  assert.equal(t.server.dialogs, 0, 'the dialog stays closed');
  assert.deepEqual(t.server.sent, []);
  assert.equal(t.gameEvents.get('npc:menu-open').length, 0, 'listener removed');

  t.server.answer = false;
  assert.match((await t.run('quote', floor2)).message, /không trả lời/);
  t.server.answer = true;
  assert.match((await t.run('quote', { ...floor2, sceneId: 20221 })).message, /không có tầng đó/);
  assert.match((await t.run('quote', { ...floor2, func: 16 })).message, /không có tầng đó/, 'the floor must come from the Cổ Mộ menu');
});

test('enters once at the approved cost and confirms the new map', async () => {
  const t = teleportFixture((await loadTeleport).teleportPage);
  const result = await t.run('enter', { ...floor2, cost: 1000 });
  assert.equal(result.entered, true);
  assert.equal(result.message, 'Đã dịch chuyển tới Cổ Mộ Mật Thất 2. Đã trả 1000 đồng.');
  assert.deepEqual(t.server.sent, [20218]);
  assert.equal(t.server.dialogs, 0);
});

test('re-reads the menu and sends nothing if the cost or requirements changed', async () => {
  const { teleportPage } = await loadTeleport;
  const cases = [
    [t => { t.server.trans[1].cost = 1200; }, /Giá dịch chuyển đã thay đổi/],
    [t => { t.server.trans[1].open = false; }, /chưa mở/],
    [t => { t.game.attr.level = 40; }, /Cấp của bạn/],
    [t => { t.game.attr.copper = 999; }, /Không đủ đồng/],
    [t => { t.scene.info = { id: 20218 }; t.npcActor.tx = 59; }, /Hãy đi tới NPC dịch chuyển|Game đã thay đổi/],
    [t => { t.npcActor.tx = 20; }, /Hãy đi tới NPC dịch chuyển/],
    [t => { t.player.dead = true; }, /Hãy hồi sinh/],
    [t => { t.game.travelActive = () => true; }, /đang tự tìm đường/],
  ];
  for (const [arrange, pattern] of cases) {
    const t = teleportFixture(teleportPage);
    arrange(t);
    const result = await t.run('enter', { ...floor2, cost: 1000 });
    assert.notEqual(result.entered, true);
    assert.match(result.message, pattern);
    assert.deepEqual(t.server.sent, []);
  }
});

test('reports a refused or unconfirmed teleport without retrying', async () => {
  const { teleportPage } = await loadTeleport;
  const refused = teleportFixture(teleportPage);
  refused.server.refuse = 'Không đủ đồng';
  assert.match((await refused.run('enter', { ...floor2, cost: 1000 })).message, /từ chối dịch chuyển: Không đủ đồng/);
  assert.deepEqual(refused.server.sent, [20218]);

  const silent = teleportFixture(teleportPage);
  silent.server.land = false;
  const result = await silent.run('enter', { ...floor2, cost: 1000 });
  assert.match(result.message, /Đã gửi dịch chuyển nhưng chưa xác nhận được/);
  assert.deepEqual(silent.server.sent, [20218]);
});

test('knows which maps need the paid NPC teleport and checks quotes', async () => {
  const { entryFor, npcStop, quoteProblem } = await import('../../extension/routines/travel.mjs');
  assert.equal(entryFor(20005), null);
  const entry = entryFor(20218);
  assert.deepEqual(entry, { npcId: 1656, npcName: 'Truyền Tống', npcSceneId: 20002, npcSceneName: 'Tương Dương', func: 37, sceneId: 20218, approval: false });
  assert.deepEqual([20217, 20218, 20219, 20220, 20221].map(floor => entryFor(floor).approval), [false, false, true, true, true]);
  assert.deepEqual(npcStop(spot({ sceneId: 20218 }), entry), {
    origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1656, npcName: 'Truyền Tống',
  });
  const quote = { sceneId: 20218, name: 'Cổ Mộ Mật Thất 2', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 };
  assert.equal(quoteProblem(quote, entry), '');
  assert.match(quoteProblem({ ...quote, cost: -1 }, entry), /Không xác minh được/);
  assert.match(quoteProblem({ ...quote, cost: undefined }, entry), /Không xác minh được/);
  assert.match(quoteProblem({ ...quote, open: false }, entry), /chưa mở/);
  assert.match(quoteProblem({ ...quote, level: 49 }, entry), /cần cấp 50/);
  assert.match(quoteProblem({ ...quote, copper: 999 }, entry), /Không đủ đồng/);
  assert.match(quoteProblem({ ...quote, sceneId: 20217 }, entry), /không có tầng đó/);
});

// Fake page adapters for the trip runner. `walks` answers each started walk in order.
function tripFixture({ here = 20002, walks = [], quote, entered = { entered: true, message: 'Teleported to Cổ Mộ Mật Thất 3. Đã trả 1000 đồng.' } } = {}) {
  const calls = [];
  const states = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: 'd' };
  const queue = [...walks];
  const walker = {
    prepare: async () => ({ target }),
    async command(_target, _id, name, settings) {
      calls.push([name, settings]);
      if (name === 'here') return { active: false, message: '', spot: { sceneId: here, sceneName: '', tx: 1, ty: 1 } };
      if (name === 'start') return queue.shift() ?? { active: false, arrived: true, message: 'Arrived.' };
      return { active: false, message: 'Stopped.', arrived: false };
    },
  };
  const teleport = {
    async command(_target, _id, name, settings) {
      calls.push([name, settings]);
      return name === 'quote'
        ? { active: false, message: '', quote: quote ?? { sceneId: 20219, name: 'Cổ Mộ Mật Thất 3', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 } }
        : entered;
    },
  };
  return { walker, teleport, calls, states, onState: state => states.push(structuredClone(state)) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
async function until(states, phase) {
  for (let i = 0; i < 50 && states.at(-1)?.phase !== phase; i++) await settle();
  assert.equal(states.at(-1)?.phase, phase);
}

test('a Mật Thất spot walks to Truyền Tống, waits for approval, teleports, then walks to the tile', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const f = tripFixture({ walks: [{ active: false, arrived: true, message: 'Đã tới Truyền Tống ở Tương Dương.' }, { active: false, arrived: true, message: 'Đã tới Cổ Mộ Mật Thất 3 (40, 50).' }] });
  const trip = createReturnTrip(f);
  const running = trip.start(spot({ sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 }));
  await until(f.states, 'approval');
  assert.equal(f.states.at(-1).quote.cost, 1000);
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'quote'], 'nothing is sent before approval');
  assert.deepEqual(f.calls[1][1], { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1656, npcName: 'Truyền Tống' });
  trip.approve();
  trip.approve();
  await running;
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'quote', 'enter', 'start']);
  assert.deepEqual(f.calls[3][1], { npcId: 1656, npcName: 'Truyền Tống', npcSceneId: 20002, npcSceneName: 'Tương Dương', func: 37, sceneId: 20219, approval: true, cost: 1000 });
  assert.equal(f.calls[4][1].tx, 40);
  assert.deepEqual(f.states.at(-1), {
    phase: 'off', message: 'Teleported to Cổ Mộ Mật Thất 3. Đã trả 1000 đồng. Đã tới Cổ Mộ Mật Thất 3 (40, 50).', quote: null,
  });
});

test('an ordinary spot, or one already on its floor, never reads the NPC menu', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const plainSpot = tripFixture();
  await createReturnTrip(plainSpot).start(spot());
  assert.deepEqual(plainSpot.calls.map(([name]) => name), ['start']);
  const onFloor = tripFixture({ here: 20219 });
  await createReturnTrip(onFloor).start(spot({ sceneId: 20219 }));
  assert.deepEqual(onFloor.calls.map(([name]) => name), ['here', 'start']);
});

test('cancelling, expiry, and a quote problem send no teleport', async t => {
  const { createReturnTrip, APPROVAL_MS } = await import('../../extension/runner/return-trip.mjs');
  const floorSpot = spot({ sceneId: 20219 });

  const cancelled = tripFixture();
  const trip = createReturnTrip(cancelled);
  const running = trip.start(floorSpot);
  await until(cancelled.states, 'approval');
  trip.stop();
  await running;
  assert.equal(cancelled.states.at(-1).message, 'Đã hủy. Chưa gửi gì.');
  assert.equal(cancelled.calls.some(([name]) => name === 'enter'), false);

  const poor = tripFixture({ quote: { sceneId: 20219, name: 'Cổ Mộ Mật Thất 3', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 10, level: 55 } });
  await createReturnTrip(poor).start(floorSpot);
  assert.match(poor.states.at(-1).message, /Không đủ đồng/);
  assert.equal(poor.states.some(state => state.phase === 'approval'), false);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const expired = tripFixture();
  const late = createReturnTrip(expired);
  const waiting = late.start(floorSpot);
  await until(expired.states, 'approval');
  t.mock.timers.tick(APPROVAL_MS);
  await waiting;
  assert.equal(expired.states.at(-1).message, 'Hết thời gian duyệt. Chưa gửi gì.');
  late.approve();
  assert.equal(expired.calls.some(([name]) => name === 'enter'), false);
});

test('a failed or stopped teleport does not walk on', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const refused = tripFixture({ entered: { active: false, message: 'Game từ chối dịch chuyển: Không đủ đồng' } });
  const trip = createReturnTrip(refused);
  const running = trip.start(spot({ sceneId: 20219 }));
  await until(refused.states, 'approval');
  trip.approve();
  await running;
  assert.match(refused.states.at(-1).message, /từ chối/);
  assert.deepEqual(refused.calls.map(([name]) => name), ['here', 'start', 'quote', 'enter']);

  let release;
  const slow = tripFixture();
  slow.teleport.command = async (_t, _i, name) => name === 'quote'
    ? { quote: { sceneId: 20219, name: 'Cổ Mộ Mật Thất 3', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 } }
    : new Promise(resolve => { release = () => resolve({ entered: true, message: 'Teleported to Cổ Mộ Mật Thất 3. Đã trả 1000 đồng.' }); });
  const stoppable = createReturnTrip(slow);
  const going = stoppable.start(spot({ sceneId: 20219 }));
  await until(slow.states, 'approval');
  stoppable.approve();
  await until(slow.states, 'entering');
  stoppable.stop();
  assert.equal(slow.states.at(-1).phase, 'entering', 'a sent teleport is not shown as stoppable');
  release();
  await going;
  assert.match(slow.states.at(-1).message, /Teleported.*Đã dừng trước khi đi tới điểm/);
  assert.equal(slow.calls.filter(([name]) => name === 'start').length, 1);
});

test('refuses a spot saved for another character', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const f = tripFixture();
  await createReturnTrip(f).start(spot({ characterId: 9 }));
  assert.match(f.states.at(-1).message, /nhân vật hoặc máy chủ khác/);
  assert.deepEqual(f.calls, []);
});

test('Stop during a walk leg stops the page and skips the rest of the trip', async t => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = tripFixture({ walks: [{ active: true, message: 'Đang đi tới Truyền Tống ở Tương Dương…' }] });
  const statuses = [];
  const command = f.walker.command;
  f.walker.command = async (target, id, name, settings) => {
    if (name === 'status') { statuses.push(id); return { active: true, message: 'Đang đi tới Truyền Tống ở Tương Dương… Đang ở Chung Nam Sơn.' }; }
    return command(target, id, name, settings);
  };
  const trip = createReturnTrip(f);
  const running = trip.start(spot({ sceneId: 20219 }));
  await until(f.states, 'on');
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(500); await settle(); await settle(); }
  assert.ok(statuses.length >= 2, 'status renews the page lease while walking');
  assert.match(f.states.at(-1).message, /Đang ở Chung Nam Sơn/);
  trip.stop();
  t.mock.timers.tick(500);
  await running;
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'stop']);
  assert.equal(f.states.at(-1).message, 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
});

test('floors 1 and 2 teleport without asking, whatever they cost', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const free = { sceneId: 20217, name: 'Cổ Mộ Mật Thất 1', cost: 0, levelMin: 50, levelMax: 60, open: true, copper: 0, level: 55 };
  const f = tripFixture({ quote: free, entered: { entered: true, message: 'Đã dịch chuyển tới Cổ Mộ Mật Thất 1. Không tốn đồng.' } });
  await createReturnTrip(f).start(spot({ sceneId: 20217, sceneName: 'Cổ Mộ Mật Thất 1' }));
  assert.equal(f.states.some(state => state.phase === 'approval'), false);
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'quote', 'enter', 'start']);
  assert.equal(f.calls[3][1].cost, 0, 'enter only proceeds if the floor is still free');
  assert.match(f.states.at(-1).message, /^Đã dịch chuyển tới Cổ Mộ Mật Thất 1\. Không tốn đồng\. Arrived/);

  const priced = { sceneId: 20218, name: 'Cổ Mộ Mật Thất 2', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 };
  const p = tripFixture({ quote: priced, entered: { entered: true, message: 'Đã dịch chuyển tới Cổ Mộ Mật Thất 2. Đã trả 1000 đồng.' } });
  await createReturnTrip(p).start(spot({ sceneId: 20218, sceneName: 'Cổ Mộ Mật Thất 2' }));
  assert.equal(p.states.some(state => state.phase === 'approval'), false);
  assert.equal(p.calls[3][1].cost, 1000, 'enter only proceeds at the cost just read');
  assert.match(p.states.at(-1).message, /^Đã dịch chuyển tới Cổ Mộ Mật Thất 2\. Đã trả 1000 đồng\. Arrived/);
});

test('floors 3 to 5 ask first, even when listed as free', async () => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  const free = { sceneId: 20221, name: 'Cổ Mộ Mật Thất 5', cost: 0, levelMin: 50, levelMax: 0, open: true, copper: 0, level: 55 };
  const f = tripFixture({ quote: free, entered: { entered: true, message: 'Teleported to Cổ Mộ Mật Thất 5. Không tốn đồng.' } });
  const trip = createReturnTrip(f);
  const running = trip.start(spot({ sceneId: 20221, sceneName: 'Cổ Mộ Mật Thất 5' }));
  await until(f.states, 'approval');
  assert.equal(f.states.at(-1).quote.cost, 0);
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'quote'], 'nothing is sent before approval');
  trip.approve();
  await running;
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'quote', 'enter', 'start']);
});

test('a hidden page reads the menu only when the host keeps hidden pages at full speed', async () => {
  const { teleportPage } = await loadTeleport;
  const t = teleportFixture(teleportPage, { visibilityState: 'hidden' });
  assert.match((await t.run('quote', floor2)).message, /Hãy để tab game hiện trên màn hình/);
  assert.equal((await t.run('quote', { ...floor2, runsHidden: true })).quote.cost, 1000);
});

test('a patient trip waits out a loading map, and start reports whether it arrived', async t => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const loading = { active: false, retry: true, message: 'Hãy chờ bản đồ tải xong rồi thử lại.' };
  const f = tripFixture({ walks: [loading, loading, { active: false, arrived: true, message: 'Arrived.' }] });
  const trip = createReturnTrip(f);
  const going = trip.start(spot(), { patient: true });
  for (let i = 0; i < 2; i++) { await settle(); t.mock.timers.tick(1000); }
  assert.deepEqual(await going, { arrived: true, message: 'Arrived.' });
  assert.equal(f.calls.filter(([name]) => name === 'start').length, 3);

  const impatient = tripFixture({ walks: [loading] });
  assert.deepEqual(await createReturnTrip(impatient).start(spot()), { arrived: false, message: loading.message });
  assert.equal(impatient.calls.length, 1, 'a trip the player starts reports at once');
});

test('a trip walks again after the game or server halts the character, up to a limit per leg', async t => {
  const { createReturnTrip } = await import('../../extension/runner/return-trip.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const halted = { active: false, arrived: false, halted: true, message: 'Game dừng nhân vật giữa đường. Đã dừng chuyến đi.' };
  const free = { sceneId: 20217, name: 'Cổ Mộ Mật Thất 1', cost: 0, levelMin: 50, levelMax: 60, open: true, copper: 0, level: 55 };
  const f = tripFixture({ quote: free, walks: [halted, { active: false, arrived: true, message: 'Đã tới Truyền Tống ở Tương Dương.' }] });
  const going = createReturnTrip(f).start(spot({ sceneId: 20217, sceneName: 'Cổ Mộ Mật Thất 1' }), { patient: true });
  for (let i = 0; i < 3; i++) { await settle(); t.mock.timers.tick(1000); }
  assert.equal((await going).arrived, true);
  assert.deepEqual(f.calls.map(([name]) => name), ['here', 'start', 'start', 'quote', 'enter', 'start']);
  assert.equal(f.calls[2][1].npcId, 1656, 'the same leg again');
  assert.ok(f.states.some(state => state.message === 'Game dừng nhân vật giữa đường. Đang đi lại…'));

  const corrected = { active: false, arrived: false, halted: true, message: 'Máy chủ đã chỉnh lại vị trí của bạn. Đã dừng chuyến đi.' };
  const c = tripFixture({ walks: [corrected] });
  const back = createReturnTrip(c).start(spot(), { patient: true });
  for (let i = 0; i < 2; i++) { await settle(); t.mock.timers.tick(1000); }
  assert.equal((await back).arrived, true);
  assert.ok(c.states.some(state => state.message === 'Máy chủ đã chỉnh lại vị trí của bạn. Đang đi lại…'));

  const { WALK_RESTARTS } = await import('../../extension/routines/travel.mjs');
  assert.equal(WALK_RESTARTS, 10);
  const stubborn = tripFixture({ walks: Array.from({ length: WALK_RESTARTS + 1 }, () => halted) });
  const giving = createReturnTrip(stubborn).start(spot(), { patient: true });
  for (let i = 0; i < WALK_RESTARTS + 2; i++) { await settle(); t.mock.timers.tick(1000); }
  assert.deepEqual(await giving, { arrived: false, message: halted.message });
  assert.equal(stubborn.calls.filter(([name]) => name === 'start').length, WALK_RESTARTS + 1);

  const own = tripFixture({ walks: [halted] });
  const mine = createReturnTrip(own).start(spot());
  for (let i = 0; i < 2; i++) { await settle(); t.mock.timers.tick(1000); }
  assert.equal((await mine).arrived, true, 'a trip the player starts walks again too');
});

test('a floor that is free when read but priced when entering sends nothing', async () => {
  const { teleportPage } = await loadTeleport;
  const floor1 = { npcId: 1656, func: 37, sceneId: 20217 };
  const t = teleportFixture(teleportPage);
  t.server.trans[0].cost = 0;
  assert.equal((await t.run('quote', floor1)).quote.cost, 0);
  const entered = await t.run('enter', { ...floor1, cost: 0 });
  assert.equal(entered.message, 'Đã dịch chuyển tới Cổ Mộ Mật Thất 1. Không tốn đồng.');
  assert.deepEqual(t.server.sent, [20217]);

  const priced = teleportFixture(teleportPage);
  priced.server.trans[0].cost = 300;
  assert.match((await priced.run('enter', { ...floor1, cost: 0 })).message, /Giá dịch chuyển đã thay đổi\. Chưa gửi gì/);
  assert.deepEqual(priced.server.sent, []);
});

test('a walk on the same tile for 30 seconds, or one the game cannot go on with, is blocked, not refused', async () => {
  const { travelPage } = await loadPage;
  const still = fixture(travelPage);
  still.command('start', spot());
  for (let i = 0; i < 29; i++) { still.command('renew'); still.step(1000); still.command('status'); }
  assert.equal(still.command('status').active, true);
  still.player.tx++;
  for (let i = 0; i < 30; i++) { still.step(1000); still.command('status'); }
  assert.equal(still.command('status').active, true, 'one tile is enough to count as moving');
  for (let i = 0; i < 2; i++) { still.step(1000); still.command('status'); }
  const ended = still.command('status');
  assert.deepEqual([ended.active, ended.halted, ended.jammed], [false, true, true]);
  assert.equal(still.sent('travel:cancel').length, 1, 'the walk is halted');

  for (const [reason, jammed] of [['stalled', true], ['timeout', true], ['level', undefined], ['no-path', undefined]]) {
    const t = fixture(travelPage);
    t.command('start', spot());
    t.end(false, reason);
    t.step();
    assert.equal(t.command('status').jammed, jammed, reason);
  }
});

test('a trip back to training hands over near the spot, or once a player hits the character on its map', async () => {
  const { travelPage } = await loadPage;
  const onMap = (settings, tx) => {
    const t = fixture(travelPage);
    t.command('start', spot({ handOver: true, ...settings }));
    t.arrive(20005, tx, 40);
    t.step();
    return t;
  };
  const near = onMap({}, 91);
  assert.deepEqual(plain(near.command('status')), {
    active: false, message: 'Đã tới gần Tuyệt Tình Cốc (120, 40). Tự Đánh đi nốt và đánh trên đường.', arrived: true,
  });
  assert.equal(near.sent('travel:cancel').length, 1, 'the client stops walking');
  assert.deepEqual(near.gameEvents.get('combat:hit'), []);
  assert.equal(onMap({ handOver: false }, 119).command('status').active, true, 'other trips walk all the way');

  const far = onMap({}, 60);
  far.scene.chars.set(50, { id: 50, kind: 3 });
  far.scene.chars.set(20, { id: 20, kind: 1 });
  far.bus.emit('combat:hit', { attackerId: 50, targetId: 3 });
  far.step();
  assert.equal(far.command('status').active, true, 'a monster does not end the trip');
  far.bus.emit('combat:hit', { attackerId: 20, targetId: 3 });
  far.step();
  assert.equal(far.command('status').arrived, true);

  // Stopping beside a gate would send the character through it.
  const gate = onMap({}, 60);
  gate.scene.info.trans = [{ x: 95, y: 40 }];
  gate.arrive(20005, 94, 40);
  gate.scene.info.trans = [{ x: 95, y: 40 }];
  gate.step();
  assert.equal(gate.command('status').active, true);
  gate.player.tx = 98;
  gate.step();
  assert.equal(gate.command('status').arrived, true);
});

test('a death on the way hands over only on the training map', async () => {
  const { travelPage } = await loadPage;
  for (const [sceneId, arrived] of [[20005, true], [20012, false]]) {
    const t = fixture(travelPage);
    t.command('start', spot({ handOver: true }));
    t.arrive(sceneId, 60, 40);
    t.player.dead = true;
    t.end(false, 'dead');
    t.step();
    assert.equal(t.command('status').arrived, arrived);
  }
});
