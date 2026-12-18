// The tab strip: a tab per account, double-click to rename, a close button to remove it, an Add account
// button, total memory, and keep-awake.
const tabs = document.getElementById('tabs');
const empty = document.getElementById('empty');
const memory = document.getElementById('memory');
const keepAwake = document.getElementById('keep-awake');
let editing = null;

const formatMemory = megabytes => (megabytes >= 1024 ? `${(megabytes / 1024).toFixed(2)} GB` : `${Math.round(megabytes)} MB`);

function render({ accounts, selected, memoryMB, keepAwake: awake }) {
  memory.textContent = memoryMB == null ? 'Memory -' : `Memory ${formatMemory(memoryMB)}`;
  keepAwake.checked = awake;
  if (editing) return;
  tabs.replaceChildren(...accounts.map((account) => {
    const item = document.createElement('div');
    item.className = 'tab-item';
    item.role = 'presentation';
    item.dataset.selected = String(account.id === selected);
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.role = 'tab';
    tab.textContent = account.label;
    tab.title = `${account.label} - double-click to rename`;
    tab.setAttribute('aria-selected', String(account.id === selected));
    tab.addEventListener('click', () => mctTabs.select(account.id));
    tab.addEventListener('dblclick', () => startRename(item, account));
    // Main asks before removing anything.
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.textContent = '×';
    close.title = `Remove ${account.label}`;
    close.setAttribute('aria-label', `Remove ${account.label}`);
    close.addEventListener('click', () => mctTabs.remove(account.id));
    item.append(tab, close);
    return item;
  }));
  empty.hidden = accounts.length > 0;
}

function startRename(item, account) {
  editing = account.id;
  const input = document.createElement('input');
  input.className = 'tab-input';
  input.value = account.label;
  input.maxLength = 40;
  input.setAttribute('aria-label', 'Account name');
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    editing = null;
    if (commit) await mctTabs.rename(account.id, input.value);
    render(await mctTabs.state());
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  item.replaceWith(input);
  input.select();
}

document.getElementById('add').addEventListener('click', () => mctTabs.add());
keepAwake.addEventListener('change', () => mctTabs.keepAwake(keepAwake.checked));
mctTabs.onState(render);
render(await mctTabs.state());
