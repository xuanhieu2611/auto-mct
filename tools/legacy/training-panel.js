async function openTrainingPanel(startTrainer, { start = 'off', radius = 20 } = {}) {
  if (location.origin !== 'https://h5.mongchiton.vn' || location.pathname !== '/choi/') return 'Select the game tab first.';
  if (window.__trainingPanel) return window.__trainingPanel.report();
  if (typeof startTrainer !== 'function' || !Number.isFinite(radius) || radius <= 0) return 'Invalid trainer or radius.';
  if (!window.vlcm?.game?.auto?.state) return 'Wait for the game to load.';

  const root = document.createElement('section');
  root.id = 'pve-training-switcher';
  root.setAttribute('aria-label', 'Training comparison');
  Object.assign(root.style, {
    position: 'fixed', top: '66px', left: '50%', transform: 'translateX(-50%)', zIndex: 2147483647,
    maxWidth: 'calc(100vw - 24px)', width: '340px', background: '#191c20', color: '#fff',
    border: '1px solid #59636d', borderRadius: '8px', padding: '10px', boxSizing: 'border-box', font: '13px/1.4 system-ui, sans-serif',
  });
  const header = document.createElement('strong');
  header.textContent = 'Training comparison';
  const controls = document.createElement('div');
  Object.assign(controls.style, { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' });
  const buttons = {};
  for (const [mode, label] of [['custom', 'Custom'], ['native', 'Tự Đánh'], ['off', 'Stop both'], ['close', 'Close']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = () => { b.blur(); void switchTo(mode); };
    buttons[mode] = b;
    controls.append(b);
  }
  const message = document.createElement('div');
  message.setAttribute('role', 'status');
  const metrics = document.createElement('div');
  metrics.style.whiteSpace = 'pre-line';
  metrics.style.fontVariantNumeric = 'tabular-nums';
  const customStatus = document.createElement('div');
  customStatus.style.color = '#c6d1d9';
  root.append(header, controls, message, metrics, customStatus);
  document.body.append(root);

  const label = { custom: 'Custom', native: 'Tự Đánh', off: 'Both off', unknown: 'Game state unavailable' };
  const game = () => window.vlcm?.game;
  const nativeOn = () => {
    const g = game(), state = g?.auto?.state;
    return !g?.loading && state?.ready && typeof state.isStart === 'boolean' ? state.isStart : null;
  };
  const customOn = () => !!window.__autoTrain?.report().active;
  const otherBot = () => window.__missionBot || window.__dailyMissionBot || window.__trainingTrial?.active || window.__tuDanhBaseline?.report?.().active;
  const modeNow = () => nativeOn() === true ? 'native' : customOn() ? 'custom' : nativeOn() === false ? 'off' : 'unknown';
  let timer, closed = false, busy = false, expected = null, note = '', run = null;
  const last = {};
  const now = () => performance.now();
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  function reconcile() {
    const native = nativeOn();
    if (expected !== null && native === expected) {
      expected = null;
      if (!busy) note = '';
    }
    if (native === true && customOn()) window.__autoTrain.stop();
    const mode = modeNow(), t = now(), attrs = game()?.attr;
    if (run?.mode !== mode) {
      if (run) last[run.mode] = run.sample;
      run = ['native', 'custom'].includes(mode) ? { mode, started: t, startXP: attrs?.exp, level: attrs?.level } : null;
    }
    if (run) {
      const elapsed = Math.max(0, t - run.started);
      const xp = run.level === attrs?.level && Number.isFinite(run.startXP) && Number.isFinite(attrs?.exp) ? attrs.exp - run.startXP : null;
      run.sample = { elapsed, xp };
    }
    return mode;
  }
  function render() {
    if (closed) return;
    const mode = reconcile();
    set(message, note || label[mode]);
    customStatus.hidden = mode === 'native' || !customStatus.textContent;
    for (const key of ['custom', 'native', 'off']) {
      buttons[key].setAttribute('aria-pressed', String(mode === key));
      buttons[key].disabled = busy || expected !== null || mode === key;
    }
    buttons.close.disabled = busy;
    set(metrics, ['custom', 'native'].map(key => {
      const current = run?.mode === key;
      const sample = current ? run.sample : last[key];
      if (!sample) return `${label[key]}: no run yet`;
      const seconds = Math.floor(sample.elapsed / 1000);
      const xp = sample.xp === null ? 'XP unavailable' : `${Math.round(sample.xp).toLocaleString()} XP`;
      const rate = sample.xp !== null && seconds >= 5 ? ` · ${Math.round(sample.xp * 60000 / sample.elapsed).toLocaleString()} XP/min` : '';
      return `${label[key]}${current ? ' (live)' : ''}: ${seconds}s · ${xp}${rate}`;
    }).join('\n'));
  }
  async function setNative(wanted) {
    let state = nativeOn();
    if (expected !== null && state === expected) expected = null;
    if (expected !== null) throw new Error('Waiting for Tự Đánh confirmation. Check the game HUD.');
    if (state === wanted) return;
    const player = window.vlcm?.scene?.main;
    if (state === null || (wanted && (document.hidden || !player?.pkPeace || player.dead))) {
      throw new Error('Game is not ready. Stand in Peace mode to start training.');
    }
    if (wanted && [...document.querySelectorAll('[role=dialog], .npc-dialog')].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')) {
      throw new Error('Close the game dialog before starting Tự Đánh.');
    }
    const toggle = document.querySelector('.hud-autofight');
    if (!toggle?.isConnected || toggle.disabled) throw new Error('Tự Đánh button unavailable.');
    expected = wanted;
    toggle.click();
    const deadline = now() + 3500;
    while ((state = nativeOn()) !== wanted) {
      if (now() >= deadline) throw new Error('Tự Đánh did not confirm. Check the game HUD; no second toggle was sent.');
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    expected = null;
  }
  async function switchTo(target) {
    if (closed || busy || !['custom', 'native', 'off', 'close'].includes(target)) return report();
    busy = true;
    note = 'Switching…';
    render();
    try {
      if (otherBot()) throw new Error('Stop the other automation before using this panel.');
      if (target !== 'custom') {
        window.__autoTrain?.stop();
        reconcile();
      }
      await setNative(target === 'native');
      if (target === 'custom' && !customOn()) {
        if (otherBot()) throw new Error('Stop the other automation before using this panel.');
        const response = startTrainer({ radius, durationMs: Infinity, maxCasts: Infinity, idleTimeoutMs: Infinity, panelRoot: root, statusElement: customStatus });
        if (!customOn()) throw new Error(response || 'Custom trainer could not start.');
      }
      if (target === 'close') {
        closed = true;
        clearInterval(timer);
        root.remove();
        delete window.__trainingPanel;
      }
      note = '';
    } catch (error) {
      note = error.message;
    } finally {
      busy = false;
      render();
    }
    return report();
  }
  function report() {
    return { panelVisible: root.isConnected, mode: modeNow(), note, switching: busy || expected !== null,
      customRunning: customOn(), nativeRunning: nativeOn() };
  }
  window.__trainingPanel = { report, switchTo };
  timer = setInterval(render, 250);
  render();
  return start === 'off' ? report() : switchTo(start);
}
