// Served in place of the extension's empty side-panel/host.mjs. It runs before panel.mjs and gives the
// shared panel code the app's Chrome stand-in, which reaches main through the preload's mctBridge.
import { createChromeApi } from '/app-host/chrome-api.mjs';

globalThis.chrome = createChromeApi(globalThis.mctBridge);
