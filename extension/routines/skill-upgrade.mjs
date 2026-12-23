const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const blocked = reason => ({ ok: false, reason });

// Adapter contract: remainingTraining is the normal chân khí cost, not a tooltip string. An upgrade that would
// spend chân khí is never planned.
export function previewUpgrade(state) {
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
  if (remainingTraining > 0) return blocked('Võ công chưa luyện đầy, lần nâng này sẽ tốn chân khí.');
  if (canUpgradeWithoutItem !== true) return blocked('Không loại trừ được việc dùng Võ Công Đơn.');
  if (state.copper < copperCost) return blocked('Không đủ đồng.');

  return { ok: true, plan: {
    skillId: skill.id, name: skill.name, level, nextLevel: level + 1,
    requiredCharacterLevel, copperCost, copper: state.copper, characterLevel: state.characterLevel,
    chiCost: remainingTraining,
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

// The demo also checks the exact đồng debit, since nothing else changes its balance.
export function verifyUpgrade(plan, state) {
  return gainedOneLevel(plan, state) && state.copper === plan.copper - plan.copperCost;
}
