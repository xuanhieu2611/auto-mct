import { mountScrollArea } from './scroll-area.mjs';
import { mountSettingsList } from './settings-list.mjs';

// Presentation only: tabs, the dock, the scroll areas, the Cài đặt sections, hint toggles, range stepper, quality swatch,
// links between tabs, and the running bar. The bar only mirrors and forwards to each routine's own stop button, so it never decides anything.

// A routine that waits on another running one says so: `note` reads "Chờ X dừng" with X the routine's name, and
// is hidden while none holds it. The controls stay locked by the panel's own sync.
export function showHolder(note, name) {
  const text = name ? `Chờ ${name} dừng` : '';
  if (note.textContent !== text) note.textContent = text;
  note.hidden = !text;
}

const MODE_KEY = 'trainMode';

// Luyện shows Tự Đánh or Tự PK: each `[data-train-mode]` view (that mode's controls and dock buttons) shows only for
// its mode, picked by the `[data-train-mode-pick]` buttons. The pick is remembered per account, Tự Đánh until one is
// made. `onChange()` hears every switch. Returns `select(mode)`, which shows a mode without remembering it, and
// `show(api)`, which shows another account's pick.
export function mountTrainMode({ document, api, onChange = () => {} }) {
  const picks = [...document.querySelectorAll('[data-train-mode-pick]')];
  const views = [...document.querySelectorAll('[data-train-mode]')];
  const known = new WeakMap();
  let storage;
  function select(mode) {
    for (const pick of picks) pick.setAttribute('aria-pressed', String(pick.dataset.trainModePick === mode));
    for (const view of views) view.hidden = view.dataset.trainMode !== mode;
    onChange();
  }
  for (const pick of picks) {
    pick.addEventListener('click', () => {
      const mode = pick.dataset.trainModePick;
      select(mode);
      known.set(storage, mode);
      storage.set({ [MODE_KEY]: mode }).catch(() => {});
    });
  }
  function show(next) {
    const shown = storage = next.storage.local;
    select(known.get(shown) ?? 'training');
    if (known.has(shown)) return;
    shown.get(MODE_KEY).then((saved) => {
      // A pick made while the saved one was on its way wins.
      if (known.has(shown)) return;
      known.set(shown, saved[MODE_KEY] === 'pk' ? 'pk' : 'training');
      if (storage === shown) select(known.get(shown));
    }, () => {});
  }
  show(api);
  return { select, show };
}

// Returns `reveal(element)`, which opens the tab and the Cài đặt section an element sits in and brings it into view, and
// `syncSettings()`, which updates the Cài đặt summaries that no routine's panel writes, `show(api)`, which shows
// another account's choice of Tự Đánh or Tự PK, and for the app's shortcuts `pressStart()`, `openSettings()`, and
// `hintShortcuts(mac)`, which names the keys on the dock's buttons.
export function mountUi(document, api) {
  const byId = id => document.getElementById(id);

  // Only the content between the top bar and the dock scrolls. The activity logs scroll on their own too.
  const scroller = byId('scroller');
  const scrollArea = mountScrollArea(scroller);
  for (const list of document.querySelectorAll('.events')) mountScrollArea(list);
  const settings = mountSettingsList({ document, scroller });

  // Tabs follow the ARIA tabs pattern: arrows, Home, and End move between them. The dock shows the selected tab's
  // main button, and a tab without one, such as Cài đặt, has no dock.
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const tabFor = panelId => tabs.find(tab => tab.getAttribute('aria-controls') === panelId);
  const dock = byId('dock');
  function selectTab(selected) {
    const panelId = selected.getAttribute('aria-controls');
    for (const tab of tabs) {
      const on = tab === selected;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      byId(tab.getAttribute('aria-controls')).hidden = !on;
    }
    let docked = false;
    for (const group of dock.children) {
      group.hidden = group.dataset.dock !== panelId;
      docked ||= !group.hidden;
    }
    dock.hidden = !docked;
    scroller.scrollTop = 0;
    scrollArea.refresh();
  }
  const mode = mountTrainMode({ document, api, onChange: () => scrollArea.refresh() });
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
  // Opens another tab at the control a link names, opening the settings it sits in. A link within the tab it opens
  // keeps the scroll position, so the control scrolls into view from where the player is.
  function reveal(panelId, element) {
    const tab = tabFor(panelId);
    if (tab.getAttribute('aria-selected') !== 'true') selectTab(tab);
    if (!element) return;
    const section = settings.sectionOf(element);
    if (section) return settings.open(section, element.closest('.row, .field'), element);
    const view = element.closest('[data-train-mode]')?.dataset.trainMode;
    if (view) mode.select(view);
    for (let parent = element.closest('details'); parent; parent = parent.parentElement?.closest('details')) parent.open = true;
    if (scroller.contains(element)) scrollArea.center(element);
    element.focus({ preventScroll: true });
  }
  // Presses the dock's start button on screen. There is none to press on Cài đặt or while the tab's routine runs, and a
  // disabled one, such as one waiting for another routine, does nothing, so this never does more than a click would.
  // The keys don't take the focus from a box being typed in as a click does, so it is left first and counts.
  function pressStart() {
    if (scroller.contains(document.activeElement)) document.activeElement.blur();
    [...dock.querySelectorAll('[id^="start-"]')].find(button => !button.closest('[hidden]'))?.click();
  }
  function openSettings() {
    const tab = tabFor('settings');
    if (tab.getAttribute('aria-selected') !== 'true') selectTab(tab);
    tab.focus();
  }
  function hintShortcuts(mac) {
    for (const button of dock.querySelectorAll('[id^="start-"]')) button.title = `Phím tắt: ${mac ? 'Cmd' : 'Ctrl'}+Enter`;
    // The button stops its own routine; the keys stop them all.
    for (const button of dock.querySelectorAll('[id^="stop-"]')) button.title = `Dừng mọi việc của tài khoản này: ${mac ? 'Cmd' : 'Ctrl'}+.`;
  }
  for (const link of document.querySelectorAll('[data-goto]')) {
    link.addEventListener('click', () => reveal(link.dataset.goto, link.dataset.focus && byId(link.dataset.focus)));
  }

  // A ? button, or on Luyện a setting's own underlined label, shows and hides its explanation.
  for (const button of document.querySelectorAll('.q, .tip')) {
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
  const showQuote = () => reveal('train', quote);
  let quoteShown = false;
  // A source is a stop button, or a switch whose data-mode says whether it is on, stopping, or off.
  // Each running routine marks its tab. A teleport quote opens Luyện since the quote expires.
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
    if (!quote.hidden) tabFor('train').toggleAttribute('data-running', true);
    review.hidden = quote.hidden;
    bar.hidden = !running && quote.hidden;
    byId('running-count').textContent = running ? `${running} đang chạy` : 'Cần duyệt';
    if (!quote.hidden && !quoteShown) showQuote();
    quoteShown = !quote.hidden;
  }
  for (const { button, source } of proxies) button.addEventListener('click', () => source.click());
  review.addEventListener('click', showQuote);
  const observer = new MutationObserver(syncBar);
  for (const element of [quote, ...proxies.map(({ source }) => source)]) {
    observer.observe(element, { attributes: true, attributeFilter: ['hidden', 'disabled', 'data-mode'] });
  }
  syncBar();

  return {
    reveal: element => reveal(element.closest('[role=tabpanel]').id, element),
    syncSettings: settings.sync,
    show: mode.show,
    pressStart,
    openSettings,
    hintShortcuts,
  };
}
