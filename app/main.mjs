// The desktop app: one window, a tab strip, per account a game view with its own login storage, and beside them one
// side panel, the extension's, showing the selected account. Every account's routine sessions run in one session host
// process, apart from the panel; main relays between it, the game views, and the panel.
import { app, BaseWindow, dialog, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, protocol, session, shell, utilityProcess, WebContentsView } from 'electron';
import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBenchmark } from './benchmark/driver.mjs';
import { addAccount, loadAccounts, neighborOf, removeAccount, renameAccount, saveAccounts } from './accounts.mjs';
import { createDocumentIds } from './documents.mjs';
import { EXTENSION_WORLD, loadExtensionScripts } from './extension-scripts.mjs';
import { CSV_HEADER, PAGE_MEMORY, csvLines, metricsFileName, staleMetricsFiles, summarize } from './metrics.mjs';
import { GAME_URL, isExternalWebUrl, isGamePage, isGameUrl, newTabTarget } from './navigation.mjs';
import { PANEL_URL, panelResponse } from './panel-files.mjs';
import { createPanelLink } from './panel-link.mjs';
import { createPortRelay } from './ports.mjs';
import { createSessionLink } from './session-link.mjs';
import { accountFor, shortcutFor } from './shortcuts.mjs';
import { createStorageArea } from './storage.mjs';

// Hidden accounts keep full-speed timers. Game views keep backgroundThrottling on, so they still stop drawing.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling,CalculateNativeWinOcclusion');
// The metrics read each game page's JS heap. Without this, Chromium rounds it and refreshes it only every 20 minutes.
app.commandLine.appendSwitch('enable-precise-memory-info');

// A development build started with --mct-benchmark=<config> runs the benchmark in a disposable profile. See
// docs/development.md#desktop-benchmark. Without the switch, or in a packaged app, startup is unchanged.
const BENCHMARK_ARG = '--mct-benchmark=';
const benchmarkConfig = app.isPackaged ? null : process.argv.find(arg => arg.startsWith(BENCHMARK_ARG))?.slice(BENCHMARK_ARG.length);
const benchmark = benchmarkConfig ? createBenchmark(benchmarkConfig) : null;

// The panel loads the extension's own files over mct:, so module scripts and fetch work as on a secure origin.
protocol.registerSchemesAsPrivileged([{ scheme: 'mct', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const TAB_STRIP_HEIGHT = 40;
const PANEL_WIDTH = 420;
const METRICS_INTERVAL_MS = 30_000;
const PAGE_MEMORY_TIMEOUT_MS = 5_000;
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
// The one side panel, and main's side of it.
let panel;
let panelLink;
// The Phím tắt card's view, while it's open.
let shortcutsCard = null;
// Whether the player wants the panel beside the game. Hiding it only takes it off screen: it stays loaded and
// keeps showing the selected account, and every routine goes on. Each start shows it again.
let panelOpen = true;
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
// Per account: { accountId, tabId, game, documents, ports, storage }.
const accountViews = new Map();
// Accounts whose tab the player closed, by id, each with its local storage area, which may still be writing. They stay
// in the tab strip with no game page, keep their login, and open again on a click or at the next start.
const closedAccounts = new Map();
// The accounts the session host says run a routine, for the tab strip.
const running = new Set();
// How each account's connection is when it isn't fine: `reconnecting` or `login`.
const links = new Map();
// Kept while shown, or their clicks could be lost to garbage collection.
const notifications = new Set();
// The session host process, and messages for it held until it says it's ready.
let sessionHost = null;
let quitting = false;
// The player has agreed to quit, or the computer is shutting down.
let quitConfirmed = false;
// One question at a time, so a repeated key can't stack dialogs.
let asking = false;

function openExternal(url) {
  if (isExternalWebUrl(url)) shell.openExternal(url);
}

// Runs extension files in the game page's extension world, in order, as chrome.scripting.executeScript({ files }) does.
async function injectExtensionScripts(game, files) {
  const scripts = await loadExtensionScripts(extensionRoot, files);
  return game.webContents.executeJavaScriptInIsolatedWorld(EXTENSION_WORLD, scripts);
}

// views: the account's entry.
function createGameView(account, views) {
  const view = new WebContentsView({
    webPreferences: { ...locked, partition: `persist:${account.id}`, preload: here('game/preload.cjs') },
  });
  const contents = view.webContents;
  listenForShortcuts(contents);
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

// The window's one panel. Switching accounts only changes what it shows. A reload, from the app menu for one, or a
// crash stops every account's routines, as closing the panel does in Chrome, since none has a Stop control left.
// The sessions stay, so the panel shows them stopped once it loads again; nothing starts again by itself.
function createPanelView() {
  const view = new WebContentsView({
    webPreferences: { ...locked, preload: here('panel/preload.cjs'), additionalArguments: [`--mct-version=${app.getVersion()}`] },
  });
  const contents = view.webContents;
  listenForShortcuts(contents);
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('did-navigate', () => panelLink.gone());
  contents.on('render-process-gone', () => panelLink.gone());
  view.setVisible(false);
  window.contentView.addChildView(view);
  contents.loadURL(PANEL_URL);
  return view;
}

// Sends to a view unless it has closed.
function sendTo(view, channel, ...args) {
  if (!view.webContents.isDestroyed()) view.webContents.send(channel, ...args);
}

function createAccountViews(account, local = createStorageArea(join(app.getPath('userData'), 'storage', `${account.id}.json`))) {
  const tabId = nextTabId++;
  const views = {
    accountId: account.id,
    tabId,
    documents: createDocumentIds(account.id),
    storage: { local, session: createStorageArea() },
  };
  views.game = createGameView(account, views);
  views.ports = createPortRelay({
    documents: views.documents,
    toHost: (...event) => sessionHost?.link.portToHost(account.id, ...event),
    toGame: (...message) => sendTo(views.game, ...message),
  });
  accountViews.set(account.id, views);
  postToHost({ type: 'open', accountId: account.id, tabId });
}

// Closing the game page ends its routines as closing the game tab does in Chrome. Work still aimed at the
// game is refused and its ports end before the host drops the account's sessions.
function closeAccountViews(id) {
  const views = accountViews.get(id);
  accountViews.delete(id);
  views.documents.navigated();
  views.ports.pageGone();
  running.delete(id);
  links.delete(id);
  postToHost({ type: 'close', accountId: id });
  panelLink.closed(id);
  window.contentView.removeChildView(views.game);
  views.game.webContents.close();
  return views;
}

// Main's side of the session host: the trusted game-view calls it may make, each in its own account's view.
const sessionCalls = {
  viewsOf: accountId => accountViews.get(accountId),
  url: views => views.game.webContents.getURL(),
  run: (views, code) => views.game.webContents.executeJavaScript(code, true),
  inject: (views, files) => injectExtensionScripts(views.game, files),
  storage: { get: (views, area, keys) => storageArea(views, area).get(keys), set: setStorage },
  toPanel: (views, message) => panelLink.fromHost(views.accountId, message),
  running: (views, on) => {
    if (on === running.has(views.accountId)) return;
    if (on) running.add(views.accountId);
    else running.delete(views.accountId);
    sendState();
  },
  link: ({ accountId }, link) => {
    if (link === 'online') links.delete(accountId);
    else links.set(accountId, link);
    sendState();
  },
  // A click brings that account up.
  alert: ({ accountId }, body) => {
    if (!Notification.isSupported()) return;
    const title = accounts.find(({ id }) => id === accountId)?.label ?? 'Auto MCT';
    const notification = new Notification({ title, body });
    notifications.add(notification);
    const gone = () => notifications.delete(notification);
    notification.on('click', () => {
      gone();
      if (window.isMinimized()) window.restore();
      window.show();
      select(accountId);
    });
    notification.on('close', gone);
    notification.show();
  },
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
// it: the game pages' ports end, their combat leases run out, and the panel drops any command still waiting.
// A new host starts with every session off, so the panel shows them stopped, and nothing starts again by itself.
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
    for (const views of accountViews.values()) views.ports.hostGone();
    panelLink.hostGone();
    running.clear();
    links.clear();
    sendState();
    setTimeout(() => {
      if (quitting || sessionHost) return;
      startSessionHost();
      for (const views of accountViews.values()) postToHost({ type: 'open', accountId: views.accountId, tabId: views.tabId });
      panelLink.hostStarted();
    }, Date.now() - host.startedAt < HOST_QUICK_EXIT_MS ? HOST_RESTART_DELAY_MS : 0);
  });
}

function layout() {
  const [width, height] = window.getContentSize();
  tabStrip.setBounds({ x: 0, y: 0, width, height: TAB_STRIP_HEIGHT });
  const contentHeight = Math.max(0, height - TAB_STRIP_HEIGHT);
  const gameWidth = panelOpen ? Math.max(0, width - PANEL_WIDTH) : width;
  for (const { game } of accountViews.values()) game.setBounds({ x: 0, y: TAB_STRIP_HEIGHT, width: gameWidth, height: contentHeight });
  panel.setBounds({ x: gameWidth, y: TAB_STRIP_HEIGHT, width: width - gameWidth, height: contentHeight });
  shortcutsCard?.setBounds({ x: 0, y: 0, width, height });
}

function state() {
  return { accounts, closed: [...closedAccounts.keys()], selected, memoryMB, keepAwake: keepAwakeId !== null, panelOpen, running: [...running], links: Object.fromEntries(links) };
}

function sendState() {
  tabStrip.webContents.send('tabs:state', state());
}

// Shows an account's game and points the panel at it, or with null hides both. Every game keeps running either way.
function select(id) {
  if (id !== null && !accountViews.has(id)) return;
  selected = id;
  for (const [accountId, { game }] of accountViews) game.setVisible(accountId === id);
  panel.setVisible(id !== null && panelOpen);
  panelLink.show(id);
  sendState();
}

// Goes to an account's tab, opening its game again if the player had closed it.
function goTo(id) {
  if (closedAccounts.has(id)) {
    const local = closedAccounts.get(id);
    closedAccounts.delete(id);
    createAccountViews(accounts.find(account => account.id === id), local);
    layout();
  }
  select(id);
}

const openAccounts = () => accounts.filter(({ id }) => accountViews.has(id));

// Asks before something that ends a game. Enter and Escape both cancel, so a stray key can't confirm.
async function ask({ action, message, detail }) {
  if (asking) return false;
  asking = true;
  try {
    if (window.isMinimized()) window.restore();
    window.show();
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', buttons: [action, 'Hủy'], defaultId: 1, cancelId: 1, noLink: true, message, detail,
    });
    return response === 0;
  } finally {
    asking = false;
  }
}

// Closes an account's game page but keeps its tab, login, and settings, unlike removing it.
async function closeTab(id) {
  const { label } = accounts.find(account => account.id === id);
  const confirmed = await ask({
    action: 'Đóng tab',
    message: `Đóng tab ${label}?`,
    detail: `Game của tài khoản này sẽ đóng${running.has(id) ? ' và mọi việc đang chạy sẽ dừng' : ''}. Đăng nhập và cài đặt vẫn được giữ. Bấm vào tab để mở lại.`,
  });
  if (!confirmed || !accountViews.has(id)) return;
  const next = selected === id ? neighborOf(openAccounts(), id) : selected;
  closedAccounts.set(id, closeAccountViews(id).storage.local);
  select(next);
  accountViews.get(next)?.game.webContents.focus();
}

// Whether quitting needs no question: it was answered, or no game is open. A benchmark run ends unattended.
const mayQuit = () => quitConfirmed || benchmark !== null || !window || window.isDestroyed() || accountViews.size === 0;

async function confirmQuit() {
  const runs = running.size ? `, ${running.size} tài khoản đang chạy việc` : '';
  const confirmed = await ask({
    action: 'Thoát',
    message: 'Thoát Auto MCT?',
    detail: `${accountViews.size} tài khoản đang mở${runs}. Mọi game sẽ đóng và mọi việc đang chạy sẽ dừng.`,
  });
  if (!confirmed) return;
  quitConfirmed = true;
  app.quit();
}

// For the window's close and the app's quit: holds either until the player agrees.
function guardQuit(event) {
  if (mayQuit()) return true;
  event.preventDefault();
  void confirmQuit();
  return false;
}

// Shows or hides the panel beside the selected game, from the tab strip or the menu. The game takes the room.
// Hiding it ends nothing: the tab strip shows which accounts run and a Stop for the selected one instead.
function setPanelOpen(open) {
  closeShortcuts();
  if (open === panelOpen) return;
  panelOpen = open;
  layout();
  panel.setVisible(selected !== null && panelOpen);
  // The game gets the keys a hidden panel had.
  if (!panelOpen && panel.webContents.isFocused()) accountViews.get(selected)?.game.webContents.focus();
  const item = Menu.getApplicationMenu()?.getMenuItemById('panel');
  if (item) item.checked = panelOpen;
  sendState();
}

// Stops every routine of one account, as the tab strip's Stop does.
function stopAccount(id) {
  if (accountViews.has(id)) postToHost({ type: 'stop', accountId: id });
}

// Does what a shortcut or its menu item names, for the selected account. Start and settings show a hidden
// panel first, so the player sees what started and any reason it didn't.
function runShortcut(shortcut) {
  closeShortcuts();
  if (!shortcut.startsWith('account-') && selected === null) return;
  if (shortcut === 'stop') {
    stopAccount(selected);
  } else if (shortcut === 'close-tab') {
    void closeTab(selected);
  } else if (shortcut === 'start' || shortcut === 'settings') {
    setPanelOpen(true);
    if (shortcut === 'settings') panel.webContents.focus();
    panelLink.shortcut(shortcut);
  } else {
    // Next and previous pass over closed tabs, so cycling never opens a game. A tab's own number does open it.
    const cycling = shortcut === 'account-next' || shortcut === 'account-previous';
    const id = accountFor(shortcut, cycling ? openAccounts() : accounts, selected);
    if (id === null) return;
    if (id !== selected) goTo(id);
    // The keys go to the game now on screen, not to the hidden one.
    accountViews.get(id)?.game.webContents.focus();
  }
}

// Takes the shortcuts before the page and the menu see them. The menu shows the same keys, and gets them only while
// no view has focus. A held key presses Start, Stop, and Đóng tab once.
function listenForShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    const shortcut = shortcutFor(input, process.platform === 'darwin');
    if (!shortcut) return;
    event.preventDefault();
    if (input.isAutoRepeat && ['start', 'stop', 'close-tab'].includes(shortcut)) return;
    runShortcut(shortcut);
  });
}

// The Phím tắt card, which explains every shortcut. It covers the window, clear but for the card, only while open.
// `right` and `top` place the card under the tab strip's button, from the window's top right corner.
function openShortcuts(right, top) {
  if (shortcutsCard) return;
  const view = new WebContentsView({ webPreferences: { ...locked, preload: here('ui/shortcuts-preload.cjs') } });
  const contents = view.webContents;
  shortcutsCard = view;
  view.setBackgroundColor('#00000000');
  listenForShortcuts(contents);
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    event.preventDefault();
    closeShortcuts();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('render-process-gone', closeShortcuts);
  window.contentView.addChildView(view);
  layout();
  contents.loadFile(here('ui/shortcuts.html'), { query: { right: String(right), top: String(top) } }).catch(() => {
    if (shortcutsCard === view) closeShortcuts();
  });
  contents.focus();
}

// Closing the card gives the keys back to the game.
function closeShortcuts() {
  if (!shortcutsCard) return;
  const view = shortcutsCard;
  shortcutsCard = null;
  window.contentView.removeChildView(view);
  accountViews.get(selected)?.game.webContents.focus();
  // Later, since this can run inside one of the card's own events.
  setImmediate(() => view.webContents?.close());
}

// The default menu, with Cài đặt, the accounts' shortcuts, and the panel's switch added. Edit stays, so copy and
// paste keep working on macOS. The default File menu on macOS and Window menu on Windows close the window with Cmd+W or
// Ctrl+W, so neither is used: those keys close only the selected tab.
function setMenu() {
  const item = (label, accelerator, shortcut, more) => ({ label, accelerator, click: () => runShortcut(shortcut), ...more });
  const separator = { type: 'separator' };
  const settings = item('Cài đặt…', 'CmdOrCtrl+,', 'settings');
  const closeItem = item('Đóng tab', 'CmdOrCtrl+W', 'close-tab');
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{
      label: app.name,
      submenu: [
        { role: 'about' }, separator, settings, separator, { role: 'services' }, separator,
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, separator, { role: 'quit' },
      ],
    }, { label: 'File', submenu: [closeItem] }] : [{ label: 'File', submenu: [settings, separator, closeItem, { role: 'quit' }] }]),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { id: 'panel', label: 'Hiện bảng Auto MCT', type: 'checkbox', checked: panelOpen, accelerator: 'CmdOrCtrl+B', click: item => setPanelOpen(item.checked) },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Tài khoản',
      submenu: [
        item('Bắt đầu', 'CmdOrCtrl+Enter', 'start'),
        item('Dừng', 'CmdOrCtrl+.', 'stop'),
        separator,
        item('Tài khoản kế tiếp', 'Ctrl+Tab', 'account-next'),
        item('Tài khoản trước', 'Ctrl+Shift+Tab', 'account-previous'),
        // As in Chrome, these work without being listed. The tab strip's Phím tắt card lists them.
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => item(`Tài khoản ${n}`, `CmdOrCtrl+${n}`, `account-${n}`, { visible: false })),
        item('Tài khoản cuối', 'CmdOrCtrl+9', 'account-last', { visible: false }),
      ],
    },
    process.platform === 'darwin' ? { role: 'windowMenu' } : { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
  ]));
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
handle('tabs:select', (id) => goTo(id));
handle('tabs:rename', async (id, label) => {
  accounts = renameAccount(accounts, id, label);
  sendState();
  await save();
});
// Asks first, because the account's login and panel settings in the app go with it. The game account itself stays.
handle('tabs:remove', async (id) => {
  const account = accounts.find(entry => entry.id === id);
  if (!account) return;
  const confirmed = await ask({
    action: 'Xóa',
    message: `Xóa ${account.label}?`,
    detail: 'Tab của tài khoản này sẽ đóng và mọi việc đang chạy sẽ dừng. Auto MCT xóa đăng nhập và cài đặt của nó, nên khi thêm lại phải đăng nhập lại. Tài khoản game không bị ảnh hưởng.',
  });
  if (!confirmed || !accounts.some(entry => entry.id === id)) return;
  const next = selected === id ? neighborOf(openAccounts(), id) : selected;
  accounts = removeAccount(accounts, id);
  const local = closedAccounts.get(id) ?? closeAccountViews(id).storage.local;
  closedAccounts.delete(id);
  select(next);
  await save();
  // The list is saved first, so a failed clear leaves unused data behind rather than a half-removed account.
  try {
    const partition = session.fromPartition(`persist:${id}`);
    await Promise.all([partition.clearStorageData(), partition.clearCache(), local.remove()]);
  } catch (error) {
    console.error(`Auto MCT could not delete the data of account ${id}:`, error);
  }
});
handle('tabs:panel', (open) => setPanelOpen(open === true));
// Stop is always safe, so it goes to any open account the strip names, as the panel's Stop controls do.
handle('tabs:stop', id => stopAccount(id));
handle('tabs:shortcuts', (right, top) => openShortcuts(right, top));
ipcMain.on('shortcuts:close', (event) => {
  if (event.sender === shortcutsCard?.webContents) closeShortcuts();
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

// Every account's game process and the shared panel's, by pid, so the metrics can name them.
function processOwners() {
  const owners = new Map();
  for (const [accountId, { game }] of accountViews) {
    const pid = game.webContents.getOSProcessId();
    if (pid) owners.set(pid, { accountId, role: 'game' });
  }
  const panelPid = panel.webContents.getOSProcessId();
  if (panelPid) owners.set(panelPid, { role: 'panel' });
  return owners;
}

// Each game page's JS heap and DOM size, by pid. A page that doesn't answer in time is left out of this reading.
async function pageMemory() {
  const pages = new Map();
  await Promise.all([...accountViews.values()].map(async ({ game }) => {
    const contents = game.webContents;
    if (contents.isDestroyed() || contents.isCrashed()) return;
    const pid = contents.getOSProcessId();
    const reading = await Promise.race([
      contents.executeJavaScriptInIsolatedWorld(EXTENSION_WORLD, [{ code: PAGE_MEMORY }]).catch(() => null),
      new Promise(resolve => setTimeout(resolve, PAGE_MEMORY_TIMEOUT_MS, null)),
    ]);
    if (pid && reading) pages.set(pid, reading);
  }));
  return pages;
}

async function recordMetrics() {
  const pages = await pageMemory();
  const summary = summarize(app.getAppMetrics(), processOwners(), pages);
  memoryMB = summary.total.memoryMB;
  sendState();
  const lines = csvLines(new Date(), summary);
  metricsWriting = metricsWriting.then(() => appendFile(metricsPath, lines)).catch((error) => {
    console.error('Auto MCT could not write metrics:', error);
  });
}

// Deletes the oldest runs' files so the folder keeps the newest ones. A file that can't be deleted is left.
async function pruneMetrics(dir, current) {
  for (const name of staleMetricsFiles(await readdir(dir), current)) {
    await unlink(join(dir, name)).catch(error => console.error('Auto MCT could not delete old metrics:', error));
  }
}

// A new CSV per run in userData/metrics, named by its start time, and only the newest runs' files kept.
// A failed write is logged and the run goes on.
function startMetrics() {
  const dir = join(app.getPath('userData'), 'metrics');
  const name = metricsFileName(new Date());
  metricsPath = join(dir, name);
  metricsWriting = mkdir(dir, { recursive: true }).then(() => appendFile(metricsPath, CSV_HEADER)).catch((error) => {
    console.error('Auto MCT could not start the metrics file:', error);
  });
  void metricsWriting.then(() => pruneMetrics(dir, name)).catch((error) => {
    console.error('Auto MCT could not delete old metrics:', error);
  });
  const timer = setInterval(() => recordMetrics().catch(error => console.error('Auto MCT could not read metrics:', error)), METRICS_INTERVAL_MS);
  window.on('closed', () => clearInterval(timer));
}

// Only an account's own game page may call these, and main picks the account from the sender.
const gameViewsOf = sender => [...accountViews.values()].find(entry => entry.game.webContents === sender);

function handleGame(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    const views = gameViewsOf(event.sender);
    if (!views) throw new Error('Unknown sender');
    return listener(views, ...args);
  });
}

// From the game preload, which only the extension world can use; the game's own scripts can't reach it.
// Sent rather than invoked, so a port's messages keep their order. Unknown senders are ignored.
function onGame(channel, listener) {
  ipcMain.on(channel, (event, ...args) => {
    const views = gameViewsOf(event.sender);
    if (views) listener(views, ...args);
  });
}

// Only the panel may call these. It names the account, which must still be open.
function handlePanel(channel, listener) {
  ipcMain.handle(channel, (event, accountId, ...args) => {
    if (event.sender !== panel?.webContents) throw new Error('Unknown sender');
    const views = accountViews.get(accountId);
    if (!views) throw new Error(`No account ${accountId}`);
    return listener(views, ...args);
  });
}

function onPanel(channel, listener) {
  ipcMain.on(channel, (event, ...args) => {
    if (event.sender === panel?.webContents) listener(...args);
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
// The panel shows the selected account's sessions and sends them plain commands. Main refuses one rendered for
// an account or showing the panel has since left, and the host checks the rest.
onPanel('panel:ready', () => panelLink.ready());
onPanel('panel:session-command', command => panelLink.command(command));
onGame('game:port-message', (views, portId, message) => views.ports.gameMessage(portId, message));
onGame('game:port-disconnect', (views, portId) => views.ports.gameDisconnect(portId));
onGame('game:port-refuse', (views, portId) => views.ports.gameRefused(portId));
handleGame('game:storage-get', (views, keys) => views.storage.local.get(keys == null ? null : Array.from(keys, String)));

function createWindow() {
  setMenu();
  window = new BaseWindow({ width: 1400, height: 900, minWidth: 800, minHeight: 500, title: 'Auto MCT', backgroundColor: '#15171c' });
  tabStrip = new WebContentsView({ webPreferences: { ...locked, preload: here('ui/preload.cjs') } });
  listenForShortcuts(tabStrip.webContents);
  tabStrip.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  tabStrip.webContents.on('will-navigate', event => event.preventDefault());
  window.contentView.addChildView(tabStrip);
  tabStrip.webContents.loadFile(here('ui/tabs.html'));
  for (const account of accounts) createAccountViews(account);
  panelLink = createPanelLink({
    hasAccount: id => accountViews.has(id),
    toHost: postToHost,
    toPanel: message => sendTo(panel, 'panel:message', message),
  });
  panel = createPanelView();
  layout();
  select(accounts[0]?.id ?? null);
  window.on('resize', layout);
  window.on('close', guardQuit);
  window.on('closed', () => app.quit());
}

app.on('before-quit', (event) => {
  if (guardQuit(event)) quitting = true;
});

// Two copies would share every account's storage, so a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    // Never hold up a shutdown or logout. On Windows those don't ask the window to close.
    powerMonitor.on('shutdown', () => { quitConfirmed = true; });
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
    benchmark?.start({ window, accountViews, select, panel, postToHost });
  });
}
