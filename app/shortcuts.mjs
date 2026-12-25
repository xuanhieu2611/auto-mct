// The app's keyboard shortcuts. Pure: no electron import, so tests load it directly.
// Closing a tab and switching accounts copy Chrome's tab shortcuts, and Cmd+, is Chrome's Settings on macOS. Chrome has no Settings
// shortcut on Windows, so Ctrl+, there follows other Windows apps. Main reads the keys before the page does, so the
// game, whose attack keys are 1 to 9, never sees one.

// The name of the shortcut a key press makes, or null. `input` is Electron's before-input-event input.
// `account-1` to `account-8` are positions in the tab strip, and `account-last` is its last tab, as in Chrome.
export function shortcutFor(input, mac) {
  if (input.type !== 'keyDown' || input.alt) return null;
  if (input.key === 'Tab' && input.control && !input.meta) return input.shift ? 'account-previous' : 'account-next';
  const held = mac ? input.meta && !input.control : input.control && !input.meta;
  if (!held || input.shift) return null;
  // By position, because the digit row of a Vietnamese keyboard layout types letters.
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(input.code)?.[1];
  if (digit) return digit === '9' ? 'account-last' : `account-${digit}`;
  return { ',': 'settings', Enter: 'start', '.': 'stop', w: 'close-tab', W: 'close-tab' }[input.key] ?? null;
}

// The account an account shortcut goes to, or null when there is none, such as Cmd+5 with three accounts.
export function accountFor(shortcut, accounts, selected) {
  if (!accounts.length) return null;
  const last = accounts.length - 1;
  const at = accounts.findIndex(({ id }) => id === selected);
  const index = {
    'account-next': at === last ? 0 : at + 1,
    'account-previous': at <= 0 ? last : at - 1,
    'account-last': last,
  }[shortcut] ?? Number(shortcut.slice('account-'.length)) - 1;
  return accounts[index]?.id ?? null;
}
