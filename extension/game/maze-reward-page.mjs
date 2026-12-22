// On floor 16 only, select the H5 client's own maze reward function from the NPC's menu.
// No direct game requests, no dialog confirmation, and no retry after choosing the function.
export function mazeRewardPage(command, origin, characterId, runId, { loadSeq, experience, runsHidden } = {}) {
  const key = Symbol.for('auto-mct.maze-reward');
  const report = (message, claimed = false) => ({ active: false, message, claimed });
  const pending = message => ({ active: true, message });
  if (location.origin !== origin || !['/choi', '/choi/'].includes(location.pathname)) return report('Trang game đã thay đổi.');
  const previous = window[key];
  if (command === 'status' || command === 'stop') {
    if (previous?.runId !== runId) return report('Không có lượt nhận phần thưởng tầng 16.');
    return command === 'stop' ? previous.stop() : previous.poll();
  }
  if (command !== 'start' || previous || !Number.isSafeInteger(loadSeq)) return report('Không thể bắt đầu nhận phần thưởng tầng 16.');

  const npcId = 1740;
  const func = 24;
  const client = window.vlcm;
  const { game, scene, bus } = client ?? {};
  const player = scene?.main;
  const actor = scene?.chars?.get?.(0xc0000000 + npcId);
  const sameFloor = () => window.vlcm === client && client.scene === scene && game?.self?.id === characterId
    && client.socket?.open === true && !game.loading && game.loadSeq === loadSeq && scene.info?.id === 20191
    && scene.main === player && player && !player.dead;
  const ready = () => sameFloor() && game.canAct === true && !player.moving && !game.route && !game.keyWalking
    && game.travelActive?.() !== true && game.auto?.state?.isStart !== true
    && !window[Symbol.for('auto-mct.combat-run')]?.status?.().active
    && (runsHidden === true || document.visibilityState === 'visible');
  const near = () => actor?.kind === 2 && actor.cfgId === npcId && scene.chars.get(0xc0000000 + npcId) === actor
    && Math.max(Math.abs(player.tx - actor.tx), Math.abs(player.ty - actor.ty)) <= 4;
  const dialog = () => [...document.querySelectorAll('.pb-alert, .pb-ask, .pb-lenh, dialog[open], [role="dialog"][aria-modal="true"], button, [role="button"]')]
    .some(el => (!el.matches('button, [role="button"]') || ['Xác nhận', 'Đồng ý'].includes(el.textContent?.trim()))
      && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');
  const readable = () => Number.isFinite(game.attr?.exp) && Number.isSafeInteger(game.attr?.level);
  if (!ready() || !near() || !readable() || dialog() || typeof game.interact !== 'function'
    || !['on', 'off', 'emit'].every(method => typeof bus?.[method] === 'function')) {
    return report('Không thể nhận phần thưởng tầng 16. Hãy kiểm tra NPC trong game.');
  }

  let choice = null;
  let sent = false;
  let deadline = Date.now() + 5000;
  let listening = true;
  let lease, level, exp;
  const onMenu = event => {
    if (choice || event?.handled || event?.npcId !== npcId || !ready() || !near() || dialog()) return;
    const options = event.menu?.funcs?.filter?.(item => item?.id === func);
    if (options?.length !== 1 || typeof options[0].name !== 'string' || !options[0].name.trim()) return;
    choice = { npcId, func, name: options[0].name, handled: false };
    event.handled = true;
  };
  const detach = () => { if (listening) { listening = false; bus.off('npc:menu-open', onMenu); } };
  const end = (message, claimed) => {
    detach();
    clearTimeout(lease);
    delete window[key];
    return report(message, claimed);
  };
  const stop = () => end(sent ? 'Đã dừng. Yêu cầu nhận phần thưởng tầng 16 có thể đã gửi.' : 'Đã dừng.');
  const renew = () => { clearTimeout(lease); lease = setTimeout(stop, 2000); };
  const verifying = 'Đang kiểm tra phần thưởng tầng 16…';
  function poll() {
    renew();
    if (!sameFloor() || dialog()) return end('Game đã thay đổi hoặc đang có hộp thoại. Hãy kiểm tra phần thưởng tầng 16.');
    if (sent) {
      if (readable() && (game.attr.level > level || (game.attr.level === level && game.attr.exp > exp))) {
        return end('Đã ghi nhận kinh nghiệm ở tầng 16.', true);
      }
      return Date.now() >= deadline ? end('Chưa xác nhận được phần thưởng tầng 16. Hãy kiểm tra NPC trong game.') : pending(verifying);
    }
    if (!ready() || !near() || !readable() || Date.now() >= deadline) {
      return end('Không đọc được lựa chọn nhận phần thưởng tầng 16. Hãy kiểm tra NPC trong game.');
    }
    if (!choice) return pending('Đang nói chuyện với NPC tầng 16…');
    detach();
    ({ exp, level } = Number.isFinite(experience?.exp) && Number.isSafeInteger(experience?.level) ? experience : game.attr);
    sent = true;
    deadline = Date.now() + 5000;
    try { bus.emit('npc:function', choice); }
    catch { return end('Không xác nhận được yêu cầu nhận phần thưởng tầng 16.'); }
    return choice.handled ? pending(verifying) : end('Game không xử lý lựa chọn nhận phần thưởng tầng 16.');
  }
  window[key] = { runId, poll, stop };
  renew();
  bus.on('npc:menu-open', onMenu);
  try { game.interact(actor); }
  catch { return end('Không nói chuyện được với NPC tầng 16.'); }
  return pending('Đang nói chuyện với NPC tầng 16…');
}
