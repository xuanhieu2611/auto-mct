const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const blocked = reason => ({ ok: false, reason });
export const TEST_CHI_LIMIT = 1000;

// Adapter contract: remainingTraining is the normal chân khí cost, not a tooltip string.
export function previewUpgrade(state, { allowTestChi = false } = {}) {
  const skill = state?.skill;
  if (!nonnegative(skill?.id) || skill.id === 0 || typeof skill.name !== 'string' || !skill.name.trim()) {
    return blocked('Could not verify the exact skill.');
  }
  const { level, requiredCharacterLevel, copperCost, remainingTraining, atCap, canUpgradeWithoutItem } = skill;
  if (![level, requiredCharacterLevel, copperCost, remainingTraining, state.characterLevel, state.copper].every(nonnegative)
      || level === 0 || !Number.isSafeInteger(level + 1) || typeof atCap !== 'boolean') {
    return blocked('Could not verify the level, requirements, or cost.');
  }
  if (atCap) return blocked('The skill cannot be upgraded further at the current character level.');
  if (state.characterLevel < requiredCharacterLevel) return blocked('Character level is too low.');
  const chiCost = remainingTraining;
  if (chiCost > 0) {
    if (allowTestChi !== true) return blocked('This upgrade would spend chân khí. Enable the one-time test to allow it.');
    if (chiCost >= TEST_CHI_LIMIT) return blocked(`The test only allows less than ${TEST_CHI_LIMIT} chân khí.`);
    if (!nonnegative(state.chi)) return blocked('Could not verify the current chân khí balance.');
    if (state.chi < chiCost) return blocked('Not enough chân khí.');
  }
  if (canUpgradeWithoutItem !== true) return blocked('Could not rule out use of Võ Công Đơn.');
  if (state.copper < copperCost) return blocked('Not enough đồng.');

  return { ok: true, plan: {
    skillId: skill.id, name: skill.name, level, nextLevel: level + 1,
    requiredCharacterLevel, copperCost, copper: state.copper, characterLevel: state.characterLevel,
    chiCost, chiBefore: chiCost > 0 ? state.chi : null,
  } };
}

export function samePreview(plan, fresh) {
  return fresh.ok && Object.entries(plan).every(([key, value]) => fresh.plan[key] === value);
}

const gainedOneLevel = (plan, state) => state?.skill?.id === plan.skillId && state.skill.level === plan.nextLevel;

// Loot and combat rewards can change đồng independently while the upgrade is in flight.
export function verifyAutomaticUpgrade(plan, state) {
  return plan.chiCost === 0 && gainedOneLevel(plan, state);
}

export function verifyUpgrade(plan, state) {
  return gainedOneLevel(plan, state)
    && state.copper === plan.copper - plan.copperCost
    && (plan.chiCost === 0 || state.chi === plan.chiBefore - plan.chiCost);
}
