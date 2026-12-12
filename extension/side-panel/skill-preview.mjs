const detailNotes = {
  available: 'Compare these values with the same skill in Võ công. This is not an eligibility check.',
  unknown: 'Some upgrade details are missing or inconsistent. Unknown costs are not zero.',
  capped: 'The client marks this skill as capped. No next-level costs are shown.',
  'not-supported': 'The standard skill upgrade view does not apply to this skill type.',
};

export function createSkillPreview(document, numberFormat) {
  const root = document.getElementById('skill-preview');
  const select = document.getElementById('learned-skill');
  const snapshotNote = document.getElementById('skill-snapshot-note');
  const details = document.getElementById('skill-values');
  const detailNote = document.getElementById('skill-detail-note');

  function option(label, value) {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    return element;
  }

  function showSnapshot(snapshot) {
    root.hidden = !snapshot;
    if (!snapshot) return;
    const { skills, characterLevel } = snapshot;
    select.replaceChildren(option(skills.length ? 'Choose a learned skill' : 'No learned skills could be read', ''));
    for (const skill of [...skills].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.id - b.id)) {
      select.add(option(`${skill.name} (#${skill.id})`, String(skill.id)));
    }
    const charLevel = characterLevel === null ? '' : ` Character level: ${numberFormat.format(characterLevel)}.`;
    snapshotNote.textContent = `Snapshot from ${new Date().toLocaleTimeString()}.${charLevel} Click Read learned skills to refresh.`;
  }

  function showDetails(skill) {
    details.replaceChildren();
    detailNote.textContent = '';
    if (!skill) return;
    const format = value => Number.isSafeInteger(value) ? numberFormat.format(value) : 'Unknown';
    const noNextLevel = skill.details === 'capped' || skill.details === 'not-supported';
    for (const [label, value] of [
      ['Cấp kỹ năng (current skill level)', skill.level],
      ['Đẳng cấp yêu cầu (required character level)', skill.need],
      ['Tiền đồng tiêu hao (đồng cost)', skill.copper],
      ['Chân khí tiêu hao (without Võ Công Đơn)', skill.chi],
    ]) {
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = label;
      definition.textContent = value === null && noNextLevel ? 'Not applicable' : format(value);
      details.append(term, definition);
    }
    detailNote.textContent = detailNotes[skill.details] ?? detailNotes.unknown;
  }

  return { showSnapshot, showDetails };
}
