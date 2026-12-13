const detailNotes = {
  available: '',
  unknown: 'Upgrade details unavailable. Read skills again to refresh.',
  capped: 'Already at the level cap.',
  'not-supported': 'This skill type cannot be upgraded here.',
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
    snapshotNote.textContent = characterLevel === null ? '' : `Character level ${numberFormat.format(characterLevel)}`;
  }

  function showDetails(skill) {
    details.replaceChildren();
    detailNote.textContent = '';
    if (!skill) return;
    const format = value => Number.isSafeInteger(value) ? numberFormat.format(value) : 'Unknown';
    const noNextLevel = skill.details === 'capped' || skill.details === 'not-supported';
    for (const [label, value] of [
      ['Skill level', skill.level],
      ['Required level', skill.need],
      ['Đồng', skill.copper],
      ['Chân khí', skill.chi],
    ]) {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = label;
      definition.textContent = value === null && noNextLevel ? 'Not applicable' : format(value);
      item.append(term, definition);
      details.append(item);
    }
    detailNote.textContent = detailNotes[skill.details] ?? detailNotes.unknown;
  }

  return { showSnapshot, showDetails };
}
