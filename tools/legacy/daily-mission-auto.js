function startMissionBot(mode = 'daily') {
  const modes = {
    daily: {label: 'Daily', task: '3002', name: 'Nhiệm Vụ Ngày', limit: 20},
    weekly: {label: 'Weekly', task: '3001', name: 'Nhiệm Vụ Tuần', limit: 200}
  };
  const config = modes[mode];
  if (!config) return 'Unknown mission mode. Use daily or weekly.';
  if (window.__dailyMissionBot || window.__missionBot) return 'A mission bot is already running.';

  const panel = document.createElement('div');
  Object.assign(panel.style, {position:'fixed', right:'12px', top:'12px', zIndex:'2147483647', background:'#151515', color:'#fff', padding:'12px', border:'1px solid #777', borderRadius:'8px', font:'13px sans-serif', maxWidth:'290px'});
  const status = document.createElement('div');
  const stop = document.createElement('button');
  stop.textContent = `Stop ${mode} bot`;
  stop.style.marginTop = '8px';
  panel.append(status, stop);
  document.body.append(panel);

  let lastAction = 0, lastSignature = '', lastChange = Date.now();
  let initialRound = null, travelKey = '', targetKey = '', targetStarted = 0, autoCheckedKey = '';
  let travelPosition = '', positionChangedAt = Date.now(), travelAttempts = 0;
  const text = e => e?.textContent?.trim() || '';
  const visible = e => !!e && e.getClientRects().length > 0;
  const buttons = () => [...document.querySelectorAll('button')].filter(visible);
  const log = message => { status.textContent = `${config.label} bot: ${message}`; console.info(`[${config.label} bot]`, message); };
  const finish = message => {
    clearInterval(timer);
    delete window.__missionBot;
    log(message);
    const resume = document.createElement('button');
    resume.textContent = 'Continue';
    resume.style.margin = '8px 8px 0 0';
    resume.onclick = () => { panel.remove(); startMissionBot(mode); };
    panel.insertBefore(resume, stop);
    stop.textContent = 'Dismiss';
    stop.onclick = () => panel.remove();
  };
  stop.onclick = () => finish('Stopped by user.');
  const click = (element, message) => { lastAction = Date.now(); log(message); element.click(); };
  function clickSceneEntity(entity, label) {
    const scene = window.vlcm?.scene;
    const canvas = document.querySelector('#game');
    if (!scene?.r || !canvas || !entity) return false;
    const x = Math.round(entity.px - scene.r._camX);
    const y = Math.round(entity.py - 50 - scene.r._camY);
    const opts = {bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', view: window};
    lastAction = Date.now();
    log(label);
    canvas.dispatchEvent(new PointerEvent('pointerdown', opts));
    canvas.dispatchEvent(new PointerEvent('pointerup', {...opts, buttons: 0}));
    canvas.dispatchEvent(new MouseEvent('click', opts));
    return true;
  }
  function clickCatchTarget(name) {
    const scene = window.vlcm?.scene;
    const self = scene?.list?.find(e => e.isSelf);
    if (!scene?.list || !self) return finish('Cannot see characters for a catch objective.');
    const matches = scene.list.filter(e => !e.isSelf && !e.dead && (e.name || '').includes(name));
    if (!matches.length) return null;
    matches.sort((a, b) => Math.hypot(a.px - self.px, a.py - self.py) - Math.hypot(b.px - self.px, b.py - self.py));
    return clickSceneEntity(matches[0], `Clicking ${name}.`) ? undefined : null;
  }
  function nearestNpc() {
    const scene = window.vlcm?.scene;
    const self = scene?.list?.find(e => e.isSelf);
    if (!scene?.list || !self) return null;
    const npcs = scene.list.filter(e => e.kind === 2 && !e.dead && e !== self);
    npcs.sort((a, b) => Math.hypot(a.tx - self.tx, a.ty - self.ty) - Math.hypot(b.tx - self.tx, b.ty - self.ty));
    const npc = npcs[0];
    if (!npc || Math.hypot(npc.tx - self.tx, npc.ty - self.ty) > 8) return null;
    return npc;
  }
  function travelTo(link, key, label) {
    const now = Date.now();
    const position = text(document.querySelector('.minimap-pos'));
    if (!position) return finish('Cannot read character position for travel monitoring.');
    if (travelKey !== key) {
      travelKey = key; travelAttempts = 1; travelPosition = position; positionChangedAt = now;
      return click(link, label);
    }
    if (position !== travelPosition) { travelPosition = position; positionChangedAt = now; }
    const travelling = visible(document.querySelector('.wm-banner'));
    const stationaryFor = now - positionChangedAt;
    if (stationaryFor < (travelling ? 60000 : 30000)) return;
    if (travelAttempts >= 4) return finish('Unable to reach the mission NPC after 3 retries.');
    travelAttempts++; positionChangedAt = now;
    return click(link, `Retrying NPC travel (${travelAttempts - 1}/3).`);
  }

  function tick() {
    try {
      const quest = document.querySelector(`.tt-quest.tt-loop[data-task="${config.task}"]`);
      if (!visible(quest)) return finish('Mission tracker unavailable. Open it and restart.');
      const q = text(quest);
      const count = q.match(/Lần\s*\[(\d+)\s*\/\s*(\d+)\]/);
      const round = Number(count?.[1]);
      if (!round || Number(count?.[2]) !== config.limit || round > config.limit) return finish(`Could not read the ${mode} mission count.`);
      if (initialRound === null) initialRound = round;
      const rewardPanel = [...document.querySelectorAll('.lt-body')].find(visible);
      const level = Number(text(rewardPanel?.querySelector('.lt-c-prize-lv')));
      const signature = [q, rewardPanel ? level : '', buttons().map(text).filter(t => t.includes(config.name) || t.includes('Đồng ý')).join('|')].join(';');
      if (signature !== lastSignature) { lastSignature = signature; lastChange = Date.now(); }
      if (Date.now() - lastChange > 8 * 60 * 1000) return finish('No mission progress for 8 minutes.');
      if (Date.now() - lastAction < 3500) return;
      if (round < initialRound) return finish('Mission count reset unexpectedly.');

      const collectLine = [...quest.querySelectorAll('.tt-line')].find(e => text(e.querySelector('.q-label')) === 'Thu thập');
      const collectItem = text(collectLine?.querySelector('.q-link.q-go'));
      const buy = document.querySelector('.it-prompt-ok');
      if (visible(buy) && text(buy) === 'Đồng ý') {
        const body = text(document.querySelector('.it-prompt-body'));
        const need = text(collectLine).match(/\((\d+)\s*\/\s*(\d+)\)/)?.[2];
        const qty = document.querySelector('.it-prompt-input')?.value;
        if (!collectItem || !body.includes(collectItem) || qty !== need) return finish(`Unexpected purchase prompt: ${body}`);
        return click(buy, `Buying ${qty} ${collectItem}.`);
      }
      const confirm = buttons().find(b => text(b) === 'Đồng ý');
      if (confirm) {
        const dialog = confirm.closest('[role="dialog"], .modal, .dialog, .confirm') || confirm.parentElement?.parentElement;
        const details = text(dialog).replace(/\s+/g, ' ').slice(0, 250);
        if (mode === 'daily' && rewardPanel && details.includes('Thưởng Phạt Lệnh') && level < 10) return click(confirm, 'Confirming reward increase using Thưởng Phạt Lệnh.');
        return finish(`Unexpected confirmation: ${details || 'Please inspect the game dialog.'}`);
      }
      if (rewardPanel) {
        if (mode === 'weekly') {
          const target = text(rewardPanel.querySelector('.lt-c-target .q-link.q-go'));
          const trackerTarget = text(quest.querySelector('.tt-line .q-label')?.parentElement?.querySelector('.q-link.q-go'));
          const acceptButton = rewardPanel.querySelector('.lt-c-ok');
          const weeklyPanel = text(rewardPanel).includes('Mỗi tuần tối đa có thể nhận 200 nhiệm vụ');
          if (!weeklyPanel || Number(text(rewardPanel.querySelector('.lt-c-accept'))) !== round || !target || target !== trackerTarget || text(acceptButton) !== 'Nhận nhiệm vụ' || !visible(acceptButton)) {
            return finish('Unrecognized weekly mission panel. Please inspect it.');
          }
          return click(acceptButton, `Proceeding with weekly mission ${round}/${config.limit} at its current reward level.`);
        }
        if (!Number.isInteger(level) || level < 1 || level > 10) return finish('Cannot read reward level.');
        if (level < 10) return click(rewardPanel.querySelector('.lt-c-richer'), `Increasing reward level ${level}/10.`);
        return click(rewardPanel.querySelector('.lt-c-ok'), 'Accepting mission at reward level 10.');
      }
      const submit = document.querySelector('.lt-submit-ok');
      if (visible(submit) && q.includes('Có thể trả')) {
        if (mode !== 'daily') return finish('Weekly item submission requires inspection.');
        const chosen = text(document.querySelector('.lt-ride-row.is-select .lt-ride-name')) || 'the mission item';
        return click(submit, `Submitting ${chosen} for mission ${round}/${config.limit}.`);
      }
      const turnIn = buttons().find(b => text(b).includes(config.name) && /\(giao\)/.test(text(b)));
      if (turnIn && q.includes('Có thể trả')) return click(turnIn, `Turning in mission ${round}/${config.limit}.`);
      const accept = buttons().find(b => text(b).includes(config.name) && /\(nhận\)/.test(text(b)));
      if (accept && q.includes('Chưa nhận')) return click(accept, `Accepting mission ${round}/${config.limit}.`);
      if (q.includes('Có thể trả')) {
        const shopClose = document.querySelector('.it-window.it-shop .it-close');
        if (visible(shopClose)) return click(shopClose, 'Closing the shop before turn-in.');
        const link = [...quest.querySelectorAll('.tt-line')].find(e => text(e).includes('Trả nhiệm vụ'))?.querySelector('.q-link.q-go');
        if (!link) return finish('Cannot find the turn-in link.');
        const key = `${round}:return`;
        return travelTo(link, key, `Travelling to turn in mission ${round}/${config.limit}.`);
      }
      if (q.includes('Chưa nhận')) {
        const link = quest.querySelector('.q-link.q-go');
        if (!link) return finish('Cannot find the mission NPC link.');
        const key = `${round}:accept`;
        return travelTo(link, key, `Travelling to mission NPC for ${round}/${config.limit}.`);
      }
      if (q.includes('Chưa xong')) {
        if (collectLine) {
          if (!collectItem) return finish('Cannot read the collection item.');
          const shopCell = [...document.querySelectorAll('.it-shop-cell')].find(e => visible(e) && text(e.querySelector('.it-shop-name')) === collectItem);
          if (shopCell) return click(shopCell, `Selecting ${collectItem} in the shop.`);
          const trade = [...document.querySelectorAll('.npc-btn-text')].find(e => visible(e) && text(e).includes('Giao dịch'));
          if (trade) return click(trade.closest('button') || trade, `Trading with the merchant for ${collectItem}.`);
          if (visible(document.querySelector('.npc-dialog'))) return finish('The NPC dialog has no trade option.');
          const merchant = nearestNpc();
          if (merchant) return clickSceneEntity(merchant, `Clicking merchant ${(merchant.name || '').trim()}.`);
          const collectLink = collectLine.querySelector('.q-link.q-go');
          if (!collectLink) return finish(`Cannot find the link for ${collectItem}.`);
          return travelTo(collectLink, `${round}:collect:${collectItem}`, `Travelling to buy ${collectItem}.`);
        }
        const catchLine = [...quest.querySelectorAll('.tt-line')].find(e => text(e.querySelector('.q-label')) === 'Bắt');
        if (catchLine) {
          const catchLink = catchLine.querySelector('.q-link.q-go');
          const catchName = text(catchLink);
          if (!catchName) return finish('Cannot read the catch target.');
          const key = `${round}:catch:${catchName}`;
          if (targetKey === key && Date.now() - targetStarted < 8000) {
            status.textContent = `${config.label} bot: Mission ${round}/${config.limit} - catching ${catchName}.`;
            return;
          }
          targetKey = key;
          targetStarted = Date.now();
          if (clickCatchTarget(catchName) !== null) return;
          if (!catchLink) return finish(`Cannot find ${catchName} on screen.`);
          return travelTo(catchLink, key, `Travelling toward ${catchName}.`);
        }
        const line = [...quest.querySelectorAll('.tt-line')].find(e => text(e).includes('Đánh bại'));
        const target = line?.querySelector('.q-link.q-go');
        if (!target) return finish('Unsupported mission objective. Please inspect it.');
        const key = `${round}:${text(target)}`;
        if (targetKey !== key) { targetKey = key; targetStarted = Date.now(); return click(target, `Travelling to ${text(target)}. Waiting for combat.`); }
        const travelling = visible(document.querySelector('.wm-banner'));
        if (autoCheckedKey !== key && !travelling && Date.now() - targetStarted > 8000) {
          const tip = document.querySelector('.af-tip');
          const autoButton = document.querySelector('.hud-autofight');
          if (!tip || !autoButton) return finish('Cannot determine auto-attack state.');
          autoCheckedKey = key;
          if (!visible(tip)) return click(autoButton, 'Enabling auto-attack using the in-game button.');
        }
        status.textContent = `${config.label} bot: Mission ${round}/${config.limit} - ${text(line)}. Waiting for combat.`;
        return;
      }
      finish('Unrecognized mission state.');
    } catch (error) { finish(`Error: ${error.message}`); }
  }
  const timer = setInterval(tick, 1000);
  window.__missionBot = { stop: () => finish('Stopped by user.') };
  log('Starting. Keep this tab open.');
  tick();
  return `${config.label} mission bot started. Use the on-page Stop button to stop it.`;
}
