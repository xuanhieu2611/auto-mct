const normalize = name => name.trim().normalize('NFC');
const sameTarget = (a, b) => b && a.tabId === b.tabId && a.documentId === b.documentId
  && a.characterId === b.characterId && a.origin === b.origin;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function createNotificationUpgrades({ readGame, watch, upgrades, onState, now = Date.now }) {
  let session = null;
  let state = { active: false, stopping: false, ready: [], completed: 0, message: 'Tự nâng võ công đang tắt.' };
  function update(patch) { state = { ...state, ...patch }; onState(state); }
  function finish(s) {
    if (s.stopped && !s.starting && !s.draining && session === s) {
      session = null;
      update({ stopping: false });
    }
  }
  function stop(message = 'Đã dừng. Sẽ không gửi lần nâng mới nào.') {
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
        update({ message: `Đang kiểm tra ${name}…` });
        const { target, result } = await readGame(s.target);
        if (s.stopped) break;
        if (!sameTarget(s.target, target)) { stop('Đã dừng tự nâng: tab game hoặc nhân vật đã thay đổi.'); break; }
        const snapshot = result?.skillSnapshot;
        if (snapshot?.legacyUpgraderActive) { stop('Hãy tắt script nâng võ công chạy riêng trước khi tự nâng.'); break; }
        const matches = snapshot?.skills.filter(skill => normalize(skill.name) === name) ?? [];
        if (matches.length !== 1) { stop(`Tạm dừng tự nâng: không xác định chắc chắn được ${name}.`); break; }
        const [skill] = matches;
        if (skill.details === 'unknown' || !count(snapshot.characterLevel) || !count(snapshot.copper)) {
          stop(`Tạm dừng tự nâng: không xác minh được giá hoặc điều kiện của ${name}.`);
          break;
        }
        if (skill.details !== 'available' || skill.chi !== 0 || snapshot.characterLevel < skill.need || snapshot.copper < skill.copper) {
          update({ message: `Bỏ qua ${name}: chưa đạt điều kiện chân khí bằng 0, cấp hoặc số dư.` });
          continue;
        }
        const key = `${skill.id}:${skill.level}`;
        if (s.attempted.has(key)) continue;
        const prepared = await upgrades.prepare(s.target, skill.id, { automatic: true });
        if (s.stopped) break;
        const plan = prepared.plan;
        if (prepared.kind !== 'preview' || plan?.chiCost !== 0 || plan.skillId !== skill.id || plan.level !== skill.level
          || normalize(plan.name) !== name || plan.copperCost !== skill.copper) {
          stop(`Tạm dừng tự nâng: ${prepared.message ?? 'võ công hoặc giá đã thay đổi.'}`);
          break;
        }
        s.attempted.add(key);
        const outcome = await upgrades.submit();
        if (s.stopped) {
          if (outcome.kind === 'uncertain') update({ message: outcome.message });
          break;
        }
        if (outcome.kind !== 'verified') { stop(`Tạm dừng tự nâng: ${outcome.message}`); break; }
        s.recent.set(name, now());
        update({ completed: state.completed + 1, message: `Đã xác minh ${name} lên cấp ${plan.nextLevel}.` });
      }
    } catch {
      if (!s.stopped) stop('Tạm dừng tự nâng: không xác minh được trạng thái game. Không gửi lại.');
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
      update({ active: true, stopping: false, ready: [], completed: 0, message: 'Đang đọc võ công và bật theo dõi thông báo…' });
      try {
        const { target, result, message } = await readGame();
        if (s.stopped) return;
        const snapshot = result?.skillSnapshot;
        if (!target || !snapshot?.skills.length || !count(snapshot.characterLevel) || !count(snapshot.copper)) {
          stop(target ? 'Không xác minh được danh sách võ công hoặc số dư.' : message ?? 'Không có tab game đang mở.');
          return;
        }
        if (snapshot.legacyUpgraderActive) { stop('Hãy tắt script nâng võ công chạy riêng trước khi bật.'); return; }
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
              stop('Tạm dừng tự nâng: có quá nhiều thông báo cùng lúc.');
              return;
            }
            s.queue.set(name, at);
            void drain(s);
          },
          onStop(reason) { if (session === s) stop(reason); },
        });
        if (s.stopped) { s.close(); return; }
        for (const name of ready) if (!s.queue.has(normalize(name))) s.queue.set(normalize(name), null);
        update({ ready, message: 'Đang chờ thông báo luyện đầy. Bạn có thể chuyển tab, nhưng hãy để game và bảng này mở.' });
      } catch {
        if (!s.stopped) stop('Không theo dõi được tab game này. Mở lại bảng rồi thử lại.');
      } finally {
        s.starting = false;
        if (s.stopped) finish(s);
        else void drain(s);
      }
    },
  };
}
