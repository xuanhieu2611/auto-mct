// Presentation only: tabs, hint toggles, range stepper, quality swatch, links between tabs, and the running bar.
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
  note.replaceChildren('Chờ ', name, ' dừng');
}

export function mountUi(document) {
  const byId = id => document.getElementById(id);

  // Tabs follow the ARIA tabs pattern: arrows, Home, and End move between them.
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const tabFor = panelId => tabs.find(tab => tab.getAttribute('aria-controls') === panelId);
  function selectTab(selected) {
    for (const tab of tabs) {
      const on = tab === selected;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).hidden = !on;
    }
  }
  const selectedPanel = () => tabs.find(tab => tab.getAttribute('aria-selected') === 'true')?.getAttribute('aria-controls');
  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const index = tabs.indexOf(tab);
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs.at(next % tabs.length);
      selectTab(target);
      target.focus();
    });
  }
  // Opens another tab at the control a link names, opening the settings it sits in.
  function reveal(panelId, element) {
    selectTab(tabFor(panelId));
    if (!element) return;
    for (let parent = element.closest('details'); parent; parent = parent.parentElement?.closest('details')) parent.open = true;
    element.scrollIntoView({ block: 'center' });
    element.focus({ preventScroll: true });
  }
  for (const link of document.querySelectorAll('[data-goto]')) {
    link.addEventListener('click', () => reveal(link.dataset.goto, link.dataset.focus && byId(link.dataset.focus)));
  }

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
  const showQuote = () => reveal('trip', quote);
  let quoteShown = false;
  // A source is a stop button, or a switch whose data-mode says whether it is on, stopping, or off.
  // Each running routine also marks its tab, and a teleport waiting for approval opens its tab, since it expires.
  function syncBar() {
    let running = 0;
    for (const tab of tabs) tab.toggleAttribute('data-running', false);
    for (const { button, source } of proxies) {
      const isSwitch = source.type === 'checkbox';
      button.hidden = isSwitch ? source.dataset.mode === 'off' : source.hidden;
      button.disabled = isSwitch ? source.dataset.mode !== 'on' : source.disabled;
      if (!button.hidden) {
        running++;
        tabFor(button.dataset.tab)?.toggleAttribute('data-running', true);
      }
    }
    if (!quote.hidden) tabFor('trip').toggleAttribute('data-running', true);
    review.hidden = quote.hidden;
    bar.hidden = !running && quote.hidden;
    byId('running-count').textContent = running ? `${running} đang chạy` : 'Cần duyệt';
    if (!quote.hidden && !quoteShown && selectedPanel() !== 'trip') showQuote();
    quoteShown = !quote.hidden;
  }
  for (const { button, source } of proxies) button.addEventListener('click', () => source.click());
  review.addEventListener('click', showQuote);
  const observer = new MutationObserver(syncBar);
  for (const element of [quote, ...proxies.map(({ source }) => source)]) {
    observer.observe(element, { attributes: true, attributeFilter: ['hidden', 'disabled', 'data-mode'] });
  }
  syncBar();
}
