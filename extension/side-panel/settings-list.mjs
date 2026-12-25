import { renderSectionSummary } from './combat-view.mjs';

// Presentation only: the Cài đặt tab. Each section is a card that opens right under its header, one at a time, and a
// search lists matching settings by name with their section. The controls inside belong to each routine's panel module,
// which saves and locks them; this module only opens sections, finds settings, and writes the one-line summaries of the
// sections whose controls no single module owns or that have no module of their own. Tự Đánh's own sections (Cách
// đánh, Nhặt đồ, Dùng đồ trong túi, Chuyến phụ) get theirs from combat-panel.mjs.

// How far below the top of the scroll area an opened section lands, in pixels.
const GAP = 8;
// How long a section takes to open (the .acc-body transition), so a setting inside can be scrolled to after.
const OPEN_MS = 260;
// As long as the highlight's animation in panel.css.
const FLASH_MS = 2400;

// Each summary is a list of parts [text, strong]: strong marks what spends items or currency.

export function deathSummary({ trainingRevive, dungeonRevive, walkBack }) {
  const revive = trainingRevive && dungeonRevive ? 'Hồi sinh'
    : trainingRevive ? 'Hồi sinh khi luyện' : dungeonRevive ? 'Hồi sinh trong phó bản' : null;
  return [revive && [revive, true], walkBack && ['Quay lại']].filter(Boolean);
}

export const dungeonSummary = ({ bossSpacing }) => (bossSpacing ? [['Giữ khoảng cách']] : []);

export const missionSummary = ({ raise, skip }) => [
  skip && ['Chỉ làm lần 10, 20'],
  raise === 'prize' && ['Tăng tới Chân Long', true],
  raise === 'top' && ['Tăng lên mức 10', true],
].filter(Boolean);

export const escortSummary = ({ mode, cart, destination }) => (mode === 'guild'
  ? [['Bang hội']]
  : [['Cá nhân'], cart && [cart], destination && [destination]].filter(Boolean));

export const assassinSummary = ({ rerollMap, rerollDeaths, extras, extraCount }) => [
  (rerollMap || rerollDeaths) && ['Đổi mục tiêu (5 TPoint)', true],
  extras && [`Thêm ${extraCount} mật lệnh`, true],
].filter(Boolean);

export const arenaSummary = ({ lead, matchPower, matchLevel, preferBoss, charms, drops, claim, loot, sort, stopAtLimit }) => [
  [lead ? 'Đội trưởng' : 'Thành viên'],
  lead && matchPower && ['Bắt cặp theo lực chiến'],
  lead && matchLevel && ['Bắt cặp theo cấp'],
  preferBoss && ['Ưu tiên đánh Boss'],
  charms && ['Nhặt Thần Phù'],
  drops && ['Nhặt đồ trong trận'],
  claim && ['Nhận lợi ích'],
  loot && ['Lấy vật phẩm Túi Liên Đấu'],
  sort && ['Sắp xếp hành lý'],
  stopAtLimit && ['Dừng khi đủ danh vọng'],
].filter(Boolean);

export const displaySummary = ({ hideBroadcasts, lowGraphics }) => [
  hideBroadcasts && ['Ẩn thông báo'],
  lowGraphics && ['Đồ họa nhẹ'],
].filter(Boolean);

// The settings matching what the player typed, from `sections` [{ id, title, group, settings: [{ label }] }]: a
// section whose title matches, said to be in its group, then each setting whose label matches, said to be in its
// section. Case doesn't matter, Vietnamese letters included.
export function searchSettings(sections, query) {
  const wanted = query.trim().toLocaleLowerCase('vi');
  if (!wanted) return [];
  const matches = text => text.toLocaleLowerCase('vi').includes(wanted);
  return sections.flatMap(({ id, title, group, settings }) => [
    ...(matches(title) ? [{ sectionId: id, label: title, where: group }] : []),
    ...settings.filter(({ label }) => matches(label)).map(({ label }) => ({ sectionId: id, label, where: title })),
  ]);
}

// What a setting row is called: its label, without the small line under it or its ? button.
function labelOf(row) {
  const label = row.querySelector(':scope > .row-label, :scope > .field-lbl');
  if (!label) return '';
  const copy = label.cloneNode(true);
  for (const extra of copy.querySelectorAll('small, .q')) extra.remove();
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

// Mounts the sections inside #settings-list: each .acc with its header button `${id}-head` and its body `${id}-body`.
// `scroller` is the scroll area the tab sits in. Returns `open(id, row, focus)`, which opens a section, scrolls it to
// the top, and when given a row inside, scrolls to that row and highlights it briefly; `sectionOf(element)`, the id of
// the section an element sits in; and `sync()`, which writes the summaries this module owns from the controls as shown.
export function mountSettingsList({ document, scroller }) {
  const byId = id => document.getElementById(id);
  const list = byId('settings-list');
  const results = byId('settings-results');
  const search = byId('settings-search');
  const sections = new Map();
  let settle = 0;
  let fade = 0;
  let lit = null;

  for (const acc of list.querySelectorAll('.acc')) {
    const head = byId(`${acc.id}-head`);
    const body = byId(`${acc.id}-body`);
    const section = {
      id: acc.id, acc, head, body,
      title: head.querySelector('.sec-title')?.textContent ?? '',
      group: byId(acc.parentElement?.getAttribute('aria-labelledby'))?.textContent ?? '',
      settings: [...body.querySelectorAll('.row, .field')].map(row => ({ label: labelOf(row), row })).filter(({ label }) => label),
    };
    sections.set(acc.id, section);
    head.addEventListener('click', () => (isOpen(section) ? close(section) : open(section.id)));
  }

  const isOpen = section => section.acc.getAttribute('data-open') !== null;
  const smooth = () => !document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const offsetOf = element => element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const scrollBy = delta => scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + delta), behavior: smooth() ? 'smooth' : 'auto' });

  // `instant` skips the open or close animation, for the sections that close as another opens.
  function setOpen(section, on, instant = false) {
    if (instant) section.body.style.transition = 'none';
    section.acc.toggleAttribute('data-open', on);
    section.head.setAttribute('aria-expanded', String(on));
    section.body.inert = !on;
    if (instant) {
      void section.body.offsetHeight;
      section.body.style.transition = '';
    }
  }
  function flash(element) {
    clearTimeout(fade);
    lit?.removeAttribute('data-flash');
    void element.offsetWidth;
    element.setAttribute('data-flash', '');
    lit = element;
    fade = setTimeout(() => element.removeAttribute('data-flash'), FLASH_MS);
  }
  // Opens one section under its header and closes the rest at once, so the opened one lands at the top. Once open,
  // it scrolls again, to a row inside if given, since a section near the end can't reach the top until it has opened.
  function open(id, row = null, focus = null) {
    const section = sections.get(id);
    if (!section) return;
    for (const other of sections.values()) if (other !== section && isOpen(other)) setOpen(other, false, true);
    setOpen(section, true);
    scrollBy(offsetOf(section.acc) - GAP);
    (focus ?? row?.querySelector('input, select, textarea'))?.focus({ preventScroll: true });
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (!isOpen(section)) return;
      scrollBy(row ? offsetOf(row) - section.head.offsetHeight - 2 * GAP : offsetOf(section.acc) - GAP);
      // Only a link or a search result is highlighted, not a tap on the header itself.
      if (row || focus) flash(row ?? section.acc);
    }, OPEN_MS);
  }
  // A pinned header sits where its section's top has scrolled past, so closing scrolls back to keep it in view.
  function close(section) {
    clearTimeout(settle);
    setOpen(section, false);
    const offset = offsetOf(section.acc);
    if (offset < 0) scroller.scrollTop = Math.max(0, scroller.scrollTop + offset - GAP);
  }

  // Hidden sections and rows, such as Liên Đấu 3vs3 in the extension or the developer section in a release, aren't
  // found. Checked up to the list itself, since the list hides while results show.
  const shown = element => {
    for (let node = element; node && node !== list; node = node.parentElement) {
      if (node.hidden || document.defaultView.getComputedStyle(node).display === 'none') return false;
    }
    return true;
  };
  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function result({ sectionId, label, where }, query) {
    const button = make('button', 'res');
    button.type = 'button';
    const name = make('b');
    const at = label.toLocaleLowerCase('vi').indexOf(query.toLocaleLowerCase('vi'));
    name.append(label.slice(0, at), make('mark', '', label.slice(at, at + query.length)), label.slice(at + query.length));
    const text = make('span');
    text.append(name, make('small', '', `trong ${where}`));
    button.append(text, make('span', 'res-go'));
    button.addEventListener('click', () => {
      const row = sections.get(sectionId).settings.find(setting => setting.label === label)?.row ?? null;
      search.value = '';
      renderResults();
      open(sectionId, row);
    });
    return button;
  }
  function renderResults() {
    const query = search.value.trim();
    const found = query ? searchSettings([...sections.values()].filter(({ acc }) => shown(acc))
      .map(section => ({ ...section, settings: section.settings.filter(({ row }) => shown(row)) })), query) : [];
    list.hidden = Boolean(query);
    results.hidden = !query;
    results.replaceChildren(...(!query ? [] : found.length ? found.map(hit => result(hit, query))
      : [make('p', 'res-empty', 'Không có cài đặt nào khớp.')]));
  }
  search.addEventListener('input', renderResults);
  // Enter picks the first match.
  search.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    results.querySelector('.res')?.click();
  });

  const checked = id => byId(id).checked;
  const value = id => byId(id).value;
  const shownSummaries = new Map();
  function summarize(id, parts, off) {
    const key = JSON.stringify([parts, off]);
    if (shownSummaries.get(id) === key) return;
    shownSummaries.set(id, key);
    renderSectionSummary(byId(`set-${id}-sum`), parts, off);
  }
  function sync() {
    summarize('death', deathSummary({
      trainingRevive: checked('training-revive'), dungeonRevive: checked('dungeon-revive'), walkBack: checked('training-walk-back'),
    }));
    summarize('dungeon', dungeonSummary({ bossSpacing: checked('dungeon-boss-spacing') }), 'Mặc định');
    summarize('mission', missionSummary({ raise: value('mission-raise'), skip: checked('mission-skip') }), 'Mặc định');
    summarize('escort', escortSummary({ mode: value('escort-mode'), cart: value('escort-cart'), destination: value('escort-destination') }));
    summarize('assassin', assassinSummary({
      rerollMap: checked('assassin-reroll-map'), rerollDeaths: checked('assassin-reroll-deaths'),
      extras: checked('assassin-extras'), extraCount: value('assassin-extra-count'),
    }), 'Mặc định');
    summarize('arena', arenaSummary({
      lead: checked('arena-lead'), matchPower: checked('arena-match-power'), matchLevel: checked('arena-match-level'),
      preferBoss: checked('arena-prefer-boss'), charms: checked('arena-charms'),
      drops: checked('arena-drops'), claim: checked('arena-claim'), loot: checked('arena-loot'), sort: checked('arena-sort'), stopAtLimit: checked('arena-stop-at-limit'),
    }));
    summarize('display', displaySummary({ hideBroadcasts: checked('hide-broadcasts'), lowGraphics: checked('low-graphics') }));
  }
  byId('settings').addEventListener('change', sync);
  sync();

  return {
    open,
    sectionOf: element => {
      const id = element.closest?.('.acc')?.id;
      return sections.has(id) ? id : null;
    },
    sync,
  };
}
