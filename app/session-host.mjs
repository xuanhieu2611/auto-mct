// The session host's utility process: every account's routine sessions run here, off main's event loop and apart
// from the panels. Main starts it with the extension's folder and the app's version, and relays its game, port,
// storage, and panel traffic. See sessions.mjs for the messages.
import { createSessionHost, loadSessionModules } from './sessions.mjs';

const arg = name => process.argv.find(entry => entry.startsWith(`--${name}=`))?.slice(name.length + 3);
const parent = process.parentPort;
// Main waits for 'ready', but keep anything that arrives while the shared code loads.
const early = [];
let host = null;
parent.on('message', ({ data }) => (host ? host.receive(data) : early.push(data)));

const modules = await loadSessionModules(arg('extension-root'));
host = createSessionHost({ modules, version: arg('version') ?? '', post: message => parent.postMessage(message) });
for (const message of early.splice(0)) host.receive(message);
parent.postMessage({ type: 'ready' });
