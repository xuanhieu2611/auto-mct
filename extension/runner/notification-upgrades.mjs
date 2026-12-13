const normalize = name => name.trim().normalize('NFC');
const sameTarget = (a, b) => b && a.tabId === b.tabId && a.documentId === b.documentId
  && a.characterId === b.characterId && a.origin === b.origin;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function createNotificationUpgrades({ readGame, watch, upgrades, onState, now = Date.now }) {
  let session = null;
  let state = { active: false, stopping: false, ready: [], completed: 0, message: 'Auto-upgrade is off.' };
  function update(patch) { state = { ...state, ...patch }; onState(state); }
  function finish(s) {
    if (s.stopped && !s.starting && !s.draining && session === s) {
      session = null;
      update({ stopping: false });
    }
  }
  function stop(message = 'Stopped. No new upgrades will be sent.') {
    const s = session;
    if (!s || s.stopped) return;
    s.stopped = true;
    s.queue.clear();
    s.abort.abort();
    s.close?.();
    upgrades.clear();
    update({ active: false, stopping: s.starting || s.draining, message });
    finish(s);
  }

  async function drain(s) {
    if (s.starting || s.draining || s.stopped || !s.queue.size) return;
    s.draining = true;
    try {
      while (!s.stopped && s.queue.size) {
        const [name, received] = s.queue.entries().next().value;
        s.queue.delete(name);
        // Skills already fully trained at start have no notice time; every entry is re-read below.
        if (received !== null && now() - received >= 10000) continue;
        s.current = name;
        update({ message: `Checking ${name}…` });
        const { target, result } = await readGame(s.target);
        if (s.stopped) break;
        if (!sameTarget(s.target, target)) { stop('Auto-upgrade stopped: the game tab or character changed.'); break; }
        const snapshot = result?.skillSnapshot;
        if (snapshot?.legacyUpgraderActive) { stop('Stop the standalone skill upgrader before running automatic upgrades.'); break; }
        const matches = snapshot?.skills.filter(skill => normalize(skill.name) === name) ?? [];
        if (matches.length !== 1) { stop(`Auto-upgrade paused: could not uniquely identify ${name}.`); break; }
        const [skill] = matches;
        if (skill.details === 'unknown' || !count(snapshot.characterLevel) || !count(snapshot.copper)) {
          stop(`Auto-upgrade paused: could not verify the cost or requirements for ${name}.`);
          break;
        }
        if (skill.details !== 'available' || skill.chi !== 0 || snapshot.characterLevel < skill.need || snapshot.copper < skill.copper) {
          update({ message: `Skipped ${name}: it does not meet the zero chân khí, level, or balance checks.` });
          continue;
        }
        const key = `${skill.id}:${skill.level}`;
        if (s.attempted.has(key)) continue;
        const prepared = await upgrades.prepare(s.target, skill.id, { automatic: true });
        if (s.stopped) break;
        const plan = prepared.plan;
        if (prepared.kind !== 'preview' || plan?.chiCost !== 0 || plan.skillId !== skill.id || plan.level !== skill.level
          || normalize(plan.name) !== name || plan.copperCost !== skill.copper) {
          stop(`Auto-upgrade paused: ${prepared.message ?? 'the selected skill or cost changed.'}`);
          break;
        }
        s.attempted.add(key);
        const outcome = await upgrades.submit();
        if (s.stopped) {
          if (outcome.kind === 'uncertain') update({ message: outcome.message });
          break;
        }
        if (outcome.kind !== 'verified') { stop(`Auto-upgrade paused: ${outcome.message}`); break; }
        s.recent.set(name, now());
        update({ completed: state.completed + 1, message: `Verified ${name} at level ${plan.nextLevel}.` });
      }
    } catch {
      if (!s.stopped) stop('Auto-upgrade paused: the game state could not be verified. No retry was sent.');
    } finally {
      s.current = null;
      s.draining = false;
      finish(s);
    }
  }

  return {
    getState: () => state,
    stop,
    async start() {
      if (session || upgrades.locked) return;
      const s = { target: null, starting: true, draining: false, stopped: false, queue: new Map(), recent: new Map(), attempted: new Set(), current: null, abort: new AbortController() };
      session = s;
      update({ active: true, stopping: false, ready: [], completed: 0, message: 'Reading skills and enabling notifications…' });
      try {
        const { target, result, message } = await readGame();
        if (s.stopped) return;
        const snapshot = result?.skillSnapshot;
        if (!target || !snapshot?.skills.length || !count(snapshot.characterLevel) || !count(snapshot.copper)) {
          stop(target ? 'Could not verify the skill list or balances.' : `${message ?? 'No active game tab.'} Check the game tab under Tools & demo.`);
          return;
        }
        if (snapshot.legacyUpgraderActive) { stop('Stop the standalone skill upgrader before enabling this watcher.'); return; }
        s.target = target;
        const ready = snapshot.skills.filter(skill => skill.details === 'available' && skill.chi === 0
          && snapshot.characterLevel >= skill.need && snapshot.copper >= skill.copper).map(skill => skill.name);
        s.close = await watch(target, {
          signal: s.abort.signal,
          onNotice(value) {
            if (s.stopped || typeof value !== 'string' || value.length > 100) return;
            const name = normalize(value);
            const at = now();
            if (!name || s.current === name || s.queue.has(name) || at - (s.recent.get(name) ?? -Infinity) < 10000) return;
            if ([...s.queue.values()].filter(received => received !== null).length >= 10) {
              stop('Auto-upgrade paused: too many notices arrived at once.');
              return;
            }
            s.queue.set(name, at);
            void drain(s);
          },
          onStop(reason) { if (session === s) stop(reason); },
        });
        if (s.stopped) { s.close(); return; }
        for (const name of ready) if (!s.queue.has(normalize(name))) s.queue.set(normalize(name), null);
        update({ ready, message: 'Watching for training notices. You can switch tabs; keep the game and panel open.' });
      } catch {
        if (!s.stopped) stop('Could not watch this tab. Check it under Tools & demo.');
      } finally {
        s.starting = false;
        if (s.stopped) finish(s);
        else void drain(s);
      }
    },
  };
}
