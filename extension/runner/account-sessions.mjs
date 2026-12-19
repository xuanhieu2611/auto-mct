import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { crossPage } from '../game/cross-page.mjs';
import { dungeonEntryPage } from '../game/dungeon-entry-page.mjs';
import { dungeonProbe } from '../game/dungeon-probe.mjs';
import { inspectActiveTab, inspectPinnedSkills } from '../game/inspect.mjs';
import { leavePage } from '../game/leave-page.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createDungeonSession } from './dungeon-session.mjs';
import { createSkillSession } from './skill-session.mjs';
import { createTrainingSession } from './training-session.mjs';

// One account's routine sessions, built on that account's `api`: Võ công, Phó bản, and Tự Đánh with its
// walk back after a death. The extension's panel builds them itself; the desktop app builds one set per account
// in its session host, apart from any panel.
export function createAccountSessions(api) {
  const skill = createSkillSession({
    inspect: includeSkills => inspectActiveTab(api, includeSkills),
    readPinned: target => inspectPinnedSkills(api, target),
    watch: (target, handlers) => watchSkillNotices(api, target, handlers),
    upgrades: createNativeUpgrade(api),
  });
  const dungeon = createDungeonSession({
    fighter: createCombatAdapter(api), walker: createPageAdapter(api, travelPage), leaver: createPageAdapter(api, leavePage),
    prober: createPageAdapter(api, dungeonProbe), crosser: createPageAdapter(api, crossPage),
    entrant: createPageAdapter(api, dungeonEntryPage),
  });
  const training = createTrainingSession({
    combat: createCombatAdapter(api),
    walker: createPageAdapter(api, travelPage),
    teleport: createPageAdapter(api, teleportPage),
    storage: api.storage.local,
    otherBusy: () => skill.busy() || dungeon.busy(),
  });
  return { training, dungeon, skill };
}
