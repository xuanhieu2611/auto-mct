import { RELEASE } from '../build.mjs';

const KEY = 'previewUserView';

// Presentation only. A release shows the user view. A source checkout shows the developer view too:
// controls marked data-dev, in English, and a switch to preview what a release shows.
// Returns `show(api)`, which shows another account's choice; an account's choice is remembered once read.
export function mountView({ document, api }) {
  if (RELEASE) return () => {};
  const body = document.body;
  const toggle = document.getElementById('preview-user-view');
  const badge = document.getElementById('dev-badge');
  const known = new WeakMap();
  let storage;
  function apply(preview) {
    body.dataset.view = preview ? 'user' : 'developer';
    toggle.checked = preview;
    badge.textContent = preview ? 'User view' : 'Developer';
  }
  function show(next) {
    const shown = storage = next.storage.local;
    apply(known.get(shown) ?? false);
    shown.get(KEY).then((saved) => {
      known.set(shown, saved[KEY] === true);
      if (storage === shown) apply(known.get(shown));
    }, () => {});
  }
  body.toggleAttribute('data-developer', true);
  show(api);
  toggle.addEventListener('change', () => {
    apply(toggle.checked);
    known.set(storage, toggle.checked);
    storage.set({ [KEY]: toggle.checked }).catch(() => {});
  });
  return show;
}
