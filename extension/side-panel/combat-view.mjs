// What Luyện shows alike for Tự Đánh and Tự PK, both runs of the shared Tự Đánh engine: the settings summaries and the
// Nhật ký with its Copy button.

export const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
export const setHidden = (node, hidden) => {
  if (node.hidden !== hidden) node.hidden = hidden;
};
export const eventText = ({ text, count }) => count > 1 ? `${text} (×${count})` : text;
export const clock = when => when.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

// What the player's own Dừng leaves on the status line (game/combat-page.mjs). It matters only until skills already
// queued have landed.
const STOPPED = 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.';
const STOPPED_MS = 8_000;

// The status line of a mode: `show(message)` shows a message, or hides the line when there is none. The plain stopped
// message goes by itself after a few seconds, its text kept for a copied log; any other stays, since it says why a run
// ended or what it is doing. `next` is the button that takes the focus over from a line that goes.
export function mountStatusLine({ document, status, next }) {
  let timer;
  let gone = false;
  return (message) => {
    if (status.textContent !== message) {
      clearTimeout(timer);
      gone = false;
      status.textContent = message;
      if (message === STOPPED) {
        timer = setTimeout(() => {
          gone = true;
          if (document.activeElement === status) next.focus();
          status.hidden = true;
        }, STOPPED_MS);
      }
    }
    setHidden(status, !message || gone);
  };
}

// Nhảy khi PK is one choice over two saved settings: whether to jump, and how. Tắt keeps the style last picked.
export function mountJumpChoice(select) {
  let style = 'around';
  return {
    set({ jumpToPlayers, pkJumpStyle }) {
      style = pkJumpStyle;
      select.value = jumpToPlayers ? pkJumpStyle : 'off';
    },
    read() {
      const jumpToPlayers = select.value !== 'off';
      if (jumpToPlayers) style = select.value;
      return { jumpToPlayers, pkJumpStyle: style };
    },
    // Its word in a summary, or null while off.
    summary: () => ({ around: 'Nhảy', retreat: 'Lùi giữ tầm' })[select.value] ?? null,
  };
}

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

// Fills a Cài đặt section's one-line summary with parts, or `off` (Tắt or Mặc định) when there are none, and every
// `[data-sum]` line naming it, such as Luyện's Đang áp dụng. The section's icon, the element whose id ends in -ico
// instead of -sum, shows whether something inside is on.
export function renderSectionSummary(sum, parts, off = 'Tắt') {
  const document = sum.ownerDocument;
  for (const node of [sum, ...(document.querySelectorAll?.(`[data-sum="${sum.id}"]`) ?? [])]) {
    node.replaceChildren(parts.length ? summaryParts(document, parts) : off);
    node.toggleAttribute('data-off', !parts.length);
  }
  document.getElementById(sum.id.replace(/-sum$/, '-ico'))?.toggleAttribute('data-on', parts.length > 0);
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
// noted, then headed by the newest note and how many there are. Inside, newest first, so the reason a session ended sits at the top. The rows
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
    setText(noteCount, String(notes.length));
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
