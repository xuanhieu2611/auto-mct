// The desktop benchmark's side inside the app. main.mjs loads it only for a development build started with
// --mct-benchmark=<config.json>, which app/benchmark/run.mjs writes. It points the app at a disposable profile,
// serves a local placeholder in place of the game page, measures, writes the result, and quits.
import { app, session, webContents } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cpus, freemem, totalmem } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { GAME_URL, isGamePage } from '../navigation.mjs';
import { PANEL_URL } from '../panel-files.mjs';
import { cpuShare, footprintByRole, groupByRole, heartbeatProgress, parseSwapUsage, pressureLevel, stepGaps, TICK_MS } from './report.mjs';

const run = promisify(execFile);
const LOAD_TIMEOUT_MS = 180_000;
const FRAME_TIMEOUT_MS = 5_000;
const CAPACITY_SWITCH_GAP_MS = 250;
const CONTINUITY_SWITCH_EVERY_MS = 500;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PANEL_LOSS_TIMEOUT_MS = 10_000;
// Resolves in the panel once it shows `accountId`'s data and has drawn a frame, with { state, frameMs }, the
// document's visibility and the time from showing the data to having drawn it, or with null after the timeout. It
// notices the panel showing the account as soon as that happens, not at the next frame, so a panel that is ready
// between frames isn't counted a frame late. It watches the whole document, so a panel that replaces its body works too.
const panelProbe = accountId => `new Promise((resolve) => {
  const shows = () => document.body?.dataset.account === ${JSON.stringify(accountId)} && !document.body.hidden;
  const drawn = () => {
    const shown = performance.now();
    requestAnimationFrame(() => setTimeout(() => resolve({ state: document.visibilityState, frameMs: performance.now() - shown })));
  };
  if (shows()) return drawn();
  const observer = new MutationObserver(() => {
    if (!shows()) return;
    observer.disconnect();
    clearTimeout(timer);
    drawn();
  });
  const timer = setTimeout(() => {
    observer.disconnect();
    resolve(null);
  }, ${FRAME_TIMEOUT_MS});
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-account', 'hidden'] });
})`;
const SHOWN_ACCOUNT = 'document.body.hidden ? null : document.body.dataset.account ?? null';
const HEARTBEAT_READ = 'globalThis.mctBenchmark ? { doc: mctBenchmark.doc, ticks: mctBenchmark.ticks } : null';
// Whether the page's Tự Đánh run is active, as its own status says.
const TRAINING_READ = "Boolean(window[Symbol.for('auto-mct.combat-run')]?.status().active)";
// What the continuity fixture starts on every account: Tự Đánh on monsters, nothing that spends or picks up.
const TRAINING_SETTINGS = {
  targetMode: 'monsters', loot: null, wholeMap: false, range: 20, playerRange: 20, revive: false, townOnDeath: false,
  oneShot: false, elites: true, jumpToPlayers: false, spare: 'none',
};
// The live client's script, which Tự Đánh looks for on the game's origin. The placeholder names it, and the request
// for it fails like every other one.
const CLIENT_SCRIPT = 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js';
// The session host's utility process, as main names it.
const HOST_PROCESS = 'Auto MCT sessions';
// What the combat fixture reads from each page: when every Tự Đánh step ran and every cast so far.
const COMBAT_READ = 'globalThis.mctCombat ?? null';
// The combat fixture's `--status small` stand-in for a status check: the same reply from the running routine,
// without sending the routine's source. Benchmark only, applied by main to the call the host sent, so it shows
// what a smaller request would save from main onward; the host still builds and sends the full one.
const SMALL_STATUS = `function status(command, origin, characterId, runId) {
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return { active: false, message: 'Trang game đã thay đổi.', casts: 0 };
  const run = window[Symbol.for('auto-mct.combat-run')];
  if (!run || run.runId !== runId) return { active: false, message: 'Tự Đánh không chạy.', casts: 0 };
  run.renew();
  return run.status();
}`;
const isStatusCheck = code => typeof code === 'string' && code.startsWith('(function combatPage(') && code.includes(')(...["status",');
// The host's call is `(${combatPage})(...${args})`: keep the arguments, swap the function.
const smallStatusCheck = code => `(${SMALL_STATUS})${code.slice(code.lastIndexOf(')(...[') + 1)}`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error('timeout'); })]);

// The combat fixture's deterministic sequence, the same on every page: whenever no target is alive, one appears
// next to the character every SPAWN_MS and falls to TARGET_HITS casts of the one attack skill, which cools down
// for COOLDOWN_MS after each. Neither is a multiple of the 80 ms step: targets appear at every point between
// steps, and a skill isn't ready right on a step, where timer jitter would split readings between 0 and 80 ms.
const SPAWN_MS = 1537;
const COOLDOWN_MS = 440;
const TARGET_HITS = 3;

// Just enough of a game client for Tự Đánh to start: a character with one attack skill, connected, standing
// still. With `targets` null the map stays empty, so Tự Đánh keeps looking and never casts. With 'monsters' or
// 'players', targets come in the combat sequence; a player opens with an attack on the character, as in PK. The
// page then records in `mctCombat` when each Tự Đánh step ran and, for each cast, when it became possible: the
// later of the target appearing and the skill being ready by Tự Đánh's own test.
function fakeClient(targets) {
  return `
const player = { tx: 50, ty: 50, hp: 100, maxHp: 100 };
const skill = { def: { id: 1, name: 'Skill', mode: 1, flags: 0, range: 4 }, mpCost: 1, cdEnd: 0, sentAt: -1e9 };
const scene = { main: player, list: [], chars: new Map(), target: null, grid: { nearestWalkable: (tx, ty) => [tx, ty] }, pins: new Map([['team', []]]) };
const combat = { steps: [], casts: [] };
let readyAt = 0;
const game = {
  get nowMs() { return performance.now(); }, sceneId: 1, self: { id: 7 }, canAct: true, auto: { state: { isStart: false } },
  buffStore: { selfId: 7, own: [] }, skills: { model: { mp: 100 } },
  skillBar: {
    bar: [{ known: skill }],
    pending: () => false,
    cast(known) {
      const actor = scene.target;
      if (${JSON.stringify(!targets)} || !actor || actor.dead) return;
      const at = performance.now();
      known.sentAt = at;
      known.cdEnd = at + ${COOLDOWN_MS};
      combat.casts.push({ at, eligibleAt: Math.max(actor.since, readyAt), by: actor.since >= readyAt ? 'target' : 'skill' });
      readyAt = Math.max(known.cdEnd, at + 300);
      if (--actor.hp > 0) return;
      actor.dead = true;
      scene.list.splice(scene.list.indexOf(actor), 1);
      scene.chars.delete(actor.id);
      scene.target = null;
    },
  },
  setTarget(actor) { scene.target = actor; }, canAttack: () => true, findRoute: () => null, startRoute() {}, haltHere() {},
};
const listeners = new Map();
window.vlcm = {
  game, scene, socket: { open: true },
  bus: { on: (name, fn) => listeners.set(name, fn), off: (name) => listeners.delete(name) },
};
${targets ? `globalThis.mctCombat = combat;
const plainSetInterval = window.setInterval;
window.setInterval = (fn, ...rest) => plainSetInterval(fn?.name === 'runTick' ? () => { combat.steps.push(performance.now()); fn(); } : fn, ...rest);
let nextId = 100;
setInterval(() => {
  if (!window[Symbol.for('auto-mct.combat-run')]?.status().active || scene.list.length) return;
  const actor = { id: nextId++, kind: ${targets === 'players' ? 1 : 3}, mobType: 0, name: 'Target', tx: 52, ty: 50, hp: ${TARGET_HITS}, maxHp: ${TARGET_HITS}, since: performance.now() };
  scene.list.push(actor);
  scene.chars.set(actor.id, actor);
  ${targets === 'players' ? "listeners.get('combat:swing')?.({ attackerId: actor.id, targetId: 7 });" : ''}
}, ${SPAWN_MS});` : ''}
`;
}

// The placeholder game page: a heartbeat at Tự Đánh's step and one test connection, standing in for the game's own,
// and for the continuity and combat fixtures a stand-in client that Tự Đánh can run on.
// `client` is undefined for no client, null for an empty map, or the combat fixture's 'monsters' or 'players'.
function placeholderPage(accountId, port, client) {
  return `<!doctype html><meta charset="utf-8"><title>Benchmark game</title>
${client !== undefined ? `<script src="${CLIENT_SCRIPT}" defer></script>` : ''}
<body style="background:#223;color:#ccd;font:16px sans-serif">Benchmark placeholder for ${accountId}
<script>
const state = { doc: crypto.randomUUID(), ticks: 0 };
globalThis.mctBenchmark = state;
setInterval(() => { state.ticks++; }, 80);
new WebSocket('ws://127.0.0.1:${port}/?account=${encodeURIComponent(accountId)}&doc=' + state.doc);
${client !== undefined ? fakeClient(client) : ''}
</script>`;
}

// A WebSocket server that only accepts connections and counts opens and closes per account.
function startConnectionServer() {
  const events = [];
  const server = createServer((request, response) => response.writeHead(404).end());
  server.on('upgrade', (request, socket) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const account = url.searchParams.get('account');
    const doc = url.searchParams.get('doc');
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}${WEBSOCKET_GUID}`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    events.push({ type: 'open', account, doc, at: performance.now() });
    // A close frame from the page ends it at once instead of waiting for the TCP close.
    socket.on('data', (chunk) => {
      if ((chunk[0] & 0x0f) === 0x8) socket.destroy();
    });
    socket.on('error', () => {});
    socket.once('close', () => events.push({ type: 'close', account, doc, at: performance.now() }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, events }));
  });
}

async function systemMemory() {
  const system = { totalMB: Math.round(totalmem() / 1024 / 1024), freeMB: Math.round(freemem() / 1024 / 1024), swapUsedMB: null, pressure: null };
  if (process.platform !== 'darwin') return system;
  const [swap, pressure] = await Promise.all([
    run('sysctl', ['-n', 'vm.swapusage']).then(({ stdout }) => parseSwapUsage(stdout)).catch(() => null),
    run('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']).then(({ stdout }) => pressureLevel(stdout)).catch(() => null),
  ]);
  return { ...system, swapUsedMB: swap?.usedMB ?? null, pressure };
}

async function footprint(pids, owners, scratch) {
  if (process.platform !== 'darwin') return null;
  const file = join(scratch, `footprint-${Date.now()}.json`);
  try {
    await run('footprint', ['-j', file, '-f', 'bytes', '--noCategories', ...pids.map(String)], { maxBuffer: 16 * 1024 * 1024 });
    return footprintByRole(JSON.parse(await readFile(file, 'utf8')), owners);
  } catch (error) {
    console.error('Auto MCT benchmark could not read footprint:', error.message);
    return null;
  } finally {
    await rm(file, { force: true });
  }
}

export function createBenchmark(configPath) {
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  // Before ready and before the single-instance lock, so nothing touches the user's own profile.
  mkdirSync(config.userData, { recursive: true });
  app.setPath('userData', config.userData);
  writeFileSync(join(config.userData, 'accounts.json'), JSON.stringify(config.accounts));
  const scratch = join(config.userData, '..');
  let connections;

  // Each account's partition answers the game page with the placeholder and refuses every other request.
  async function ready() {
    connections = await startConnectionServer();
    const gameOrigin = new URL(GAME_URL).origin;
    for (const { id } of config.accounts) {
      const partition = session.fromPartition(`persist:${id}`);
      partition.protocol.handle('https', (request) => {
        if (!isGamePage(request.url) || new URL(request.url).origin !== gameOrigin) return new Response(null, { status: 404 });
        const client = { continuity: null, combat: config.targetMode }[config.scenario];
        return new Response(placeholderPage(id, connections.port, client), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
      partition.protocol.handle('http', () => new Response(null, { status: 404 }));
    }
  }

  // context: { window, accountViews, select, panel, postToHost } from main.
  async function measure(context) {
    const { window, accountViews, select, panel, postToHost } = context;
    const ids = [...accountViews.keys()];
    const owners = () => {
      const map = new Map();
      for (const { game } of accountViews.values()) map.set(game.webContents.getOSProcessId(), 'game');
      map.set(panel.webContents.getOSProcessId(), 'panel');
      return map;
    };
    const readHeartbeat = async (id) => {
      const value = await accountViews.get(id).game.webContents.executeJavaScript(HEARTBEAT_READ, true);
      return value && { ...value, at: performance.now() };
    };
    const readAllHeartbeats = async () => Object.fromEntries(await Promise.all(ids.map(async id => [id, await readHeartbeat(id)])));

    async function waitForLoad() {
      const deadline = Date.now() + LOAD_TIMEOUT_MS;
      for (;;) {
        const views = [...accountViews.values()];
        const loaded = !panel.webContents.isLoading() && panel.webContents.getURL() === PANEL_URL
          && views.every(({ game }) => !game.webContents.isLoading() && isGamePage(game.webContents.getURL()));
        const connected = loaded && ids.every(id => connections.events.some(event => event.type === 'open' && event.account === id));
        const shown = connected && await panel.webContents.executeJavaScript(SHOWN_ACCOUNT, true);
        if (shown && Object.values(await readAllHeartbeats()).every(Boolean)) return;
        if (Date.now() > deadline) throw new Error('Not every game and panel document loaded in time');
        await sleep(100);
      }
    }

    function documents() {
      const counts = { game: new Map(), panel: new Map() };
      for (const contents of webContents.getAllWebContents()) {
        const url = contents.getURL();
        const role = isGamePage(url) ? 'game' : url.startsWith('mct://panel/') ? 'panel' : null;
        if (role && !contents.isLoading()) counts[role].set(contents.id, contents.getOSProcessId());
      }
      const describe = map => ({ count: map.size, pids: new Set(map.values()).size });
      return { game: describe(counts.game), panel: describe(counts.panel) };
    }

    async function sample() {
      const metrics = app.getAppMetrics();
      const roles = owners();
      const [footprintMB, system] = await Promise.all([footprint(metrics.map(entry => entry.pid), roles, scratch), systemMemory()]);
      return {
        atSeconds: Math.round(process.uptime() * 10) / 10,
        workingSetMB: groupByRole(metrics, roles, entry => (entry.memory?.workingSetSize == null ? null : entry.memory.workingSetSize * 1024)),
        footprintMB,
        privateMB: groupByRole(metrics, roles, entry => (entry.memory?.privateBytes == null ? null : entry.memory.privateBytes * 1024)),
        system,
      };
    }

    const cpuSeconds = () => app.getAppMetrics().reduce((sum, entry) => sum + (entry.cpu?.cumulativeCPUUsage ?? 0), 0);

    // Selects an account and times until the panel shows that account's data and has drawn, with only its game
    // shown. `shownMs` is the part until the data was on the page, before waiting for the panel's next frame.
    async function switchTo(id) {
      const started = performance.now();
      select(id);
      let probe;
      try {
        probe = await withTimeout(panel.webContents.executeJavaScript(panelProbe(id), true), FRAME_TIMEOUT_MS + 1000);
      } catch {
        probe = null;
      }
      if (!probe) return { timedOut: true };
      const ms = performance.now() - started;
      const correct = probe.state === 'visible' && panel.getVisible()
        && [...accountViews].every(([other, views]) => views.game.getVisible() === (other === id));
      return { ms, shownMs: Math.max(0, ms - probe.frameMs), correct };
    }

    async function switching(count, gapMs) {
      const result = { latenciesMs: [], shownMs: [], wrong: 0, timedOut: 0 };
      if (ids.length < 2) return result;
      for (let index = 0; index < count; index++) {
        const outcome = await switchTo(ids[(index + 1) % ids.length]);
        if (outcome.timedOut) result.timedOut++;
        else {
          result.latenciesMs.push(Math.round(outcome.ms * 10) / 10);
          result.shownMs.push(Math.round(outcome.shownMs * 10) / 10);
          if (!outcome.correct) result.wrong++;
        }
        await sleep(gapMs);
      }
      return result;
    }

    const readTraining = async () => Object.fromEntries(await Promise.all(ids.map(async id => [
      id, await accountViews.get(id).game.webContents.executeJavaScript(TRAINING_READ, true).catch(() => null),
    ])));

    // Watches the Tự Đánh status checks the session host sends each game page through main: how many, the bytes
    // main got from the host and sent to the page (they differ only with `small`), the reply's JSON bytes, and
    // the round trip from main to the page and back.
    function watchStatusChecks(small = false) {
      const checks = Object.fromEntries(ids.map(id => [id, { count: 0, receivedBytes: 0, sentBytes: 0, replyBytes: 0, roundTripsMs: [] }]));
      for (const id of ids) {
        const contents = accountViews.get(id).game.webContents;
        const run = contents.executeJavaScript.bind(contents);
        contents.executeJavaScript = (code, ...rest) => {
          if (!isStatusCheck(code)) return run(code, ...rest);
          const entry = checks[id];
          const sent = small ? smallStatusCheck(code) : code;
          entry.count++;
          entry.receivedBytes += Buffer.byteLength(code);
          entry.sentBytes += Buffer.byteLength(sent);
          const started = performance.now();
          return run(sent, ...rest).then((result) => {
            entry.roundTripsMs.push(Math.round((performance.now() - started) * 100) / 100);
            entry.replyBytes += Buffer.byteLength(JSON.stringify(result) ?? '');
            return result;
          });
        };
      }
      return checks;
    }

    // Starts Tự Đánh on every account through the session host, as a panel command would, and waits until each
    // page's run is active.
    async function startTraining(settings = TRAINING_SETTINGS) {
      for (const id of ids) postToHost({ type: 'command', accountId: id, id: 0, session: 'training', action: 'start', args: [settings] });
      const deadline = Date.now() + LOAD_TIMEOUT_MS;
      for (;;) {
        const active = await readTraining();
        if (ids.every(id => active[id])) return;
        if (Date.now() > deadline) throw new Error(`Tự Đánh did not start on every account: ${JSON.stringify(active)}`);
        await sleep(100);
      }
    }

    // Crashes the panel's renderer, which must stop every account's Tự Đánh. Returns how long that took.
    async function losePanel() {
      const started = performance.now();
      panel.webContents.forcefullyCrashRenderer();
      for (;;) {
        const active = await readTraining();
        if (ids.every(id => active[id] === false)) return { stoppedAll: true, ms: Math.round(performance.now() - started), active };
        if (performance.now() - started > PANEL_LOSS_TIMEOUT_MS) return { stoppedAll: false, ms: null, active };
        await sleep(100);
      }
    }

    async function continuity() {
      const before = Object.fromEntries(ids.map(id => [id, accountViews.get(id).documents.current()]));
      const panelLoadCount = { value: 0 };
      const countPanelLoad = () => { panelLoadCount.value++; };
      panel.webContents.on('did-navigate', countPanelLoad);
      const eventsBefore = connections.events.length;
      const statusChecks = watchStatusChecks();
      const statusCounts = () => Object.fromEntries(ids.map(id => [id, statusChecks[id].count]));
      await startTraining();
      const firstReads = await readAllHeartbeats();
      const phases = [];
      let reads = firstReads;
      let checks = statusCounts();
      const phase = async (name, durationMs, body) => {
        const started = performance.now();
        await body(durationMs);
        await sleep(Math.max(0, durationMs - (performance.now() - started)));
        const next = await readAllHeartbeats();
        const accounts = Object.fromEntries(ids.map(id => [id, {
          ...heartbeatProgress(reads[id], next[id]),
          statusChecks: statusChecks[id].count - checks[id],
        }]));
        phases.push({ name, durationMs: Math.round(performance.now() - started), accounts });
        reads = next;
        checks = statusCounts();
      };
      const { steadyMs, switchingMs, minimizedMs, restoredMs } = config.phases;
      select(ids[0]);
      await phase('Steady, first account shown', steadyMs, async () => {});
      let switches;
      await phase(`Switching every ${CONTINUITY_SWITCH_EVERY_MS} ms`, switchingMs, async (durationMs) => {
        switches = await switching(Math.floor(durationMs / CONTINUITY_SWITCH_EVERY_MS), CONTINUITY_SWITCH_EVERY_MS);
      });
      await phase('Minimized', minimizedMs, async () => window.minimize());
      await phase('Restored', restoredMs, async () => window.restore());
      const trainingAfter = await readTraining();
      panel.webContents.off('did-navigate', countPanelLoad);
      const events = connections.events.slice(eventsBefore);
      const pages = ids.map((id) => {
        const connectionsOf = type => events.filter(event => event.account === id && event.type === type).length;
        const documentAfter = accountViews.get(id).documents.current();
        const pageTokenKept = firstReads[id].doc === reads[id].doc;
        const counts = { opens: connectionsOf('open'), closes: connectionsOf('close') };
        return {
          id,
          documentBefore: before[id],
          documentAfter,
          pageTokenKept,
          connections: counts,
          replaced: before[id] !== documentAfter || !pageTokenKept || counts.opens > 0 || counts.closes > 0,
        };
      });
      const panelLoss = await losePanel();
      return { phases, pages, panelLoads: panelLoadCount.value, switching: switches, trainingAfter, panelLoss };
    }

    // Cumulative CPU seconds of every app process, by role: game, panel, the session host, main, GPU, and other.
    function cpuByRole() {
      const roles = owners();
      const seconds = { total: 0, game: 0, panel: 0, host: 0, main: 0, gpu: 0, other: 0 };
      for (const entry of app.getAppMetrics()) {
        const role = roles.get(entry.pid) ?? (entry.type === 'Browser' ? 'main' : entry.type === 'GPU' ? 'gpu'
          : entry.type === 'Utility' && entry.name === HOST_PROCESS ? 'host' : 'other');
        const used = entry.cpu?.cumulativeCPUUsage ?? 0;
        seconds[role] += used;
        seconds.total += used;
      }
      return seconds;
    }

    const readCombat = async () => Object.fromEntries(await Promise.all(ids.map(async id => [
      id, await accountViews.get(id).game.webContents.executeJavaScript(COMBAT_READ, true),
    ])));
    const copyChecks = checks => Object.fromEntries(ids.map(id => [id, { ...checks[id], roundTripsMs: checks[id].roundTripsMs.length }]));

    // Tự Đánh on every account against the combat sequence, with the first account shown and the rest hidden,
    // then switching, then minimized. Per phase: CPU by role, status checks, each page's steps and casts, and
    // memory at the end.
    async function combatLoad() {
      const statusChecks = watchStatusChecks(config.statusPath === 'small');
      select(ids[0]);
      await startTraining({ ...TRAINING_SETTINGS, targetMode: config.targetMode });
      const phases = [];
      const phase = async (name, body) => {
        const pagesBefore = await readCombat();
        const checksBefore = copyChecks(statusChecks);
        const cpuBefore = cpuByRole();
        const started = performance.now();
        await body(config.combatPhaseMs);
        await sleep(Math.max(0, config.combatPhaseMs - (performance.now() - started)));
        const cpuAfter = cpuByRole();
        const seconds = (performance.now() - started) / 1000;
        const pagesAfter = await readCombat();
        const accounts = Object.fromEntries(ids.map((id) => {
          const before = checksBefore[id];
          const after = statusChecks[id];
          const { steps, casts } = pagesAfter[id];
          return [id, {
            status: {
              count: after.count - before.count,
              receivedBytes: after.receivedBytes - before.receivedBytes,
              sentBytes: after.sentBytes - before.sentBytes,
              replyBytes: after.replyBytes - before.replyBytes,
              roundTripsMs: after.roundTripsMs.slice(before.roundTripsMs),
            },
            // From the last step before the phase, so the gap into the phase counts too.
            steps: stepGaps(steps.slice(Math.max(0, pagesBefore[id].steps.length - 1)), TICK_MS),
            casts: casts.slice(pagesBefore[id].casts.length).map(cast => ({ by: cast.by, ms: Math.round((cast.at - cast.eligibleAt) * 100) / 100 })),
          }];
        }));
        phases.push({ name, seconds: Math.round(seconds * 10) / 10, cpu: cpuShare(cpuBefore, cpuAfter, seconds), accounts, memory: await sample() });
      };
      await phase('Steady, first account shown', async () => {});
      await phase(`Switching every ${CONTINUITY_SWITCH_EVERY_MS} ms`, async durationMs => switching(Math.floor(durationMs / CONTINUITY_SWITCH_EVERY_MS), CONTINUITY_SWITCH_EVERY_MS));
      await phase('Minimized', async () => window.minimize());
      return { targetMode: config.targetMode, statusPath: config.statusPath, phases, trainingAfter: await readTraining() };
    }

    await waitForLoad();
    const startupSeconds = Math.round(process.uptime() * 10) / 10;
    const startup = await sample();
    const cpuStart = { seconds: cpuSeconds(), at: performance.now() };
    await sleep(config.settleSeconds * 1000);
    const cpuEnd = { seconds: cpuSeconds(), at: performance.now() };
    const settled = await sample();
    const share = (cpuEnd.seconds - cpuStart.seconds) / ((cpuEnd.at - cpuStart.at) / 1000) * 100;
    const result = {
      versions: { app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome },
      accounts: ids.length,
      startupSeconds,
      documents: documents(),
      startup,
      settled,
      cpu: { percentOfOneCore: Math.round(share * 10) / 10, percentOfAllCores: Math.round(share / cpus().length * 10) / 10 },
    };
    if (config.scenario === 'capacity') {
      // Repeated rounds of selections, with documents and memory read after each, show whether switching accumulates.
      result.switching = { latenciesMs: [], shownMs: [], wrong: 0, timedOut: 0 };
      result.afterSwitching = [];
      for (let round = 1; round <= config.rounds; round++) {
        const outcome = await switching(config.switches, CAPACITY_SWITCH_GAP_MS);
        result.switching.latenciesMs.push(...outcome.latenciesMs);
        result.switching.shownMs.push(...outcome.shownMs);
        result.switching.wrong += outcome.wrong;
        result.switching.timedOut += outcome.timedOut;
        result.afterSwitching.push({ switches: round * config.switches, documents: documents(), ...await sample() });
      }
    } else if (config.scenario === 'combat') {
      result.combat = await combatLoad();
    } else {
      result.continuity = await continuity();
      result.switching = result.continuity.switching;
    }
    return result;
  }

  async function start(context) {
    let result;
    try {
      result = await measure(context);
    } catch (error) {
      result = { error: String(error?.message ?? error) };
    }
    await writeFile(config.resultPath, JSON.stringify(result, null, 2));
    app.exit(result.error ? 1 : 0);
  }

  return { ready, start };
}
