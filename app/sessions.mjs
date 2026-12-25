// The desktop app's session host: every account's routine sessions, apart from the one panel that shows them.
// Pure: no electron import, so tests drive it with fakes. app/session-host.mjs runs it in a utility process.
// It talks to main only through `post(message)` and `receive(message)`:
// - From main: { type: 'open', accountId, tabId }, { type: 'close', accountId }, { type: 'panel-gone' },
//   { type: 'stop', accountId } to stop every routine of one account, as the tab strip's Stop does,
//   { type: 'attach', accountId } when the panel shows that account, { type: 'command', accountId, id, session, action, args },
//   { type: 'reply', callId, value } or { type: 'reply', callId, error }, and { type: 'port', accountId, event }.
// - To main: { type: 'call', callId, accountId, method, args } for the game view, storage, and URL;
//   { type: 'port-connect' | 'port-message' | 'port-disconnect', accountId, portId, ... } for ports to the game page;
//   and { type: 'panel', accountId, message } for the panel, where message is { type: 'update', session, snapshot, busy },
//   sent only for the account the panel shows, { type: 'changed' }, sent once when an account the panel showed changes
//   out of its sight, or { type: 'reply', id, error }, sent for any account; and { type: 'running', accountId, running }
//   for every account, shown or not, each time whether any of its routines runs changes; and { type: 'link', accountId, link }
//   and { type: 'alert', accountId, message }, for the tab's mark, from its Kết nối lại, and a
//   desktop notification, from that or its Mua ở gian hàng.
// Each account has its own Chrome stand-in, port IDs, and sessions, so nothing waits on another account. Which
// account the panel shows changes only what is sent, never what runs. Accounts that work together, such as an Arena
// 3v3 team, read and wait for each other's published state through app/team.mjs, as `api.host.team`.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createChromeApi } from './host/chrome-api.mjs';
import { createTeam } from './team.mjs';

// The shared code the host runs, from the extension's folder, which a packaged app keeps outside its archive.
export async function loadSessionModules(extensionRoot) {
  const load = path => import(pathToFileURL(join(extensionRoot, path)).href);
  const [{ createAccountSessions }, { dungeonById }, { missionById, RAISES }] = await Promise.all([
    load('runner/account-sessions.mjs'),
    load('routines/dungeon.mjs'),
    load('routines/mission.mjs'),
  ]);
  return { createAccountSessions, dungeonById, missionById, RAISES };
}

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const settingsArg = (value) => {
  if (!plainObject(value)) throw new TypeError('Expected settings.');
  return value;
};

// What a panel may ask of each session, with its arguments checked. Nothing here takes script text.
function commandsFor({ training, pk, dungeon, mission, skill, escort, assassin, arena, gift, daily, graphics, market, recovery }, { dungeonById, missionById, RAISES }) {
  const dungeonArg = (id) => {
    const chosen = dungeonById(String(id));
    if (!chosen) throw new Error(`Unknown dungeon ${id}`);
    return chosen;
  };
  const dungeonRunArgs = (loot, oneShot, bossSpacing, revive) => {
    if (loot !== null && loot !== undefined) settingsArg(loot);
    if (oneShot !== undefined && typeof oneShot !== 'boolean') throw new Error('Invalid dungeon one-shot setting');
    if (bossSpacing !== undefined && typeof bossSpacing !== 'boolean') throw new Error('Invalid dungeon boss spacing setting');
    if (revive !== undefined && typeof revive !== 'boolean') throw new Error('Invalid dungeon revive setting');
  };
  return {
    training: {
      saveSettings: settings => training.saveSettings(settingsArg(settings)),
      readCurrentSpot: () => training.readCurrentSpot(),
      refreshBosses: () => training.refreshBosses(),
      start: settings => training.start(settingsArg(settings)),
      stop: () => training.stop(),
      approveTrip: () => training.approveTrip(),
      stopTrip: () => training.stopTrip(),
      resetWalkTest: () => training.resetWalkTest(), // TEMPORARY
    },
    pk: {
      // The player's Tự PK settings. The session keeps only known settings, and starts with the saved ones.
      saveSettings: settings => pk.saveSettings(settingsArg(settings)),
      start: () => pk.start(),
      stop: () => pk.stop(),
    },
    dungeon: {
      // A phó bản by its ID. `loot` is null with Nhặt đồ off, or undefined while it can't start.
      start(dungeonId, loot, oneShot, bossSpacing, revive) {
        const chosen = dungeonArg(dungeonId);
        dungeonRunArgs(loot, oneShot, bossSpacing, revive);
        return dungeon.start(chosen, loot, oneShot, bossSpacing, revive);
      },
      // The account's saved queue, with one loot filter, spacing, and revive choice. The session reads the queue itself.
      startQueue(loot, bossSpacing, revive) {
        dungeonRunArgs(loot, undefined, bossSpacing, revive);
        return dungeon.startQueue(loot, bossSpacing, revive);
      },
      // The player's saved queue, each entry `{ id, oneShot, untilUsedUp }`. The session keeps only known phó bản, up
      // to its limit.
      saveList(list) {
        if (!Array.isArray(list) || !list.every(plainObject)) throw new Error('Expected a dungeon queue.');
        for (const { oneShot, untilUsedUp } of list) {
          if (oneShot !== undefined && typeof oneShot !== 'boolean') throw new Error('Invalid dungeon one-shot setting');
          if (untilUsedUp !== undefined && typeof untilUsedUp !== 'boolean') throw new Error('Invalid dungeon until-used-up setting');
        }
        return dungeon.saveList(list);
      },
      // The player's queue-wide switches. The session keeps only known switches.
      saveSettings: settings => dungeon.saveSettings(settingsArg(settings)),
      stop: () => dungeon.stop(),
      check: () => dungeon.check(),
    },
    mission: {
      // A mission by its ID. `loot` is null with Nhặt đồ off, or undefined while it can't start.
      start(missionId, loot, raise, skip = false) {
        const chosen = missionById(String(missionId));
        if (!chosen) throw new Error(`Unknown mission ${missionId}`);
        if (loot !== null && loot !== undefined) settingsArg(loot);
        if (!RAISES.includes(raise)) throw new Error('Invalid mission reward setting');
        if (typeof skip !== 'boolean') throw new Error('Invalid mission skip setting');
        return mission.start(chosen, loot, raise, skip);
      },
      // The player's Nhiệm vụ choices. The session keeps only known choices.
      saveSettings: settings => mission.saveSettings(settingsArg(settings)),
      stop: () => mission.stop(),
    },
    escort: {
      // The player's Vận tiêu choices. The session keeps only known choices.
      saveSettings: settings => escort.saveSettings(settingsArg(settings)),
      start: () => escort.start(),
      stop: () => escort.stop(),
    },
    assassin: {
      // The player's Thích Khách choices. The session keeps only known choices.
      saveSettings: settings => assassin.saveSettings(settingsArg(settings)),
      start: () => assassin.start(),
      stop: () => assassin.stop(),
    },
    arena: {
      // The player's Liên Đấu 3vs3 choices. The session keeps only known choices.
      saveSettings: settings => arena.saveSettings(settingsArg(settings)),
      start: () => arena.start(),
      stop: () => arena.stop(),
    },
    gift: {
      start: () => gift.start(),
      stop: () => gift.stop(),
    },
    graphics: {
      setOn(on) {
        if (typeof on !== 'boolean') throw new Error('Invalid low graphics setting');
        return graphics.setOn(on);
      },
    },
    daily: {
      // The player's steps. The session keeps only known steps.
      saveSettings: settings => daily.saveSettings(settingsArg(settings)),
      // `loot` is null with Nhặt đồ off, or undefined while it can't start; the rest are the Phó bản switches.
      start(loot, bossSpacing, revive) {
        dungeonRunArgs(loot, undefined, bossSpacing, revive);
        return daily.start(loot, bossSpacing, revive);
      },
      stop: () => daily.stop(),
    },
    market: {
      // The player's list, limits, and Tự mua. The session keeps only known choices.
      saveSettings: settings => market.saveSettings(settingsArg(settings)),
      start: () => market.start(),
      stop: () => market.stop(),
    },
    recovery: {
      stop: () => recovery.stop(),
    },
    skill: {
      check: () => skill.check(),
      setAuto: on => skill.setAuto(on === true),
      stopAuto: () => skill.stopAuto(),
    },
  };
}

// What a panel needs to lock its controls, read from the session itself so there is one source of truth.
const BUSY = {
  training: session => ({ busy: session.busy(), trainingBusy: session.trainingBusy(), tripBusy: session.tripBusy() }),
  pk: session => ({ busy: session.busy() }),
  dungeon: session => ({ busy: session.busy() }),
  mission: session => ({ busy: session.busy() }),
  skill: session => ({ busy: session.busy() }),
  escort: session => ({ busy: session.busy() }),
  assassin: session => ({ busy: session.busy() }),
  arena: session => ({ busy: session.busy() }),
  gift: session => ({ busy: session.busy() }),
  daily: session => ({ busy: session.busy() }),
  // Đồ họa nhẹ never controls the character, so it has nothing to lock.
  graphics: () => ({}),
  market: session => ({ busy: session.busy() }),
  // A routine waiting for the game to reconnect counts as running, so its account keeps a Stop and the computer awake.
  recovery: session => ({ busy: session.busy() }),
};

// What the extension's panel does when it closes: stop every routine of the account.
// An upgrade already sent finishes and is verified under its own rules. Kết nối lại stops first, so nothing goes on again,
// then Hàng ngày, so it starts no step after
// the one that stops. Đồ họa nhẹ is a setting, not a routine, so it stays on.
function stopAll({ training, pk, dungeon, mission, skill, escort, assassin, arena, gift, daily, market, recovery }) {
  for (const stop of [recovery.stop, daily.stop, training.stop, training.stopTrip, pk.stop, dungeon.stop, mission.stop, escort.stop, assassin.stop, arena.stop, gift.stop, market.stop, skill.stopAuto]) {
    Promise.resolve().then(stop).catch(() => {});
  }
}

export function createSessionHost({ modules, post, version = '' }) {
  const accounts = new Map();
  const team = createTeam();
  // The account the panel shows, or null. Only its sessions' updates go out, so hidden accounts cost main nothing.
  let shown = null;
  // Calls to main waiting for a reply, by a call ID unique across accounts.
  const calls = new Map();
  let nextCallId = 1;

  function call(accountId, method, ...args) {
    const callId = nextCallId++;
    return new Promise((resolve, reject) => {
      calls.set(callId, { resolve, reject });
      post({ type: 'call', callId, accountId, method, args });
    });
  }

  const toPanel = (accountId, message) => post({ type: 'panel', accountId, message });
  // A hidden account's first change makes what the panel last got for it out of date, so main hears of that once,
  // and the panel waits for fresh snapshots the next time it shows the account. `stale` is set until then.
  const update = (accountId, name, session) => {
    if (accountId !== shown) {
      const entry = accounts.get(accountId);
      if (entry && !entry.stale) {
        entry.stale = true;
        toPanel(accountId, { type: 'changed' });
      }
      return;
    }
    toPanel(accountId, { type: 'update', session: name, snapshot: session.snapshot(), busy: BUSY[name](session) });
  };
  // Whether any routine of the account runs, by the same busy state the panel locks its controls with.
  const running = sessions => Object.entries(BUSY).some(([name, read]) => read(sessions[name]).busy === true);
  const sendRunning = (accountId) => {
    const entry = accounts.get(accountId);
    if (!entry) return;
    const now = running(entry.sessions);
    if (entry.running === now) return;
    entry.running = now;
    post({ type: 'running', accountId, running: now });
  };
  // What the tab strip marks, and news for a player looking elsewhere, each sent once as it changes.
  const sendLink = (accountId, { link }) => {
    const entry = accounts.get(accountId);
    if (!entry || entry.link === link) return;
    entry.link = link;
    post({ type: 'link', accountId, link });
  };
  const sendAlert = (accountId, name, { alert }) => {
    const entry = accounts.get(accountId);
    if (!entry || !alert || entry.alertIds[name] === alert.id) return;
    entry.alertIds[name] = alert.id;
    post({ type: 'alert', accountId, message: alert.message });
  };
  const sendAll = (accountId, sessions) => {
    for (const name of Object.keys(BUSY)) update(accountId, name, sessions[name]);
  };

  function open(accountId, tabId) {
    if (accounts.has(accountId)) return;
    let onPort = () => {};
    const member = team.join(accountId);
    const bridge = {
      tabId,
      version,
      url: () => call(accountId, 'url'),
      run: ({ code, documentId }) => call(accountId, 'run', { code, documentId }),
      inject: ({ files, documentId }) => call(accountId, 'inject', { files, documentId }),
      connect: ({ portId, documentId, name }) => post({ type: 'port-connect', accountId, portId, documentId, name }),
      postMessage: (portId, message) => post({ type: 'port-message', accountId, portId, message }),
      disconnect: portId => post({ type: 'port-disconnect', accountId, portId }),
      onPort: (listener) => { onPort = listener; },
      storageGet: (area, keys) => call(accountId, 'storageGet', area, keys),
      storageSet: (area, items) => call(accountId, 'storageSet', area, items),
      team: member,
    };
    const sessions = modules.createAccountSessions(createChromeApi(bridge));
    const detach = Object.keys(BUSY).map(name => sessions[name].subscribe(() => {
      update(accountId, name, sessions[name]);
      sendRunning(accountId);
      if (name === 'recovery') sendLink(accountId, sessions.recovery.snapshot());
      if (name === 'recovery' || name === 'market') sendAlert(accountId, name, sessions[name].snapshot());
    }));
    accounts.set(accountId, {
      sessions,
      commands: commandsFor(sessions, modules),
      port: event => onPort(event),
      member,
      detach,
      // The panel has nothing of an account it hasn't shown.
      stale: true,
      // Main starts by reading every account as stopped.
      running: false,
      link: 'online',
      // The last news sent from each session that has any.
      alertIds: {},
    });
    sendAll(accountId, sessions);
    sendRunning(accountId);
  }

  async function command(accountId, entry, { id, session, action, args }) {
    let error, value;
    try {
      const run = Object.hasOwn(entry.commands, session) && Object.hasOwn(entry.commands[session], action)
        ? entry.commands[session][action] : null;
      if (!run) throw new Error(`Unknown command ${session}.${action}`);
      const result = await run(...(Array.isArray(args) ? args : []));
      if (session === 'training' && action === 'readCurrentSpot') value = result;
    } catch (failure) {
      error = String(failure?.message ?? failure);
    }
    // A closed account has no panel to answer.
    if (accounts.get(accountId) === entry) toPanel(accountId, { type: 'reply', id, ...(error ? { error } : value !== undefined ? { value } : {}) });
  }

  return {
    receive(message) {
      const entry = accounts.get(message.accountId);
      switch (message.type) {
        case 'reply': {
          const pending = calls.get(message.callId);
          if (!pending) return;
          calls.delete(message.callId);
          if (Object.hasOwn(message, 'error')) pending.reject(new Error(message.error));
          else pending.resolve(message.value);
          return;
        }
        case 'open':
          return open(message.accountId, message.tabId);
        // The panel now shows this account: its latest snapshots, then its updates as they come.
        case 'attach':
          shown = entry ? message.accountId : null;
          if (!entry) return;
          entry.stale = false;
          sendAll(message.accountId, entry.sessions);
          return;
        case 'command':
          if (entry) void command(message.accountId, entry, message);
          return;
        case 'port':
          entry?.port(message.event);
          return;
        // The panel reloaded or crashed, so no account has a Stop control: every account's routines stop.
        case 'panel-gone':
          shown = null;
          for (const { sessions } of accounts.values()) stopAll(sessions);
          return;
        // The tab strip's Stop, shown while the panel is hidden, for the account it shows.
        case 'stop':
          if (entry) stopAll(entry.sessions);
          return;
        // The account was removed. Its game view is already gone, so its routines end with their page, and its
        // teammates read it as unavailable.
        case 'close':
          if (!entry) return;
          accounts.delete(message.accountId);
          if (shown === message.accountId) shown = null;
          entry.member.leave();
          for (const off of entry.detach) off();
          stopAll(entry.sessions);
          entry.sessions.recovery.close();
          void entry.sessions.graphics.end();
          return;
      }
    },
  };
}
