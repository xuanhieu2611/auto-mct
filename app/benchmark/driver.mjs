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
import { footprintByRole, groupByRole, heartbeatProgress, parseSwapUsage, pressureLevel } from './report.mjs';

const run = promisify(execFile);
const LOAD_TIMEOUT_MS = 180_000;
const FRAME_TIMEOUT_MS = 5_000;
const CAPACITY_SWITCH_GAP_MS = 250;
const CONTINUITY_SWITCH_EVERY_MS = 500;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PANEL_LOSS_TIMEOUT_MS = 10_000;
// Resolves in the panel once it shows `accountId`'s data and has drawn a frame, or with null after the timeout.
const panelProbe = accountId => `new Promise((resolve) => {
  const deadline = performance.now() + ${FRAME_TIMEOUT_MS};
  const check = () => {
    if (document.body.dataset.account === ${JSON.stringify(accountId)} && !document.body.hidden) {
      requestAnimationFrame(() => setTimeout(() => resolve(document.visibilityState)));
    } else if (performance.now() > deadline) resolve(null);
    else requestAnimationFrame(check);
  };
  check();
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error('timeout'); })]);

// Just enough of a game client for Tự Đánh to start and keep looking for monsters on an empty map: a character
// with one attack skill, connected, standing still. Nothing in it can be hit, so Tự Đánh never casts.
const FAKE_CLIENT = `
const player = { tx: 50, ty: 50, hp: 100, maxHp: 100 };
const game = {
  nowMs: performance.now(), sceneId: 1, self: { id: 7 }, canAct: true, auto: { state: { isStart: false } },
  buffStore: { selfId: 7, own: [] }, skills: { model: { mp: 100 } },
  skillBar: { bar: [{ known: { def: { id: 1, name: 'Skill', mode: 1, flags: 0, range: 4 }, mpCost: 1, cdEnd: 0, sentAt: -1e9 } }], pending: () => false, cast: () => false },
  setTarget() {}, canAttack: () => false, findRoute: () => null, startRoute() {}, haltHere() {},
};
const listeners = new Map();
window.vlcm = {
  game, socket: { open: true },
  scene: { main: player, list: [], chars: new Map(), target: null, grid: { nearestWalkable: (tx, ty) => [tx, ty] }, pins: new Map([['team', []]]) },
  bus: { on: (name, fn) => listeners.set(name, fn), off: (name) => listeners.delete(name) },
};
setInterval(() => { game.nowMs = performance.now(); }, 20);
`;

// The placeholder game page: a heartbeat at Tự Đánh's step and one test connection, standing in for the game's own,
// and for the continuity fixture a stand-in client that Tự Đánh can run on.
function placeholderPage(accountId, port, withClient) {
  return `<!doctype html><meta charset="utf-8"><title>Benchmark game</title>
${withClient ? `<script src="${CLIENT_SCRIPT}" defer></script>` : ''}
<body style="background:#223;color:#ccd;font:16px sans-serif">Benchmark placeholder for ${accountId}
<script>
const state = { doc: crypto.randomUUID(), ticks: 0 };
globalThis.mctBenchmark = state;
setInterval(() => { state.ticks++; }, 80);
new WebSocket('ws://127.0.0.1:${port}/?account=${encodeURIComponent(accountId)}&doc=' + state.doc);
${withClient ? FAKE_CLIENT : ''}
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
        return new Response(placeholderPage(id, connections.port, config.scenario === 'continuity'), { headers: { 'content-type': 'text/html; charset=utf-8' } });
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

    // Selects an account and times until the panel shows that account's data and has drawn, with only its game shown.
    async function switchTo(id) {
      const started = performance.now();
      select(id);
      let state;
      try {
        state = await withTimeout(panel.webContents.executeJavaScript(panelProbe(id), true), FRAME_TIMEOUT_MS + 1000);
      } catch {
        state = null;
      }
      if (!state) return { timedOut: true };
      const ms = performance.now() - started;
      const correct = state === 'visible' && panel.getVisible()
        && [...accountViews].every(([other, views]) => views.game.getVisible() === (other === id));
      return { ms, correct };
    }

    async function switching(count, gapMs) {
      const result = { latenciesMs: [], wrong: 0, timedOut: 0 };
      if (ids.length < 2) return result;
      for (let index = 0; index < count; index++) {
        const outcome = await switchTo(ids[(index + 1) % ids.length]);
        if (outcome.timedOut) result.timedOut++;
        else {
          result.latenciesMs.push(Math.round(outcome.ms * 10) / 10);
          if (!outcome.correct) result.wrong++;
        }
        await sleep(gapMs);
      }
      return result;
    }

    const readTraining = async () => Object.fromEntries(await Promise.all(ids.map(async id => [
      id, await accountViews.get(id).game.webContents.executeJavaScript(TRAINING_READ, true).catch(() => null),
    ])));

    // Counts the Tự Đánh status checks the session host sends each game page, by watching main's script runs.
    function countStatusChecks() {
      const counts = Object.fromEntries(ids.map(id => [id, 0]));
      for (const id of ids) {
        const contents = accountViews.get(id).game.webContents;
        const run = contents.executeJavaScript.bind(contents);
        contents.executeJavaScript = (code, ...rest) => {
          if (typeof code === 'string' && code.startsWith('(function combatPage(') && code.includes(')(...["status",')) counts[id]++;
          return run(code, ...rest);
        };
      }
      return counts;
    }

    // Starts Tự Đánh on every account through the session host, as a panel command would, and waits until each
    // page's run is active.
    async function startTraining() {
      for (const id of ids) postToHost({ type: 'command', accountId: id, id: 0, session: 'training', action: 'start', args: [TRAINING_SETTINGS] });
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
      const statusChecks = countStatusChecks();
      await startTraining();
      const firstReads = await readAllHeartbeats();
      const phases = [];
      let reads = firstReads;
      let checks = { ...statusChecks };
      const phase = async (name, durationMs, body) => {
        const started = performance.now();
        await body(durationMs);
        await sleep(Math.max(0, durationMs - (performance.now() - started)));
        const next = await readAllHeartbeats();
        const accounts = Object.fromEntries(ids.map(id => [id, {
          ...heartbeatProgress(reads[id], next[id]),
          statusChecks: statusChecks[id] - checks[id],
        }]));
        phases.push({ name, durationMs: Math.round(performance.now() - started), accounts });
        reads = next;
        checks = { ...statusChecks };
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
      result.switching = { latenciesMs: [], wrong: 0, timedOut: 0 };
      result.afterSwitching = [];
      for (let round = 1; round <= config.rounds; round++) {
        const outcome = await switching(config.switches, CAPACITY_SWITCH_GAP_MS);
        result.switching.latenciesMs.push(...outcome.latenciesMs);
        result.switching.wrong += outcome.wrong;
        result.switching.timedOut += outcome.timedOut;
        result.afterSwitching.push({ switches: round * config.switches, documents: documents(), ...await sample() });
      }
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
