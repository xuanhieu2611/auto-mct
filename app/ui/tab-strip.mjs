// The tab strip: a tab per account, double-click to rename, a close button to remove it, an Add account
// button, total memory, and keep-awake. `tabs` is the preload's mctTabs, or a stand-in in tests.
// Each update changes only what changed: a tab is made when its account is added and removed with it, so a
// memory reading, a selection, or a rename keeps every tab, its focus, and the strip's scroll position.
const formatMemory = megabytes => (megabytes >= 1024 ? `${(megabytes / 1024).toFixed(2)} GB` : `${Math.round(megabytes)} MB`);

export async function mountTabStrip(document, tabs) {
  const strip = document.getElementById('tabs');
  const empty = document.getElementById('empty');
  const memory = document.getElementById('memory');
  const keepAwake = document.getElementById('keep-awake');
  // Per account ID: { item, tab, close, account }, where account is the one the tab shows.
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
    // Main asks before removing anything.
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.textContent = '×';
    item.append(tab, close);
    const entry = { item, tab, close, account: null };
    tab.addEventListener('click', () => tabs.select(id));
    tab.addEventListener('dblclick', () => startRename(entry));
    close.addEventListener('click', () => tabs.remove(id));
    return entry;
  }

  function showAccount(entry, account, selected) {
    const { item, tab, close } = entry;
    if (entry.account?.label !== account.label) {
      tab.textContent = account.label;
      tab.title = `${account.label} - double-click to rename`;
      close.title = `Remove ${account.label}`;
      close.setAttribute('aria-label', `Remove ${account.label}`);
    }
    entry.account = account;
    const isSelected = String(account.id === selected);
    if (item.dataset.selected !== isSelected) item.dataset.selected = isSelected;
    if (tab.getAttribute('aria-selected') !== isSelected) tab.setAttribute('aria-selected', isSelected);
  }

  function render({ accounts, selected, memoryMB, keepAwake: awake }) {
    setText(memory, memoryMB == null ? 'Memory -' : `Memory ${formatMemory(memoryMB)}`);
    if (keepAwake.checked !== awake) keepAwake.checked = awake;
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
      showAccount(entry, account, selected);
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
    input.setAttribute('aria-label', 'Account name');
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
  tabs.onState(render);
  render(await tabs.state());
}
