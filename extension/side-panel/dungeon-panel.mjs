import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { dungeonProbe } from '../game/dungeon-probe.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { DUNGEONS, dungeonById } from '../routines/dungeon.mjs';
import { createDungeonRun } from '../runner/dungeon-run.mjs';

export function mountDungeonPanel({ document, window, api, otherBusy, onChange }) {
  const byId = id => document.getElementById(id);
  const choice = byId('dungeon-choice');
  const check = byId('check-dungeon');
  const start = byId('start-dungeon');
  const stop = byId('stop-dungeon');
  const progress = byId('dungeon-progress');
  const status = byId('dungeon-status');
  const facts = byId('dungeon-facts');
  const badge = byId('dungeon-state');
  const probe = createPageAdapter(api, dungeonProbe);
  const runner = createDungeonRun({ fighter: createCombatAdapter(api), walker: createPageAdapter(api, travelPage), onState: render });
  let checking = false;
  const busy = () => checking || runner.getState().phase !== 'off';

  for (const dungeon of DUNGEONS) {
    const option = document.createElement('option');
    option.value = dungeon.id;
    option.textContent = `${dungeon.name} · cấp ${dungeon.level}`;
    choice.append(option);
  }

  function sync() {
    const locked = busy() || otherBusy();
    choice.disabled = check.disabled = start.disabled = locked;
  }
  function render({ phase, message, progress: counts }) {
    const focused = document.activeElement;
    badge.textContent = {
      starting: 'Starting', clear: 'Clearing', bosses: 'Bosses', exit: 'Leaving', stopping: 'Stopping', off: 'Off',
    }[phase];
    badge.dataset.mode = phase === 'off' ? 'off' : 'on';
    if (message !== status.textContent) status.textContent = message;
    progress.textContent = counts;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  function showFacts({ sceneId, sceneName, size, at, monsters, hud }) {
    const lines = [
      `${sceneName || 'Unknown map'} · ${sceneId ?? '?'}${size ? ` · ${size[0]}×${size[1]} tiles` : ''} · you at (${at[0]}, ${at[1]})`,
      ...monsters.map(group => `${group.name || 'Unnamed'} · mobType ${group.mobType ?? '?'} · ${group.alive} alive${group.dead ? `, ${group.dead} dead` : ''} · farthest ${group.farthest} tiles`),
      monsters.length ? '' : 'No monsters in sight.',
      ...hud.map(line => `HUD: ${line}`),
    ].filter(Boolean);
    facts.replaceChildren(...lines.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    facts.hidden = false;
  }

  check.addEventListener('click', async () => {
    if (check.disabled) return;
    checking = true;
    facts.hidden = true;
    status.textContent = 'Reading the map…';
    sync();
    onChange();
    try {
      const { target, needsH5Access, message } = await probe.prepare();
      if (!target) status.textContent = needsH5Access ? 'Use Read skills to allow H5 access first.' : message;
      else {
        const result = await probe.command(target, '', 'read');
        status.textContent = result.message;
        if (result.facts) showFacts(result.facts);
      }
    } catch {
      status.textContent = 'Could not read the map in this game tab.';
    } finally {
      checking = false;
      sync();
      onChange();
    }
  });
  start.addEventListener('click', event => {
    const dungeon = dungeonById(choice.value);
    if (start.disabled || start.hidden || event.detail >= 2 || !dungeon) return;
    facts.hidden = true;
    void runner.start(dungeon);
  });
  stop.addEventListener('click', () => runner.stop());
  window.addEventListener('pagehide', () => runner.stop());
  sync();
  return { busy, sync };
}
