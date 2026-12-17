// The desktop app: one window, a tab strip, and a game view per account, each with its own login storage.
import { app, BaseWindow, dialog, ipcMain, shell, WebContentsView } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addAccount, loadAccounts, renameAccount, saveAccounts } from './accounts.mjs';
import { GAME_URL, isExternalWebUrl, isGameUrl } from './navigation.mjs';

// Hidden accounts keep full-speed timers. Game views keep backgroundThrottling on, so they still stop drawing.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'IntensiveWakeUpThrottling,CalculateNativeWinOcclusion');

const TAB_STRIP_HEIGHT = 40;
const here = path => fileURLToPath(new URL(path, import.meta.url));
const locked = { contextIsolation: true, sandbox: true, nodeIntegration: false };

let window;
let tabStrip;
let accounts = [];
let selected = null;
let accountsPath;
let saving = Promise.resolve();
const gameViews = new Map();

function openExternal(url) {
  if (isExternalWebUrl(url)) shell.openExternal(url);
}

function createGameView(account) {
  const view = new WebContentsView({ webPreferences: { ...locked, partition: `persist:${account.id}` } });
  const contents = view.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  // The page itself stays on the game. Its frames, such as a login or payment frame, are left alone.
  const keepInGame = (event) => {
    if (!event.isMainFrame || isGameUrl(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  };
  contents.on('will-navigate', keepInGame);
  contents.on('will-redirect', keepInGame);
  view.setVisible(false);
  window.contentView.addChildView(view);
  gameViews.set(account.id, view);
  contents.loadURL(GAME_URL);
  return view;
}

function layout() {
  const [width, height] = window.getContentSize();
  tabStrip.setBounds({ x: 0, y: 0, width, height: TAB_STRIP_HEIGHT });
  const game = { x: 0, y: TAB_STRIP_HEIGHT, width, height: Math.max(0, height - TAB_STRIP_HEIGHT) };
  for (const view of gameViews.values()) view.setBounds(game);
}

function sendState() {
  tabStrip.webContents.send('tabs:state', { accounts, selected });
}

function select(id) {
  if (!gameViews.has(id)) return;
  selected = id;
  for (const [accountId, view] of gameViews) view.setVisible(accountId === id);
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

handle('tabs:state', () => ({ accounts, selected }));
handle('tabs:add', async () => {
  const added = addAccount(accounts);
  accounts = added.accounts;
  createGameView(added.account);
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

function createWindow() {
  window = new BaseWindow({ width: 1400, height: 900, minWidth: 800, minHeight: 500, title: 'Auto MCT', backgroundColor: '#15171c' });
  tabStrip = new WebContentsView({ webPreferences: { ...locked, preload: here('ui/preload.cjs') } });
  tabStrip.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  tabStrip.webContents.on('will-navigate', event => event.preventDefault());
  window.contentView.addChildView(tabStrip);
  tabStrip.webContents.loadFile(here('ui/tabs.html'));
  for (const account of accounts) createGameView(account);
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
    accountsPath = join(app.getPath('userData'), 'accounts.json');
    try {
      accounts = await loadAccounts(accountsPath);
    } catch (error) {
      dialog.showErrorBox('Auto MCT could not read the account list', `${accountsPath}\n\n${error?.message ?? error}`);
      app.quit();
      return;
    }
    createWindow();
  });
}
