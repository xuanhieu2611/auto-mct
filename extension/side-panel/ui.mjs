// Presentation only: hint toggles, range stepper, quality swatch, and the running bar.
// The bar only mirrors and forwards to each routine's own stop button, so it never decides anything.
// A section whose routine waits on another running one shrinks to its heading and names that
// routine by its own section heading. Its controls stay locked by the panel's own sync.
export function showHolder(note, heading) {
  note.closest('.sect').toggleAttribute('data-locked', Boolean(heading));
  note.hidden = !heading;
  if (!heading) return note.replaceChildren();
  const name = note.ownerDocument.createElement('span');
  name.textContent = heading.textContent;
  name.lang = heading.lang;
  note.replaceChildren('After ', name, ' stops');
}

export function mountUi(document) {
  const byId = id => document.getElementById(id);

  for (const button of document.querySelectorAll('.q')) {
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded', String(open));
      byId(button.getAttribute('aria-controls')).hidden = !open;
    });
  }

  for (const button of document.querySelectorAll('.stepper [data-step]')) {
    const range = button.closest('.stepper').querySelector('input');
    button.addEventListener('click', () => {
      if (range.disabled) return;
      const next = (Number.parseInt(range.value, 10) || Number(range.defaultValue)) + Number(button.dataset.step);
      range.value = Math.min(Number(range.max), Math.max(Number(range.min), next));
      range.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  const quality = byId('training-loot-quality');
  const swatch = quality.closest('.sel');
  const syncQuality = () => { swatch.dataset.q = quality.value; };
  quality.addEventListener('change', syncQuality);
  syncQuality();

  const bar = byId('running-bar');
  const quote = byId('travel-quote');
  const review = byId('running-review');
  const proxies = [...bar.querySelectorAll('[data-proxy]')].map(button => ({ button, source: byId(button.dataset.proxy) }));
  // A source is a stop button, or a switch whose data-mode says whether it is on, stopping, or off.
  function syncBar() {
    let running = 0;
    for (const { button, source } of proxies) {
      const isSwitch = source.type === 'checkbox';
      button.hidden = isSwitch ? source.dataset.mode === 'off' : source.hidden;
      button.disabled = isSwitch ? source.dataset.mode !== 'on' : source.disabled;
      if (!button.hidden) running++;
    }
    review.hidden = quote.hidden;
    bar.hidden = !running && quote.hidden;
    byId('running-count').textContent = running ? `${running} running` : 'Needs approval';
  }
  for (const { button, source } of proxies) button.addEventListener('click', () => source.click());
  review.addEventListener('click', () => {
    quote.scrollIntoView({ block: 'center' });
    quote.focus({ preventScroll: true });
  });
  const observer = new MutationObserver(syncBar);
  for (const element of [quote, ...proxies.map(({ source }) => source)]) {
    observer.observe(element, { attributes: true, attributeFilter: ['hidden', 'disabled', 'data-mode'] });
  }
  syncBar();
}
