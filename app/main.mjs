// The desktop app: one window, a tab strip, and per account a game view with its own login storage
// and the extension's side panel beside it. Every account's routine sessions run in one session host process,
// apart from the panels; main relays between it, the game views, and the panels.
import { app, BaseWindow, dialog, ipcMain, powerSaveBlocker, protocol, session, shell, utilityProcess, WebContentsView } from 'electron';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBenchmark } from './benchmark/driver.mjs';
import { addAccount, loadAccounts, neighborOf, removeAccount, renameAccount, saveAccounts } from './accounts.mjs';
import { createDocumentIds } from './documents.mjs';
import { EXTENSION_WORLD, loadExtensionScripts } from './extension-scripts.mjs';
import { CSV_HEADER, csvLines, metricsFileName, summarize } from './metrics.mjs';
import { GAME_URL, isExternalWebUrl, isGamePage, isGameUrl, newTabTarget } from './navigation.mjs';
import { PANEL_URL, panelResponse } from './panel-files.mjs';
import { createPortRelay } from './ports.mjs';
import { createSessionLink } from './session-link.mjs';
import { createStorageArea } from './storage.mjs';

// Hidden accounts keep full-speed timers. Game views keep backgroundThrottling on, so they still stop drawing.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling,CalculateNativeWinOcclusion');

// A development build started with --mct-benchmark=<config> runs the benchmark in a disposable profile. See
// docs/development.md#desktop-benchmark. Without the switch, or in a packaged app, startup is unchanged.
const BENCHMARK_ARG = '--mct-benchmark=';
const benchmarkConfig = app.isPackaged ? null : process.argv.find(arg => arg.startsWith(BENCHMARK_ARG))?.slice(BENCHMARK_ARG.length);
const benchmark = benchmarkConfig ? createBenchmark(benchmarkConfig) : null;

// Panels load the extension's own files over mct:, so module scripts and fetch work as on a secure origin.
protocol.registerSchemesAsPrivileged([{ scheme: 'mct', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const TAB_STRIP_HEIGHT = 40;
const PANEL_WIDTH = 420;
const METRICS_INTERVAL_MS = 30_000;
const BLANK_TAB_MS = 60_000;
// A session host that stops this soon after starting waits before the next start, so a broken host can't spin.
const HOST_QUICK_EXIT_MS = 10_000;
const HOST_RESTART_DELAY_MS = 5_000;
const here = path => fileURLToPath(new URL(path, import.meta.url));
const locked = { contextIsolation: true, sandbox: true, nodeIntegration: false };
// A packaged app carries the extension's files in its resources folder.
const extensionRoot = app.isPackaged ? join(process.resourcesPath, 'extension') : here('../extension');
const panelRoots = { extension: extensionRoot, appHost: here('host'), panelHost: here('panel/host.mjs') };

let window;
let tabStrip;
let accounts = [];
let selected = null;
let accountsPath;
let saving = Promise.resolve();
let nextTabId = 1;
let memoryMB = null;
let metricsPath;
let metricsWriting = Promise.resolve();
let keepAwakeId = null;
// The extension's broadcast filter content script, read from its own module at start.
let broadcastFilter;
// Per account: { accountId, tabId, game, panel, documents, ports, storage, panelAttached }.
const accountViews = new Map();
// The session host process, and messages for it held until it says it's ready.
let sessionHost = null;
let quitting = false;

function openExternal(url) {
  if (isExternalWebUrl(url)) shell.openExternal(url);
}

// Runs extension files in the game page's extension world, in order, as chrome.scripting.executeScript({ files }) does.
async function injectExtensionScripts(game, files) {
  const scripts = await loadExtensionScripts(extensionRoot, files);
  return game.webContents.executeJavaScriptInIsolatedWorld(EXTENSION_WORLD, scripts);
}

// views: the account's entry, filled in once its panel exists too.
function createGameView(account, views) {
  const view = new WebContentsView({
    webPreferences: { ...locked, partition: `persist:${account.id}`, preload: here('game/preload.cjs') },
  });
  const contents = view.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    const target = newTabTarget(url);
    if (target === 'blank') return { action: 'allow', overrideBrowserWindowOptions: { show: false } };
    if (target === 'game') contents.loadURL(url);
    else openExternal(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', child => followBlankTab(child, contents));
  // The page itself stays on the game. Its frames, such as a login or payment frame, are left alone.
  const keepInGame = (event) => {
    if (!event.isMainFrame || isGameUrl(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  };
  contents.on('will-navigate', keepInGame);
  contents.on('will-redirect', keepInGame);
  // A new page, including a reload, or a crash is a new document for the sessions' scripts: work aimed at the
  // old page is refused, even a reply still on its way, and the old page's ports end.
  const pageGone = () => {
    views.documents.navigated();
    views.ports.pageGone();
  };
  contents.on('did-navigate', pageGone);
  contents.on('render-process-gone', pageGone);
  // Like the extension's registered content script, the broadcast filter goes into every game page once it's parsed.
  contents.on('dom-ready', () => {
    if (!broadcastFilter || !isGamePage(contents.getURL())) return;
    injectExtensionScripts(view, broadcastFilter.js).catch((error) => {
      console.error('Auto MCT could not attach the broadcast filter:', error);
    });
  });
  view.setVisible(false);
  window.contentView.addChildView(view);
  contents.loadURL(GAME_URL);
  return view;
}

// A blank tab stays hidden and never loads a page. Its first navigation goes to the account's game view or
// the system browser instead. The picker closes it itself if the server refuses; otherwise it lasts a minute.
function followBlankTab(child, game) {
  const close = () => {
    if (!child.isDestroyed()) child.destroy();
  };
  const timer = setTimeout(close, BLANK_TAB_MS);
  child.on('closed', () => clearTimeout(timer));
  child.webContents.once('will-navigate', event => {
    event.preventDefault();
    setImmediate(close);
    if (isGamePage(event.url)) game.loadURL(event.url);
    else openExternal(event.url);
  });
}

function createPanelView(tabId, views) {
  const view = new WebContentsView({
    webPreferences: { ...locked, preload: here('panel/preload.cjs'), additionalArguments: [`--mct-tab-id=${tabId}`, `--mct-version=${app.getVersion()}`] },
  });
  const contents = view.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', event => event.preventDefault());
  // A reload, from the app menu for one, or a crash stops the account's routines, as closing the panel does in
  // Chrome. Its sessions stay, so the next panel shows them stopped; nothing starts again by itself.
  const panelGone = () => {
    if (!views.panelAttached) return;
    views.panelAttached = false;
    postToHost({ type: 'panel-gone', accountId: views.accountId });
  };
  contents.on('did-navigate', panelGone);
  contents.on('render-process-gone', panelGone);
  view.setVisible(false);
  window.contentView.addChildView(view);
  contents.loadURL(PANEL_URL);
  return view;
}

// Sends to a view unless it has closed.
function sendTo(view, channel, ...args) {
  if (!view.webContents.isDestroyed()) view.webContents.send(channel, ...args);
}

function createAccountViews(account) {
  const tabId = nextTabId++;
  const views = {
    accountId: account.id,
    tabId,
    panelAttached: false,
    documents: createDocumentIds(account.id),
    storage: {
      local: createStorageArea(join(app.getPath('userData'), 'storage', `${account.id}.json`)),
      session: createStorageArea(),
    },
  };
  views.game = createGameView(account, views);
  views.panel = createPanelView(tabId, views);
  views.ports = createPortRelay({
    documents: views.documents,
    toHost: (...event) => sessionHost?.link.portToHost(account.id, ...event),
    toGame: (...message) => sendTo(views.game, ...message),
  });
  accountViews.set(account.id, views);
  postToHost({ type: 'open', accountId: account.id, tabId });
}

// Closing the pages ends their routines as closing the panel or game tab does in Chrome. Work still aimed at the
// game is refused and its ports end before the host drops the account's sessions.
function closeAccountViews(id) {
  const views = accountViews.get(id);
  accountViews.delete(id);
  views.documents.navigated();
  views.ports.pageGone();
  postToHost({ type: 'close', accountId: id });
  for (const view of [views.game, views.panel]) {
    window.contentView.removeChildView(view);
    view.webContents.close();
  }
  return views;
}

// Main's side of the session host: the trusted game-view calls it may make, each in its own account's view.
const sessionCalls = {
  viewsOf: accountId => accountViews.get(accountId),
  url: views => views.game.webContents.getURL(),
  run: (views, code) => views.game.webContents.executeJavaScript(code, true),
  inject: (views, files) => injectExtensionScripts(views.game, files),
  storage: { get: (views, area, keys) => storageArea(views, area).get(keys), set: setStorage },
  toPanel: (views, message) => sendTo(views.panel, 'session:message', message),
};

function postTo(host, message) {
  if (host.exited) return;
  if (host.ready) host.child.postMessage(message);
  else host.queue.push(message);
}

function postToHost(message) {
  if (sessionHost) postTo(sessionHost, message);
}

// Starts the session host and opens every account in it. If it stops, every account's routines have stopped with
// it: the game pages' ports end, their combat leases run out, and the panels drop any command still waiting.
// A new host starts with every session off, so the panels show them stopped, and nothing starts again by itself.
function startSessionHost() {
  const child = utilityProcess.fork(here('session-host.mjs'), [`--extension-root=${extensionRoot}`, `--version=${app.getVersion()}`], {
    serviceName: 'Auto MCT sessions',
  });
  const host = { child, ready: false, exited: false, queue: [], startedAt: Date.now() };
  host.link = createSessionLink({ ...sessionCalls, post: message => postTo(host, message) });
  sessionHost = host;
  child.on('message', (message) => {
    if (sessionHost !== host) return;
    if (message?.type !== 'ready') {
      host.link.receive(message);
      return;
    }
    host.ready = true;
    for (const queued of host.queue.splice(0)) child.postMessage(queued);
  });
  child.on('exit', (code) => {
    host.exited = true;
    if (sessionHost !== host) return;
    sessionHost = null;
    if (quitting) return;
    console.error(`Auto MCT's session host stopped with code ${code}. Every routine has stopped.`);
    for (const views of accountViews.values()) {
      views.ports.hostGone();
      sendTo(views.panel, 'session:message', { type: 'host-gone' });
    }
    setTimeout(() => {
      if (quitting || sessionHost) return;
      startSessionHost();
      for (const views of accountViews.values()) postToHost({ type: 'open', accountId: views.accountId, tabId: views.tabId });
    }, Date.now() - host.startedAt < HOST_QUICK_EXIT_MS ? HOST_RESTART_DELAY_MS : 0);
  });
}

function layout() {
  const [width, height] = window.getContentSize();
  tabStrip.setBounds({ x: 0, y: 0, width, height: TAB_STRIP_HEIGHT });
  const contentHeight = Math.max(0, height - TAB_STRIP_HEIGHT);
  const gameWidth = Math.max(0, width - PANEL_WIDTH);
  for (const { game, panel } of accountViews.values()) {
    game.setBounds({ x: 0, y: TAB_STRIP_HEIGHT, width: gameWidth, height: contentHeight });
    panel.setBounds({ x: gameWidth, y: TAB_STRIP_HEIGHT, width: width - gameWidth, height: contentHeight });
  }
}

function state() {
  return { accounts, selected, memoryMB, keepAwake: keepAwakeId !== null };
}

function sendState() {
  tabStrip.webContents.send('tabs:state', state());
}

function select(id) {
  if (!accountViews.has(id)) return;
  selected = id;
  for (const [accountId, { game, panel }] of accountViews) {
    game.setVisible(accountId === id);
    panel.setVisible(accountId === id);
  }
  sendState();
}

function save() {
  const snapshot = accounts;
  saving = saving.then(() => saveAccounts(accountsPath, snapshot)).catch((error) => {
    dialog.showErrorBox('Auto MCT could not save the account list', String(error?.message ?? error));
  });
  return saving;
}

// Only the tab strip may call these.
function handle(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== tabStrip.webContents) throw new Error('Unknown sender');
    return listener(...args);
  });
}

handle('tabs:state', () => state());
handle('tabs:add', async () => {
  const added = addAccount(accounts);
  accounts = added.accounts;
  createAccountViews(added.account);
  layout();
  select(added.account.id);
  await save();
});
handle('tabs:select', (id) => select(id));
handle('tabs:rename', async (id, label) => {
  accounts = renameAccount(accounts, id, label);
  sendState();
  await save();
});
// Asks first, because the account's login and panel settings in the app go with it. The game account itself stays.
handle('tabs:remove', async (id) => {
  const account = accounts.find(entry => entry.id === id);
  if (!account) return;
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    buttons: ['Remove', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: `Remove ${account.label}?`,
    detail: 'Its tab closes and any routine running there stops. Auto MCT forgets its login and its panel settings, so adding it again means logging in again. The game account itself is not changed.',
  });
  if (response !== 0 || !accountViews.has(id)) return;
  const next = selected === id ? neighborOf(accounts, id) : selected;
  accounts = removeAccount(accounts, id);
  const { storage } = closeAccountViews(id);
  if (next) select(next);
  else {
    selected = null;
    sendState();
  }
  await save();
  // The list is saved first, so a failed clear leaves unused data behind rather than a half-removed account.
  try {
    const partition = session.fromPartition(`persist:${id}`);
    await Promise.all([partition.clearStorageData(), partition.clearCache(), storage.local.remove()]);
  } catch (error) {
    console.error(`Auto MCT could not delete the data of account ${id}:`, error);
  }
});
handle('tabs:keep-awake', (on) => {
  setKeepAwake(on);
  sendState();
});

// Keeps the computer from going to sleep while the app runs, though the screen may still turn off. The tab strip can release it.
function setKeepAwake(on) {
  if (on && keepAwakeId === null) keepAwakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (!on && keepAwakeId !== null) {
    powerSaveBlocker.stop(keepAwakeId);
    keepAwakeId = null;
  }
}

// Every account's game and panel processes, by pid, so the metrics can name them.
function processOwners() {
  const owners = new Map();
  for (const [accountId, { game, panel }] of accountViews) {
    for (const [role, view] of [['game', game], ['panel', panel]]) {
      const pid = view.webContents.getOSProcessId();
      if (pid) owners.set(pid, { accountId, role });
    }
  }
  return owners;
}

function recordMetrics() {
  const summary = summarize(app.getAppMetrics(), processOwners());
  memoryMB = summary.total.memoryMB;
  sendState();
  const lines = csvLines(new Date(), summary);
  metricsWriting = metricsWriting.then(() => appendFile(metricsPath, lines)).catch((error) => {
    console.error('Auto MCT could not write metrics:', error);
  });
}

// A new CSV per run in userData/metrics, named by its start time. A failed write is logged and the run goes on.
function startMetrics() {
  const dir = join(app.getPath('userData'), 'metrics');
  metricsPath = join(dir, metricsFileName(new Date()));
  metricsWriting = mkdir(dir, { recursive: true }).then(() => appendFile(metricsPath, CSV_HEADER)).catch((error) => {
    console.error('Auto MCT could not start the metrics file:', error);
  });
  const timer = setInterval(recordMetrics, METRICS_INTERVAL_MS);
  window.on('closed', () => clearInterval(timer));
}

// Only an account's own panel or game page may call these, and main picks the account from the sender.
const viewsOf = (role, sender) => [...accountViews.values()].find(entry => entry[role].webContents === sender);

function handleFrom(role, channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    const views = viewsOf(role, event.sender);
    if (!views) throw new Error('Unknown sender');
    return listener(views, ...args);
  });
}
const handlePanel = (channel, listener) => handleFrom('panel', channel, listener);

// Sent rather than invoked, so a port's messages keep their order. Unknown senders are ignored.
function onPanel(channel, listener) {
  ipcMain.on(channel, (event, ...args) => {
    const views = viewsOf('panel', event.sender);
    if (views) listener(views, ...args);
  });
}

// From the game preload, which only the extension world can use; the game's own scripts can't reach it.
function onGame(channel, listener) {
  ipcMain.on(channel, (event, ...args) => {
    const views = viewsOf('game', event.sender);
    if (views) listener(views, ...args);
  });
}

function storageArea(views, area) {
  if (area !== 'local' && area !== 'session') throw new Error(`Unknown storage area ${area}`);
  return views.storage[area];
}

// Content scripts see only storage.local, as in Chrome, so only its changes reach the game page.
async function setStorage(views, area, items) {
  const changes = await storageArea(views, area).set(items);
  if (area === 'local' && Object.keys(changes).length) sendTo(views.game, 'storage:changed', changes, area);
}

handlePanel('panel:storage-get', (views, area, keys) => storageArea(views, area).get(keys));
handlePanel('panel:storage-set', (views, area, items) => setStorage(views, area, items));
// A panel shows its own account's sessions and sends them plain commands; the host checks each one.
onPanel('panel:session-attach', (views) => {
  views.panelAttached = true;
  postToHost({ type: 'attach', accountId: views.accountId });
});
onPanel('panel:session-command', (views, { id, session: name, action, args } = {}) => {
  if (!Number.isSafeInteger(id) || typeof name !== 'string' || typeof action !== 'string' || !Array.isArray(args)) return;
  postToHost({ type: 'command', accountId: views.accountId, id, session: name, action, args });
});
onGame('game:port-message', (views, portId, message) => views.ports.gameMessage(portId, message));
onGame('game:port-disconnect', (views, portId) => views.ports.gameDisconnect(portId));
onGame('game:port-refuse', (views, portId) => views.ports.gameRefused(portId));
handleFrom('game', 'game:storage-get', (views, keys) => views.storage.local.get(keys == null ? null : Array.from(keys, String)));

function createWindow() {
  window = new BaseWindow({ width: 1400, height: 900, minWidth: 800, minHeight: 500, title: 'Auto MCT', backgroundColor: '#15171c' });
  tabStrip = new WebContentsView({ webPreferences: { ...locked, preload: here('ui/preload.cjs') } });
  tabStrip.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  tabStrip.webContents.on('will-navigate', event => event.preventDefault());
  window.contentView.addChildView(tabStrip);
  tabStrip.webContents.loadFile(here('ui/tabs.html'));
  for (const account of accounts) createAccountViews(account);
  layout();
  if (accounts.length) select(accounts[0].id);
  window.on('resize', layout);
  window.on('closed', () => app.quit());
}

app.on('before-quit', () => { quitting = true; });

// Two copies would share every account's storage, so a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    protocol.handle('mct', request => panelResponse(request, panelRoots));
    ({ BROADCAST_FILTER: broadcastFilter } = await import(pathToFileURL(join(extensionRoot, 'game/broadcast-filter.mjs')).href));
    accountsPath = join(app.getPath('userData'), 'accounts.json');
    try {
      accounts = await loadAccounts(accountsPath);
    } catch (error) {
      dialog.showErrorBox('Auto MCT could not read the account list', `${accountsPath}\n\n${error?.message ?? error}`);
      app.quit();
      return;
    }
    await benchmark?.ready();
    startSessionHost();
    createWindow();
    setKeepAwake(true);
    startMetrics();
    benchmark?.start({ window, accountViews, select });
  });
}
