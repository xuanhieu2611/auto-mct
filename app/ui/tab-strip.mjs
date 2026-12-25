// The tab strip: a tab per account, double-click to rename, a close button to remove it, an Add account
// button, total memory, keep-awake, the Phím tắt card, and the switch that hides or shows the side panel. A dot marks each account
// that runs a routine, and changes color while its connection is down or it needs a login. While the panel is hidden and the selected account runs one, Stop stands in for the panel's
// Stop controls. `tabs` is the preload's mctTabs, or a stand-in in tests.
// A closed tab stays, dimmed, and a click opens its game again.
// Each update changes only what changed: a tab is made when its account is added and removed with it, so a
// memory reading, a selection, or a rename keeps every tab, its focus, and the strip's scroll position.
const formatMemory = megabytes => (megabytes >= 1024 ? `${(megabytes / 1024).toFixed(2)} GB` : `${Math.round(megabytes)} MB`);

export async function mountTabStrip(document, tabs) {
  const strip = document.getElementById('tabs');
  const empty = document.getElementById('empty');
  const memory = document.getElementById('memory');
  const keepAwake = document.getElementById('keep-awake');
  const panel = document.getElementById('panel');
  const stop = document.getElementById('stop');
  const shortcuts = document.getElementById('shortcuts');
  const keys = key => `${tabs.mac ? 'Cmd' : 'Ctrl'}+${key}`;
  stop.title = `Dừng mọi việc đang chạy của tài khoản này (${keys('.')})`;
  let shown = { selected: null, panelOpen: true };
  // Per account ID: { item, tab, close, dot, account }, where account is the one the tab shows.
  const entries = new Map();
  let editing = null;

  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };

  function createEntry(id) {
    const item = document.createElement('div');
    item.className = 'tab-item';
    item.role = 'presentation';
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.role = 'tab';
    const dot = document.createElement('span');
    dot.className = 'tab-running';
    dot.title = 'Đang chạy';
    dot.setAttribute('aria-label', 'Đang chạy');
    dot.hidden = true;
    // Main asks before removing anything.
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.textContent = '×';
    item.append(dot, tab, close);
    const entry = { item, tab, close, dot, account: null };
    tab.addEventListener('click', () => tabs.select(id));
    tab.addEventListener('dblclick', () => startRename(entry));
    close.addEventListener('click', () => tabs.remove(id));
    return entry;
  }

  function showAccount(entry, account, selected, runs, link, closed) {
    const { item, tab, close, dot } = entry;
    const hidden = !runs && !link;
    if (dot.hidden !== hidden) dot.hidden = hidden;
    if ((dot.dataset.link ?? '') !== link) {
      dot.dataset.link = link;
      const text = { reconnecting: 'Đang kết nối lại', login: 'Cần đăng nhập' }[link] ?? 'Đang chạy';
      dot.title = text;
      dot.setAttribute('aria-label', text);
    }
    if (entry.account?.label !== account.label) {
      tab.textContent = account.label;
      close.title = `Xóa ${account.label}`;
      close.setAttribute('aria-label', `Xóa ${account.label}`);
    }
    entry.account = account;
    const isClosed = String(closed);
    if (item.dataset.closed !== isClosed) item.dataset.closed = isClosed;
    const title = closed ? `${account.label} - đã đóng, bấm để mở lại` : `${account.label} - nhấp đúp để đổi tên`;
    if (tab.title !== title) tab.title = title;
    const isSelected = String(account.id === selected);
    if (item.dataset.selected !== isSelected) item.dataset.selected = isSelected;
    if (tab.getAttribute('aria-selected') !== isSelected) tab.setAttribute('aria-selected', isSelected);
  }

  function render({ accounts, closed = [], selected, memoryMB, keepAwake: awake, panelOpen, running, links = {} }) {
    setText(memory, memoryMB == null ? 'Bộ nhớ -' : `Bộ nhớ ${formatMemory(memoryMB)}`);
    if (keepAwake.checked !== awake) keepAwake.checked = awake;
    shown = { selected, panelOpen };
    const runs = new Set(running);
    setText(panel, panelOpen ? 'Ẩn bảng' : 'Hiện bảng');
    panel.title = panelOpen
      ? `Ẩn bảng Auto MCT để game rộng hơn (${keys('B')}). Các việc đang chạy vẫn tiếp tục.`
      : `Hiện bảng Auto MCT bên cạnh game (${keys('B')}).`;
    if (panel.disabled !== (selected === null)) panel.disabled = selected === null;
    const stopHidden = panelOpen || selected === null || !runs.has(selected);
    if (stop.hidden !== stopHidden) stop.hidden = stopHidden;
    if (editing) return;
    const ids = new Set(accounts.map(({ id }) => id));
    for (const [id, entry] of entries) {
      if (ids.has(id)) continue;
      entry.item.remove();
      entries.delete(id);
    }
    accounts.forEach((account, index) => {
      if (!entries.has(account.id)) entries.set(account.id, createEntry(account.id));
      const entry = entries.get(account.id);
      showAccount(entry, account, selected, runs.has(account.id), links[account.id] ?? '', closed.includes(account.id));
      // Only a new tab, or one out of order, is placed, so the others stay put.
      const at = strip.children[index] ?? null;
      if (at !== entry.item) strip.insertBefore(entry.item, at);
    });
    if (empty.hidden !== accounts.length > 0) empty.hidden = accounts.length > 0;
  }

  function startRename(entry) {
    const { item, tab, account } = entry;
    editing = account.id;
    const input = document.createElement('input');
    input.className = 'tab-input';
    input.value = account.label;
    input.maxLength = 40;
    input.setAttribute('aria-label', 'Tên tài khoản');
    let done = false;
    // The field stays until main has the new name, then the same tab comes back with it. Enter and Escape give the
    // tab focus again; clicking elsewhere leaves focus there.
    const finish = async (commit, refocus) => {
      if (done) return;
      done = true;
      try {
        if (commit) await tabs.rename(account.id, input.value);
      } finally {
        editing = null;
        input.replaceWith(item);
        if (refocus) tab.focus();
        render(await tabs.state());
      }
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') finish(true, true);
      if (event.key === 'Escape') finish(false, true);
    });
    input.addEventListener('blur', () => finish(true, false));
    item.replaceWith(input);
    input.select();
  }

  document.getElementById('add').addEventListener('click', () => tabs.add());
  keepAwake.addEventListener('change', () => tabs.keepAwake(keepAwake.checked));
  // Main opens the card under the button, over the game, where the strip can't draw.
  shortcuts.addEventListener('click', () => {
    const { right, bottom } = shortcuts.getBoundingClientRect();
    tabs.openShortcuts(document.documentElement.clientWidth - right, bottom + 6);
  });
  panel.addEventListener('click', () => tabs.setPanel(!shown.panelOpen));
  // Stops the account the strip shows. Main refuses a removed one.
  stop.addEventListener('click', () => {
    if (shown.selected !== null) tabs.stop(shown.selected);
  });
  tabs.onState(render);
  render(await tabs.state());
}
