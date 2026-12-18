import { RELEASE } from '../build.mjs';

const KEY = 'previewUserView';

// Presentation only. A release shows the user view. A source checkout shows the developer view too:
// controls marked data-dev, in English, and a switch to preview what a release shows.
export function mountView({ document, api }) {
  if (RELEASE) return;
  const body = document.body;
  const toggle = document.getElementById('preview-user-view');
  const badge = document.getElementById('dev-badge');
  const storage = api.storage.local;
  function apply(preview) {
    body.dataset.view = preview ? 'user' : 'developer';
    toggle.checked = preview;
    badge.textContent = preview ? 'User view' : 'Developer';
  }
  body.toggleAttribute('data-developer', true);
  apply(false);
  storage.get(KEY).then(saved => apply(saved[KEY] === true), () => {});
  toggle.addEventListener('change', () => {
    apply(toggle.checked);
    storage.set({ [KEY]: toggle.checked }).catch(() => {});
  });
}
