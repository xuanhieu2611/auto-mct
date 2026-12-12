function startSkillUpgrader() {
  if (window.__skillUpgrader) return 'Skill upgrader is already running.';
  const panel = document.createElement('div');
  Object.assign(panel.style, {position:'fixed', right:'12px', top:'80px', zIndex:'2147483647', background:'#151515', color:'#fff', padding:'12px', border:'1px solid #777', borderRadius:'8px', font:'13px sans-serif', maxWidth:'320px'});
  const status = document.createElement('div');
  const stop = document.createElement('button');
  stop.textContent = 'Stop skill upgrader';
  stop.style.marginTop = '8px';
  panel.append(status, stop);
  document.body.append(panel);

  const text = e => (e?.textContent || '').trim();
  const visible = e => !!e && e.getClientRects().length > 0;
  const tabs = ['Phái', 'Giang Hồ', 'Kỹ năng khác'];
  const queue = [];
  const seen = new Map();
  const idleMs = 15000, maxRetries = 3;
  let job = null, lastAction = 0, lastInput = 0, retryAfter = 0, stopped = false;
  const log = s => { status.textContent = `Skill upgrader: ${s}`; console.info('[Skill upgrader]', s); };
  function finish(message) {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('pointerdown', onInput, true);
    document.removeEventListener('keydown', onInput, true);
    delete window.__skillUpgrader;
    log(message);
    stop.textContent = 'Dismiss';
    stop.onclick = () => panel.remove();
  }
  stop.onclick = () => finish('Stopped by user. Inspect the game before restarting.');
  function deferJob(reason, preservePanel = false) {
    if (!job) return;
    if (job.phase === 'verify') return finish(`${reason} Upgrade result is uncertain; inspect it before restarting.`);
    if (job.retries >= maxRetries) return finish(`${reason} Retry limit reached for ${job.name}.`);
    const {name, retries, ownedPanel} = job;
    const keepPanel = job.keepPanel || preservePanel;
    job = null;
    queue.unshift({name, retries: retries + 1, ownedPanel, keepPanel});
    retryAfter = Date.now() + idleMs;
    log(`${reason} Waiting for idle before retrying ${name} (${retries + 1}/${maxRetries}). Close other open game windows when ready.`);
  }
  function onInput(e) {
    if (!e.isTrusted || panel.contains(e.target)) return;
    lastInput = Date.now();
    for (const entry of queue) if (entry.ownedPanel?.contains(e.target)) entry.keepPanel = true;
    if (job) deferJob('Game interaction detected.', !!job.ownedPanel?.contains(e.target));
  }
  document.addEventListener('pointerdown', onInput, true);
  document.addEventListener('keydown', onInput, true);
  const click = (el, message) => { lastAction = Date.now(); log(message); el.click(); };
  const gameDialog = () => [...document.querySelectorAll('[role="dialog"], .it-prompt, .npc-dialog, .modal, .dialog, .confirm')].some(visible);
  const otherWindow = allowedPanel => [...document.querySelectorAll('.it-window, .lt-body, .skill-panel')].some(e => e !== allowedPanel && visible(e));
  function collectNotices() {
    for (const el of document.querySelectorAll('.tip-right-line.tip-tu-co')) {
      if (!visible(el)) continue;
      const match = text(el).match(/^Độ luyện\s+(.+?)\s+đã đạt tối đa, hãy thăng cấp!$/i);
      if (!match) continue;
      const name = match[1].trim();
      if (name.length > 100) continue;
      if (!seen.has(name)) queue.push({name, retries:0});
      seen.set(name, Date.now());
    }
    for (const [name, lastSeen] of seen) {
      if (Date.now() - lastSeen > 15000 && job?.name !== name && !queue.some(entry => entry.name === name)) seen.delete(name);
    }
  }
  function requirements(detail) {
    const lines = [...detail.querySelectorAll('.skill-detail-need .lan-line')].map(line => [...line.querySelectorAll('span')].map(text));
    const nonempty = lines.filter(parts => parts.some(Boolean));
    if (nonempty.length !== 3 || nonempty.some(parts => parts.length !== 2)) return null;
    const values = {};
    for (const [label, value] of nonempty) {
      if (!/^\d+$/.test(value)) return null;
      if (/^Đẳng cấp yêu cầu:\s*$/i.test(label)) values.level = Number(value);
      else if (/^Tiền đồng tiêu hao:\s*$/i.test(label)) values.dong = Number(value);
      else if (/^Chân khí tiêu hao:?\s*$/i.test(label)) values.chi = Number(value);
      else return null;
    }
    return Object.keys(values).length === 3 && Object.values(values).every(Number.isSafeInteger) ? values : null;
  }
  function tick() {
    try {
      collectNotices();
      if (!job) {
        if (!queue.length) return;
        const pending = queue[0];
        const ownedPanel = visible(pending.ownedPanel) ? pending.ownedPanel : null;
        if (Date.now() < retryAfter || Date.now() - lastInput < idleMs || gameDialog() || otherWindow(ownedPanel)) return;
        job = {...queue.shift(), ownedPanel, tab:0, scanned:new Set(), phase:ownedPanel ? 'tab' : 'open', started:Date.now()};
      }
      if (Date.now() - job.started > 90000) return deferJob(`Timed out while inspecting ${job.name}.`);
      if (gameDialog()) return deferJob('Unexpected dialog.');
      if (Date.now() - lastAction < 500) return;
      const skillPanel = [...document.querySelectorAll('.skill-panel')].find(visible);
      if (job.phase === 'open') {
        if (skillPanel) return finish('Skill panel opened unexpectedly.');
        const button = document.querySelector('.hud-fn-skill');
        if (!visible(button)) return finish('Cannot find Võ công.');
        job.phase = 'tab';
        click(button, `Opening Võ công for ${job.name}.`);
        job.ownedPanel = [...document.querySelectorAll('.skill-panel')].find(visible) || null;
        return;
      }
      if (!skillPanel) return deferJob('Skill panel closed unexpectedly.');
      if (job.ownedPanel && skillPanel !== job.ownedPanel) return deferJob('Skill panel changed unexpectedly.');
      if (!job.ownedPanel) job.ownedPanel = skillPanel;
      const tab = [...skillPanel.querySelectorAll('.skill-tab')].find(e => text(e) === tabs[job.tab]);
      if (!visible(tab)) return finish(`Cannot find tab ${tabs[job.tab]}.`);
      if (job.phase === 'tab') {
        if (!tab.classList.contains('is-active')) return click(tab, `Searching ${tabs[job.tab]}.`);
        job.phase = 'scan';
      }
      if (!tab.classList.contains('is-active')) return deferJob('Skill tab changed unexpectedly.');
      const detail = skillPanel.querySelector('.skill-detail');
      if (job.phase === 'verify') {
        const level = text(detail?.querySelector('.skill-detail-lv')).match(/^Cấp:\s*(\d+)$/);
        if (text(detail?.querySelector('.skill-detail-name')) !== job.name) return finish('Skill selection changed after upgrade.');
        if (level && Number(level[1]) === job.level + 1) {
          const close = skillPanel.querySelector('.skill-panel-close');
          if (!job.keepPanel && !visible(close)) return finish('Upgrade verified, but cannot close skill panel.');
          const message = `Upgraded ${job.name} to level ${job.level + 1}.`;
          if (job.keepPanel) log(`${message} Leaving your skill panel open.`);
          else click(close, message);
          job = null;
          return;
        }
        if (Date.now() - job.upgradedAt > 10000) return finish('Upgrade was not verified. No retry was sent.');
        return;
      }
      if (job.phase === 'selected') {
        const selected = skillPanel.querySelector('.skill-node.is-selected');
        if (!selected || selected.dataset.skill !== job.selectedId) return deferJob('Skill selection changed unexpectedly.');
        if (text(detail?.querySelector('.skill-detail-name')) === job.name) {
          const level = text(detail.querySelector('.skill-detail-lv')).match(/^Cấp:\s*(\d+)$/);
          const cost = requirements(detail);
          const checkbox = detail.querySelector('.skill-up-check');
          const upgrade = detail.querySelector('.skill-up-btn');
          if (!level || !cost || cost.chi !== 0 || !checkbox || checkbox.className !== 'skill-up-check' || checkbox.getAttribute('aria-checked') === 'true' || !visible(upgrade) || upgrade.disabled) return finish(`Cannot safely upgrade ${job.name}: check costs, selection, and Võ Công Đơn.`);
          job.level = Number(level[1]);
          job.upgradedAt = Date.now();
          job.phase = 'verify';
          return click(upgrade, `Upgrading ${job.name}: ${cost.dong} đồng, 0 chân khí.`);
        }
        job.phase = 'scan';
      }
      if (job.phase === 'scan') {
        const nodes = [...skillPanel.querySelectorAll('.skill-node[data-skill]')].filter(visible);
        if (!nodes.length) return finish(`No skills found in ${tabs[job.tab]}.`);
        const next = nodes.find(e => !job.scanned.has(`${job.tab}:${e.dataset.skill}`));
        if (!next) {
          if (++job.tab >= tabs.length) return finish(`Could not find ${job.name} in the skill tabs.`);
          job.phase = 'tab';
          return;
        }
        const id = next.dataset.skill;
        job.scanned.add(`${job.tab}:${id}`);
        job.selectedId = id;
        job.phase = 'selected';
        return click(next, `Looking for ${job.name} in ${tabs[job.tab]}.`);
      }
    } catch (error) { finish(`Error: ${error.message}`); }
  }
  const timer = setInterval(tick, 500);
  window.__skillUpgrader = {stop: () => finish('Stopped by user.')};
  log('Watching for skill upgrade notifications.');
  tick();
  return 'Skill upgrader started. Use the on-page Stop button to stop it.';
}
