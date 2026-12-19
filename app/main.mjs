// The desktop app: one window, a tab strip, and per account a game view with its own login storage
// and the extension's side panel beside it.
import { app, BaseWindow, dialog, ipcMain, powerSaveBlocker, protocol, session, shell, WebContentsView } from 'electron';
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
// Per account: { game, panel, documents, ports, storage }.
const accountViews = new Map();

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
  // A new page, including a reload, is a new document for the panel's scripts, and it ends the old page's ports.
  contents.on('did-navigate', () => {
    views.documents.navigated();
    views.ports.pageGone();
  });
  contents.on('render-process-gone', () => views.ports.pageGone());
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
  // A reload, from the app menu for one, ends the panel's ports as closing it does in Chrome.
  contents.on('did-navigate', () => views.ports.panelGone());
  contents.on('render-process-gone', () => views.ports.panelGone());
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
    toPanel: (...message) => sendTo(views.panel, ...message),
    toGame: (...message) => sendTo(views.game, ...message),
  });
  accountViews.set(account.id, views);
}

// Closing the pages ends their routines as closing the panel or game tab does in Chrome.
function closeAccountViews(id) {
  const views = accountViews.get(id);
  accountViews.delete(id);
  for (const view of [views.game, views.panel]) {
    window.contentView.removeChildView(view);
    view.webContents.close();
  }
  return views;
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

handlePanel('panel:url', views => views.game.webContents.getURL());
// Runs the stand-in's code in the game page's main world, only in the document the panel asked for.
handlePanel('panel:run', async (views, { code, documentId }) => {
  const current = views.documents.claim(documentId);
  const result = await views.game.webContents.executeJavaScript(code, true);
  return { documentId: current, result };
});
handlePanel('panel:inject', async (views, { files, documentId }) => {
  const current = views.documents.claim(documentId);
  const result = await injectExtensionScripts(views.game, files);
  return { documentId: current, result };
});
handlePanel('panel:storage-get', (views, area, keys) => storageArea(views, area).get(keys));
// Content scripts see only storage.local, as in Chrome, so only its changes reach the game page.
handlePanel('panel:storage-set', async (views, area, items) => {
  const changes = await storageArea(views, area).set(items);
  if (area === 'local' && Object.keys(changes).length) sendTo(views.game, 'storage:changed', changes, area);
});
onPanel('panel:port-connect', (views, request) => views.ports.connect(request));
onPanel('panel:port-message', (views, portId, message) => views.ports.panelMessage(portId, message));
onPanel('panel:port-disconnect', (views, portId) => views.ports.panelDisconnect(portId));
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
    createWindow();
    setKeepAwake(true);
    startMetrics();
    benchmark?.start({ window, accountViews, select });
  });
}
