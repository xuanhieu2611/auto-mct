// What the Tự Đánh and Tự PK tabs show alike for a run of the shared Tự Đánh engine: the settings summary and the Nhật
// ký with its Copy button.

export const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
export const setHidden = (node, hidden) => {
  if (node.hidden !== hidden) node.hidden = hidden;
};
export const eventText = ({ text, count }) => count > 1 ? `${text} (×${count})` : text;
export const clock = when => when.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

// One summary value, from parts [text, strong]: strong marks what spends items or can hit players.
export function summaryParts(document, parts) {
  const value = document.createElement('span');
  value.className = 'summary-parts';
  value.append(...parts.map(([text, strong]) => {
    const part = document.createElement('span');
    part.textContent = text;
    if (strong) part.className = 'strong';
    return part;
  }));
  return value;
}

// Fills a Cài đặt section's one-line summary with parts, or `off` (Tắt or Mặc định) when there are none. The section's
// icon, the element whose id ends in -ico instead of -sum, shows whether something inside is on.
export function renderSectionSummary(sum, parts, off = 'Tắt') {
  sum.replaceChildren(parts.length ? summaryParts(sum.ownerDocument, parts) : off);
  sum.toggleAttribute('data-off', !parts.length);
  sum.ownerDocument.getElementById(sum.id.replace(/-sum$/, '-ico'))?.toggleAttribute('data-on', parts.length > 0);
}

// Fills a collapsed settings card's summary with rows [label, parts], only those with something on.
export function renderSummaryGrid(grid, rows) {
  const document = grid.ownerDocument;
  grid.replaceChildren(...rows.filter(([, parts]) => parts.length).flatMap(([label, parts]) => {
    const key = document.createElement('span');
    key.className = 'sum-key';
    key.textContent = label;
    return [key, summaryParts(document, parts)];
  }));
}

// A copied log's settings lines, from the same rows.
export const summaryLines = rows => rows.filter(([, parts]) => parts.length)
  .map(([label, parts]) => `${label}: ${parts.map(([text]) => text).join(', ')}`);

// The first line of a copied log: the version, the shell, and the time.
export function reportHeading(api) {
  const version = api.runtime?.getManifest?.().version;
  return [`Auto MCT${version ? ` ${version}` : ''}`, api.host ? 'ứng dụng' : 'tiện ích Chrome', new Date().toLocaleString('vi-VN', { hour12: false })].join(' · ');
}

// The log's elements are named after `name`: the `${name}-log` details, its `${name}-events` list, `${name}-latest`,
// `${name}-note-count`, and the `copy-${name}-log` button with its `copy-${name}-status`. `describe()` gives the lines
// a copy starts with, above every note. The log is hidden until something besides the start and end of a session is
// noted, then headed by the newest note. Inside, newest first, so the reason a session ended sits at the top. The rows
// are built only while the log is open, and again only when the entries they show changed.
export function mountCombatLog({ document, name, clipboard, describe }) {
  const byId = id => document.getElementById(id);
  const log = byId(`${name}-log`);
  const list = byId(`${name}-events`);
  const latest = byId(`${name}-latest`);
  const noteCount = byId(`${name}-note-count`);
  const copy = byId(`copy-${name}-log`);
  const copyStatus = byId(`copy-${name}-status`);
  let shownEvents = [];
  let rowEvents = null;

  function render(events) {
    shownEvents = events;
    const notes = events.filter(event => !event.session);
    setHidden(log, !notes.length);
    if (log.hidden && log.open) log.open = false;
    const newest = notes.at(-1);
    setText(latest, newest ? eventText(newest) : '');
    setText(noteCount, `${notes.length} ghi chú`);
    if (log.open) renderRows();
  }
  // Status replies carry fresh copies, so entries are compared by what they say.
  const sameEvents = (a, b) => a.length === b.length
    && a.every((event, index) => event.at === b[index].at && event.text === b[index].text && event.count === b[index].count);
  function renderRows() {
    if (rowEvents && sameEvents(rowEvents, shownEvents)) return;
    rowEvents = shownEvents;
    list.replaceChildren(...shownEvents.toReversed().map(({ at, text, count }) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      const when = new Date(at);
      time.dateTime = when.toISOString();
      time.textContent = clock(when);
      const line = document.createElement('span');
      line.textContent = eventText({ text, count });
      item.append(time, line);
      return item;
    }));
  }
  // Plain text a player can paste into a message to report a problem, every note oldest first.
  const report = () => [...describe(), '', ...shownEvents.map(event => `${clock(new Date(event.at))}  ${eventText(event)}`)].join('\n');

  // The rows are ready before the log opens, so it never opens on old ones.
  log.querySelector('summary')?.addEventListener('click', () => {
    if (!log.open) renderRows();
  });
  log.addEventListener('toggle', () => {
    if (log.open) renderRows();
  });
  copy.addEventListener('click', async () => {
    try {
      await clipboard.writeText(report());
      copyStatus.textContent = 'Đã sao chép.';
    } catch {
      copyStatus.textContent = 'Không sao chép được. Bạn có thể bôi đen và sao chép nhật ký bằng tay.';
    }
  });

  return {
    render,
    // Closes the log and clears what Copy said, for another account.
    reset() {
      log.open = false;
      copyStatus.textContent = '';
    },
  };
}
