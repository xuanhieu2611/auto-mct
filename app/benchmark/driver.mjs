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
// Resolves in the panel once it is visible and has drawn a frame.
const FRAME_PROBE = 'new Promise(resolve => requestAnimationFrame(() => setTimeout(() => resolve(document.visibilityState))))';
const HEARTBEAT_READ = 'globalThis.mctBenchmark ? { doc: mctBenchmark.doc, ticks: mctBenchmark.ticks } : null';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error('timeout'); })]);

// The placeholder game page: a heartbeat at Tự Đánh's step and one test connection, standing in for the game's own.
function placeholderPage(accountId, port) {
  return `<!doctype html><meta charset="utf-8"><title>Benchmark game</title>
<body style="background:#223;color:#ccd;font:16px sans-serif">Benchmark placeholder for ${accountId}
<script>
const state = { doc: crypto.randomUUID(), ticks: 0 };
globalThis.mctBenchmark = state;
setInterval(() => { state.ticks++; }, 80);
new WebSocket('ws://127.0.0.1:${port}/?account=${encodeURIComponent(accountId)}&doc=' + state.doc);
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
        return new Response(placeholderPage(id, connections.port), { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
      partition.protocol.handle('http', () => new Response(null, { status: 404 }));
    }
  }

  // context: { window, accountViews, select } from main.
  async function measure(context) {
    const { window, accountViews, select } = context;
    const ids = [...accountViews.keys()];
    const owners = () => {
      const map = new Map();
      for (const { game, panel } of accountViews.values()) {
        map.set(game.webContents.getOSProcessId(), 'game');
        map.set(panel.webContents.getOSProcessId(), 'panel');
      }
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
        const loaded = views.every(({ game, panel }) => !game.webContents.isLoading() && !panel.webContents.isLoading()
          && isGamePage(game.webContents.getURL()) && panel.webContents.getURL() === PANEL_URL);
        const connected = loaded && ids.every(id => connections.events.some(event => event.type === 'open' && event.account === id));
        if (connected && Object.values(await readAllHeartbeats()).every(Boolean)) return;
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

    // Selects an account and times until its own panel is visible and has drawn.
    async function switchTo(id) {
      const panel = accountViews.get(id).panel;
      const started = performance.now();
      select(id);
      let state;
      try {
        state = await withTimeout(panel.webContents.executeJavaScript(FRAME_PROBE, true), FRAME_TIMEOUT_MS);
      } catch {
        return { timedOut: true };
      }
      const ms = performance.now() - started;
      const correct = state === 'visible' && [...accountViews].every(([other, views]) => views.panel.getVisible() === (other === id));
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

    async function continuity() {
      const before = Object.fromEntries(ids.map(id => [id, accountViews.get(id).documents.current()]));
      const panelLoadCount = { value: 0 };
      const countPanelLoad = () => { panelLoadCount.value++; };
      for (const { panel } of accountViews.values()) panel.webContents.on('did-navigate', countPanelLoad);
      const eventsBefore = connections.events.length;
      const firstReads = await readAllHeartbeats();
      const phases = [];
      let reads = firstReads;
      const phase = async (name, durationMs, body) => {
        const started = performance.now();
        await body(durationMs);
        await sleep(Math.max(0, durationMs - (performance.now() - started)));
        const next = await readAllHeartbeats();
        const accounts = Object.fromEntries(ids.map(id => [id, heartbeatProgress(reads[id], next[id])]));
        phases.push({ name, durationMs: Math.round(performance.now() - started), accounts });
        reads = next;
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
      for (const { panel } of accountViews.values()) panel.webContents.off('did-navigate', countPanelLoad);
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
      return { phases, pages, panelLoads: panelLoadCount.value, switching: switches };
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
    if (config.scenario === 'capacity') result.switching = await switching(config.switches, CAPACITY_SWITCH_GAP_MS);
    else {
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
