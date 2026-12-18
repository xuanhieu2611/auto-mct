const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const blocked = reason => ({ ok: false, reason });
export const TEST_CHI_LIMIT = 1000;

// Adapter contract: remainingTraining is the normal chân khí cost, not a tooltip string.
export function previewUpgrade(state, { allowTestChi = false } = {}) {
  const skill = state?.skill;
  if (!nonnegative(skill?.id) || skill.id === 0 || typeof skill.name !== 'string' || !skill.name.trim()) {
    return blocked('Không xác minh được đúng võ công.');
  }
  const { level, requiredCharacterLevel, copperCost, remainingTraining, atCap, canUpgradeWithoutItem } = skill;
  if (![level, requiredCharacterLevel, copperCost, remainingTraining, state.characterLevel, state.copper].every(nonnegative)
      || level === 0 || !Number.isSafeInteger(level + 1) || typeof atCap !== 'boolean') {
    return blocked('Không xác minh được cấp, điều kiện hoặc giá.');
  }
  if (atCap) return blocked('Võ công không nâng thêm được ở cấp nhân vật hiện tại.');
  if (state.characterLevel < requiredCharacterLevel) return blocked('Cấp nhân vật quá thấp.');
  const chiCost = remainingTraining;
  if (chiCost > 0) {
    if (allowTestChi !== true) return blocked('Võ công chưa luyện đầy, lần nâng này sẽ tốn chân khí.');
    if (chiCost >= TEST_CHI_LIMIT) return blocked(`Lần thử chỉ cho phép dưới ${TEST_CHI_LIMIT} chân khí.`);
    if (!nonnegative(state.chi)) return blocked('Không xác minh được số chân khí hiện có.');
    if (state.chi < chiCost) return blocked('Không đủ chân khí.');
  }
  if (canUpgradeWithoutItem !== true) return blocked('Không loại trừ được việc dùng Võ Công Đơn.');
  if (state.copper < copperCost) return blocked('Không đủ đồng.');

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
