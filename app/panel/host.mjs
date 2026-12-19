// Served in place of the extension's empty side-panel/host.mjs. It runs before panel.mjs and gives the
// shared panel code the app's Chrome stand-in, which reaches main through the preload's mctBridge, and
// `chrome.host.sessions()`, which hands panel.mjs its account's sessions from the session host.
import { createChromeApi } from '/app-host/chrome-api.mjs';
import { connectSessions } from '/app-host/session-proxy.mjs';

const api = createChromeApi(globalThis.mctBridge);
api.host.sessions = () => connectSessions(globalThis.mctBridge);
globalThis.chrome = api;
