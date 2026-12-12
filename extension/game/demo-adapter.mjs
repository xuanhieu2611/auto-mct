// Fake character. Nothing in this adapter reads from or writes to the game.
export function createDemoAdapter() {
  const state = {
    characterLevel: 20,
    copper: 3000,
    skill: {
      id: 1, name: 'Demo skill', level: 4, requiredCharacterLevel: 5,
      copperCost: 400, remainingTraining: 0, atCap: false, canUpgradeWithoutItem: true,
    },
  };
  return {
    async readSkill() { return structuredClone(state); },
    async submitUpgrade({ skillId, useItem, signal }) {
      signal.throwIfAborted();
      if (skillId !== state.skill.id || useItem !== false) throw new Error('Invalid demo action');
      state.copper -= state.skill.copperCost;
      state.skill.level++;
      state.skill.requiredCharacterLevel++;
      state.skill.copperCost = state.skill.level * 100;
      state.skill.atCap = state.skill.level >= state.characterLevel;
    },
  };
}
