import { spareNames } from './training-settings.mjs';

// A list of exact names, shown as chips that a click removes, with a small box at the end that adds more: Enter or
// leaving the box adds what was typed, and commas split it. The box is `id` and the chips go in `${id}-list`. `label`
// names the list for screen readers, and `mark` is a short word shown on each chip. The list has no change event of its
// own: every edit goes through the box's `change`, which bubbles once the list is up to date, so whoever listens around
// it reads the new names.
export function mountNameList({ document, id, label, mark = '' }) {
  const box = document.getElementById(id);
  const list = document.getElementById(`${id}-list`);
  let names = [];
  let chips = [];

  function render() {
    chips = names.map((name, index) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'name';
      chip.disabled = box.disabled;
      chip.setAttribute('aria-label', `Bỏ ${name} khỏi ${label}`);
      const text = document.createElement('span');
      text.textContent = name;
      if (mark) {
        const kind = document.createElement('small');
        kind.textContent = mark;
        chip.append(kind);
      }
      chip.append(text);
      chip.addEventListener('click', () => {
        if (chip.disabled) return;
        names = names.filter((_, i) => i !== index);
        render();
        (chips[index] ?? chips.at(-1) ?? box).focus();
        box.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return chip;
    });
    list.replaceChildren(...chips);
  }
  box.addEventListener('change', () => {
    const typed = spareNames(box.value);
    box.value = '';
    if (!typed.length) return;
    names = spareNames([...names, ...typed]);
    render();
  });

  return {
    names: () => names,
    // Shows a saved list and drops anything half typed.
    set(next) {
      names = spareNames(next);
      box.value = '';
      render();
    },
    lock(locked) {
      box.disabled = locked;
      for (const chip of chips) chip.disabled = locked;
    },
  };
}
