// The tab strip: a tab per account, double-click to rename, and an Add account button.
const tabs = document.getElementById('tabs');
const empty = document.getElementById('empty');
let editing = null;

function render({ accounts, selected }) {
  if (editing) return;
  tabs.replaceChildren(...accounts.map((account) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.role = 'tab';
    tab.textContent = account.label;
    tab.title = `${account.label} - double-click to rename`;
    tab.setAttribute('aria-selected', String(account.id === selected));
    tab.addEventListener('click', () => mctTabs.select(account.id));
    tab.addEventListener('dblclick', () => startRename(tab, account));
    return tab;
  }));
  empty.hidden = accounts.length > 0;
}

function startRename(tab, account) {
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
  tab.replaceWith(input);
  input.select();
}

document.getElementById('add').addEventListener('click', () => mctTabs.add());
mctTabs.onState(render);
render(await mctTabs.state());
